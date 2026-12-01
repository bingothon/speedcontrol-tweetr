import { get as nodecg } from '@tweetr/util/nodecg';
import { PostStatus, TweetData } from '@tweetr/types/schemas';
import {
  ImportCsvResult, PreflightIssue, PreflightResult, TweetrNotification,
} from '@tweetr/types';
import {
  blueskyStatus,
  countdownTimer,
  postStatus,
  runDataActiveRun,
  runDataArray,
  runFinishTimes,
  selectedRunId,
  settings,
  tweetData,
} from '@tweetr/util/replicants';
import { layoutsBundle } from '@tweetr/util/bundles';
import { describeError, PostError } from '@tweetr/util/errors';
import { RunData } from 'speedcontrol-util/types';
import type NodeCGTypes from '@nodecg/types';
import Papa from 'papaparse';
import { resolve } from 'path';
import BlueskyApiClient from '@tweetr/bluesky/BlueskyApiClient';

type Trigger = PostStatus[string]['trigger'];
type RunPost = TweetData[string];

const config = nodecg().bundleConfig;
const { log } = nodecg();

/* -------------------------------------------------------------------------- */
/* Client setup                                                                */
/* -------------------------------------------------------------------------- */

function setConnectionStatus(status: Omit<typeof blueskyStatus.value, 'timestamp'>): void {
  const previous = blueskyStatus.value;
  blueskyStatus.value = { ...status, timestamp: new Date().toISOString() };

  // Tell the operator once when the connection breaks (not on every retry)
  if (status.state === 'error' && previous.state !== 'error') {
    notify('error', 'Bluesky connection problem', status.message ?? 'Unknown error');
  }
}

// Offline test mode: no network at all, posts only go to the log.
// `useDummyTwitterClient` is the old name of the option, still honoured so existing configs keep working.
const offlineMode = !!(config.offlineMode ?? config.useDummyTwitterClient);
const blueskyClient = new BlueskyApiClient(config, setConnectionStatus, offlineMode);

if (blueskyClient.offline) {
  setConnectionStatus({
    state: 'dummy',
    handle: null,
    message: 'Offline mode (offlineMode in the config): nothing is sent to Bluesky, posts are only logged.',
  });
} else {
  blueskyClient.connect();
}

/** Dry run: everything is done for real except publishing the post itself. */
function isDryRun(): boolean {
  return blueskyClient.offline || !!settings.value.dryRun;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                     */
/* -------------------------------------------------------------------------- */

function notify(
  level: TweetrNotification['level'],
  title: string,
  message: string,
  runId: string | null = null,
  postUrl: string | null = null,
): void {
  const payload: TweetrNotification = {
    level, title, message, runId, postUrl,
  };
  nodecg().sendMessage('tweetrNotification', payload);
}

function runLabel(runId: string): string {
  const run = runDataArray.value?.find((r) => r.id === runId);
  const data = tweetData.value[runId];
  const game = run?.game ?? data?.game ?? 'Unknown run';
  const category = run?.category ?? data?.category;
  return category ? `${game} (${category})` : game;
}

function setPostStatus(
  runId: string,
  state: PostStatus[string]['state'],
  trigger: Trigger,
  message: string | null = null,
  postUrl: string | null = null,
  dryRun = false,
): void {
  // A test must never hide the fact that a run was already really posted
  // (that is what stops auto post from posting it twice).
  const current = postStatus.value[runId];
  if (dryRun && current?.state === 'sent' && !current.dryRun) {
    return;
  }

  postStatus.value[runId] = {
    state,
    trigger,
    timestamp: new Date().toISOString(),
    message,
    postUrl,
    dryRun,
  };
}

function getMediaPath(mediaName: string): string {
  const root = process.env.NODECG_ROOT ?? process.cwd();
  return resolve(root, 'assets', 'speedcontrol-tweetr', 'media', mediaName);
}

function hasMedia(data: RunPost): data is RunPost & { media: string; } {
  return !!data.media && data.media !== 'None';
}

/**
 * Fills in placeholders. Never mutates the stored post.
 * Throws a PostError if a placeholder cannot be filled, so we never publish e.g. "!lastRunTime".
 */
function renderContent(runId: string, content: string): string {
  if (!content.includes('!lastRunTime')) {
    return content;
  }

  const runs = runDataArray.value ?? [];
  const index = runs.findIndex((r) => r.id === runId);
  const prev = index > 0 ? runs[index - 1] : undefined;

  if (!prev) {
    throw new PostError('Post uses !lastRunTime, but this is the first run so there is no previous run.');
  }

  const time = runFinishTimes.value?.[prev.id]?.time;

  if (!time) {
    throw new PostError(`Post uses !lastRunTime, but the previous run (${prev.game}) has no final time yet.`);
  }

  return content.split('!lastRunTime').join(time);
}

/* -------------------------------------------------------------------------- */
/* Posting                                                                     */
/* -------------------------------------------------------------------------- */

const inFlight = new Set<string>();

async function postForRun(runId: string, trigger: Trigger): Promise<void> {
  const label = runLabel(runId);
  const dryRun = isDryRun();
  const prefix = dryRun ? '[Dry run] ' : '';

  if (inFlight.has(runId)) {
    notify('warning', 'Already posting', `A post for ${label} is already being sent.`, runId);
    return;
  }

  const data = tweetData.value[runId];

  if (!data || !data.content.trim()) {
    const message = 'No post text set for this run.';
    log.warn(`${prefix}Not posting for ${label}: ${message}`);
    setPostStatus(runId, 'skipped', trigger, message, null, dryRun);
    notify('warning', `${prefix}Nothing posted for ${label}`, message, runId);
    return;
  }

  inFlight.add(runId);
  setPostStatus(runId, 'sending', trigger, null, null, dryRun);

  try {
    const content = renderContent(runId, data.content);

    const media = hasMedia(data) ? await blueskyClient.uploadMedia(getMediaPath(data.media)) : undefined;
    const result = await blueskyClient.post(content, media, { dryRun });
    const postUrl = result.url;
    const { warnings } = result;
    const warningText = warnings.length ? warnings.join(' ') : null;

    warnings.forEach((w) => log.warn(`${prefix}${label}: ${w}`));

    if (dryRun) {
      log.info(`[Dry run] Post for ${label} passed all checks, nothing was published.`);
      setPostStatus(runId, 'tested', trigger, warningText, null, true);
      notify(
        warnings.length ? 'warning' : 'success',
        'Dry run OK, nothing was published',
        [label, warningText].filter(Boolean).join(' - '),
        runId,
      );
      return;
    }

    log.info(`Posted for ${label}${postUrl ? `: ${postUrl}` : ''}`);
    setPostStatus(runId, 'sent', trigger, warningText, postUrl);
    notify(
      warnings.length ? 'warning' : 'success',
      warnings.length ? 'Post sent with warnings' : 'Post sent',
      [label, warningText].filter(Boolean).join(' - '),
      runId,
      postUrl,
    );
  } catch (e: unknown) {
    const message = describeError(e);

    log.error(`${prefix}Posting for ${label} failed: ${message}`);
    if (!(e instanceof PostError)) {
      log.debug('Full error:', e);
    }

    setPostStatus(runId, 'failed', trigger, message, null, dryRun);
    notify('error', `${prefix}Post FAILED for ${label}`, message, runId);
  } finally {
    inFlight.delete(runId);
  }
}

/* -------------------------------------------------------------------------- */
/* Preflight: check every post without publishing anything                     */
/* -------------------------------------------------------------------------- */

async function checkAllPosts(): Promise<PreflightResult> {
  const issues: PreflightIssue[] = [];
  const runs = runDataArray.value ?? [];

  if (!blueskyClient.offline) {
    try {
      await blueskyClient.verifySession();
    } catch (e: unknown) {
      issues.push({
        runId: null, run: 'Bluesky login', level: 'error', message: describeError(e),
      });
    }
  }

  await Promise.all(runs.map(async (run, index) => {
    const label = runLabel(run.id);
    const add = (level: PreflightIssue['level'], message: string): void => {
      issues.push({
        runId: run.id, run: label, level, message,
      });
    };
    const data = tweetData.value[run.id];

    if (!data?.content.trim()) {
      add('warning', 'No post text, nothing will be posted for this run.');
      return;
    }

    let { content } = data;

    if (content.includes('!lastRunTime')) {
      if (index === 0) {
        add('error', 'Uses !lastRunTime, but this is the first run so there is no previous run.');
      }
      // The real time is only known once the previous run finished, assume a long one for the length check
      content = content.split('!lastRunTime').join('10:00:00');
    }

    const textError = BlueskyApiClient.checkText(content);
    if (textError) {
      add('error', textError);
    }

    if (hasMedia(data)) {
      try {
        await blueskyClient.checkMedia(getMediaPath(data.media));
      } catch (e: unknown) {
        add('error', describeError(e));
      }
    }

    try {
      const unresolved = await blueskyClient.findUnresolvedMentions(content);
      unresolved.forEach((h) => add('warning', `@${h} was not found on Bluesky, so it will not be a link.`));
    } catch (e: unknown) {
      add('warning', `Could not check mentions: ${describeError(e)}`);
    }
  }));

  // Keep the run order for the dashboard
  const order = new Map(runs.map((r, i) => [r.id, i]));
  issues.sort((a, b) => (order.get(a.runId ?? '') ?? -1) - (order.get(b.runId ?? '') ?? -1));

  log.info(`Checked ${runs.length} posts: ${issues.filter((i) => i.level === 'error').length} errors, `
    + `${issues.filter((i) => i.level === 'warning').length} warnings`);

  return { checked: runs.length, issues };
}

/* -------------------------------------------------------------------------- */
/* Countdown                                                                   */
/* -------------------------------------------------------------------------- */

let countdownInterval: NodeJS.Timeout | undefined;

function resetCountdown(): void {
  clearInterval(countdownInterval);
  countdownInterval = undefined;
  countdownTimer.value = { countdownActive: false, countdown: -1, runId: null };
}

function cancelCountdown(reason: string): void {
  const { countdownActive, runId } = countdownTimer.value;
  resetCountdown();

  if (countdownActive && runId) {
    log.info(`Auto post for ${runLabel(runId)} cancelled: ${reason}`);
    notify('info', 'Auto post cancelled', `${runLabel(runId)}: ${reason}`, runId);
  }
}

/**
 * Starts the auto-post countdown for a run. Runs that were already posted
 * or have no text are skipped right away (and the operator is told why).
 */
function startCountdown(runId: string): void {
  resetCountdown();

  const label = runLabel(runId);
  const status = postStatus.value[runId];

  if (status?.state === 'sent' || status?.state === 'sending') {
    log.info(`Auto post for ${label} skipped: already posted.`);
    notify('info', 'Auto post skipped', `${label} was already posted.`, runId, status.postUrl);
    return;
  }

  if (!tweetData.value[runId]?.content.trim()) {
    const message = 'No post text set for this run.';
    log.warn(`Auto post for ${label} skipped: ${message}`);
    setPostStatus(runId, 'skipped', 'auto', message, null, isDryRun());
    notify('warning', `Auto post skipped for ${label}`, message, runId);
    return;
  }

  let time = Math.max(0, settings.value.countdown);

  if (time === 0) {
    postForRun(runId, 'auto');
    return;
  }

  countdownTimer.value = { countdownActive: true, countdown: time, runId };

  countdownInterval = setInterval(() => {
    time -= 1;

    if (time > 0) {
      countdownTimer.value = { countdownActive: true, countdown: time, runId };
      return;
    }

    resetCountdown();
    postForRun(runId, 'auto');
  }, 1000);
}

/* -------------------------------------------------------------------------- */
/* CSV import / export                                                         */
/* -------------------------------------------------------------------------- */

type CSVData = {
  ID: string;
  Run: string;
  Category: string;
  Runners: string;
  Post: string;
  MediaFilename: string;
};

const REQUIRED_CSV_HEADERS = ['Run', 'Category', 'Post'];

const mediaAssets = nodecg().Replicant<{ base: string; }[]>('assets:media');

/**
 * Only used to find matching runs, so it is lossy on purpose:
 * lowercase, accents/umlauts dropped to their base letter, punctuation and extra spaces removed.
 *   "Fred Hutch Segment #2" -> "fred hutch segment 2", "Pokémon Kröte" -> "pokemon krote"
 */
function normalise(value: string | null | undefined): string {
  return (value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Number of single character edits (insert, delete, replace) to turn a into b. */
function editDistance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);

  for (let i = 1; i <= a.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= b.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }

  return prev[b.length];
}

/** How many typos are tolerated: none for very short names, so "Celeste" doesn't match "Celest" by accident. */
function allowedTypos(name: string): number {
  if (name.length < 6) {
    return 0;
  }
  if (name.length < 12) {
    return 1;
  }
  return name.length < 24 ? 2 : 3;
}

/**
 * The run whose game name is only a typo or two away ("banaza" vs. "bananza").
 * Only returns a run if the closest match is unambiguous.
 */
function closeMatch(candidates: RunData[], row: Record<string, string>): RunData | undefined {
  const game = normalise(row.Run);
  if (!game) {
    return undefined;
  }

  const scored = candidates
    .map((r) => ({ run: r, distance: editDistance(normalise(r.game), game) }))
    .filter((c) => c.distance <= allowedTypos(game));

  if (!scored.length) {
    return undefined;
  }

  const best = Math.min(...scored.map((c) => c.distance));
  let closest = scored.filter((c) => c.distance === best).map((c) => c.run);

  const sameCategory = closest.filter((r) => normalise(r.category) === normalise(row.Category));
  if (sameCategory.length) {
    closest = sameCategory;
  }

  // Several different games equally close: don't guess
  return new Set(closest.map((r) => normalise(r.game))).size === 1 ? closest[0] : undefined;
}

/** A run whose game name is fully contained in the CSV row, as a hint for rows that didn't match. */
function suggestRun(runs: RunData[], row: Record<string, string>): RunData | undefined {
  const words = new Set(normalise(`${row.Run ?? ''} ${row.Category ?? ''}`).split(' '));
  return runs.find((r) => {
    const game = normalise(r.game).split(' ').filter(Boolean);
    return game.length > 0 && game.every((w) => words.has(w));
  });
}

function runName(run: RunData): string {
  return [run.game, run.category].filter(Boolean).join(' - ');
}

function importCSV(csv: string): ImportCsvResult {
  const parsed = Papa.parse<Record<string, string>>(csv, {
    header: true,
    skipEmptyLines: 'greedy',
    transformHeader: (h) => h.trim(),
    transform: (v) => v.trim(),
  });

  const headers = parsed.meta.fields ?? [];
  const missing = REQUIRED_CSV_HEADERS.filter((h) => !headers.includes(h));

  if (missing.length) {
    throw new Error(`CSV is missing column(s): ${missing.join(', ')}. Found: ${headers.join(', ') || 'nothing'}`);
  }

  const result: ImportCsvResult = {
    imported: 0,
    ignored: 0,
    skipped: [],
    warnings: parsed.errors.map((err) => `Line ${(err.row ?? 0) + 2}: ${err.message}`),
  };

  const runs = runDataArray.value ?? [];
  const knownMedia = new Set((mediaAssets.value ?? []).map((a) => a.base));
  const updated: TweetData = { ...tweetData.value };

  // Runs can share a name (e.g. several "Setup Block"s), so each run is only matched once
  // and rows are matched in order: the 2nd "Setup Block" row goes to the 2nd "Setup Block" run.
  const used = new Set<string>();
  const unused = (r: RunData): boolean => !used.has(r.id);

  parsed.data.forEach((row, i) => {
    const line = i + 2; // header is line 1
    const name = [row.Run, row.Category].filter(Boolean).join(' - ') || '(empty)';
    const content = row.Post ?? '';

    // Prefer the ID column (stable across renames), then game + category, then the game alone if it's unique
    const game = normalise(row.Run);
    const sameGame = runs.filter((r) => normalise(r.game) === game);
    let run = runs.find((r) => row.ID && r.id === row.ID)
      || sameGame.filter(unused).find((r) => normalise(r.category) === normalise(row.Category))
      || (sameGame.length === 1 && unused(sameGame[0]) ? sameGame[0] : undefined);

    // Last resort: a typo in the sheet or in speedcontrol. Imported, but flagged so it can be double checked.
    if (!run && content) {
      run = closeMatch(runs.filter(unused), row);
      if (run) {
        result.warnings.push(`Line ${line} (${name}): no exact match, imported to "${runName(run)}" (close spelling).`);
      }
    }

    if (!run) {
      // Rows without a post are usually day headers or notes in a schedule sheet, not runs
      if (!content) {
        result.ignored += 1;
        return;
      }

      const suggestion = suggestRun(runs, row);
      result.skipped.push({
        line,
        run: name,
        reason: suggestion
          ? `No exact match in speedcontrol. Did you mean "${runName(suggestion)}"?`
          : 'No run with this name found in speedcontrol',
      });
      return;
    }

    if (used.has(run.id)) {
      result.warnings.push(`Line ${line} (${name}): this run was already set by an earlier line, the later one wins.`);
    }
    used.add(run.id);

    const media = row.MediaFilename && row.MediaFilename !== 'None' ? row.MediaFilename : null;

    if (media && !knownMedia.has(media)) {
      result.warnings.push(`Line ${line} (${name}): media "${media}" is not uploaded under Assets > Tweet Media yet.`);
    }

    updated[run.id] = {
      game: run.game || row.Run,
      category: run.category || row.Category,
      content,
      media,
    };
    result.imported += 1;
  });

  tweetData.value = updated;

  log.info(
    `CSV import: ${result.imported} imported, ${result.ignored} ignored, `
    + `${result.skipped.length} skipped, ${result.warnings.length} warnings`,
  );
  result.skipped.forEach((s) => log.warn(`CSV import skipped line ${s.line} (${s.run}): ${s.reason}`));
  result.warnings.forEach((w) => log.warn(`CSV import: ${w}`));

  return result;
}

function createCSV(): string {
  const array: CSVData[] = [];

  Object.keys(tweetData.value).forEach((run) => {
    const runData = runDataArray.value?.find((x) => x.id === run);

    if (!runData) {
      return;
    }

    const runners = runData.teams.flatMap(
      (team) => team.players.map((r) => r.name),
    );

    array.push({
      ID: run,
      Run: runData.game || 'missingno',
      Category: runData.category || 'unknown%',
      Runners: runners.join(', '),
      Post: tweetData.value[run].content,
      MediaFilename: (tweetData.value[run].media === 'None') ? '' : tweetData.value[run].media || '',
    });
  });

  return Papa.unparse<CSVData>(array);
}

function syncArrays(runArray: RunData[] | undefined): void {
  if (!runArray) {
    return;
  }

  const currentData = tweetData.value;
  const updatedData: TweetData = {};

  runArray.forEach((run) => {
    updatedData[run.id] = currentData[run.id] ?? {
      game: run.game || 'Unknown Game',
      category: run.category || 'Unknown Category',
      content: '',
      media: null,
    };
  });

  tweetData.value = updatedData;
}

/* -------------------------------------------------------------------------- */
/* Wiring                                                                      */
/* -------------------------------------------------------------------------- */

function reply(ack: NodeCGTypes.Acknowledgement | undefined, fn: () => unknown): void {
  if (!ack || ack.handled) {
    try {
      fn();
    } catch (e: unknown) {
      log.error(describeError(e));
    }
    return;
  }

  try {
    ack(null, fn());
  } catch (e: unknown) {
    log.error(describeError(e));
    ack(new Error(describeError(e)));
  }
}

async function replyAsync(ack: NodeCGTypes.Acknowledgement | undefined, fn: () => Promise<unknown>): Promise<void> {
  try {
    const value = await fn();
    if (ack && !ack.handled) {
      ack(null, value);
    }
  } catch (e: unknown) {
    log.error(describeError(e));
    if (ack && !ack.handled) {
      ack(new Error(describeError(e)));
    }
  }
}

// A post that was "sending" when NodeCG stopped may or may not have gone out.
Object.entries(postStatus.value).forEach(([runId, status]) => {
  if (status.state === 'sending') {
    setPostStatus(
      runId,
      'failed',
      status.trigger,
      'NodeCG restarted while this was being sent. Check Bluesky to see if it went out.',
      null,
      status.dryRun,
    );
  }
});

if (config.useEsaLayouts) {
  nodecg().listenFor('obs:startingTransition', layoutsBundle, (data: { scene?: string; }) => {
    if (data?.scene === config.obs.gameLayout && settings.value.autoTweet && selectedRunId.value) {
      startCountdown(selectedRunId.value);
    }
  });
}

nodecg().listenFor('sendTweet', (runId: string | undefined, ack) => reply(ack, () => {
  const target = runId || selectedRunId.value;
  if (!target) {
    throw new Error('No run selected.');
  }
  resetCountdown();
  postForRun(target, 'manual');
}));
nodecg().listenFor('cancelTweet', (_, ack) => reply(ack, () => cancelCountdown('cancelled from the dashboard')));
nodecg().listenFor('exportCSV', (_, ack) => reply(ack, createCSV));
nodecg().listenFor('importCSV', (value: string, ack) => reply(ack, () => importCSV(value)));
nodecg().listenFor('checkAllPosts', (_, ack) => replyAsync(ack, checkAllPosts));
nodecg().listenFor('clearPostStatus', (runId: string, ack) => reply(ack, () => {
  delete postStatus.value[runId];
}));

runDataArray.on('change', (newVal) => syncArrays(newVal));

// The first change event is just the current value being loaded on startup,
// that must never trigger an auto post.
let activeRunInitialised = false;

runDataActiveRun.on('change', (newVal, oldVal) => {
  const newRunId = newVal?.id;

  if (!activeRunInitialised) {
    activeRunInitialised = true;
    selectedRunId.value = newRunId || selectedRunId.value || runDataArray.value?.[0]?.id || '';
    return;
  }

  // No active run anymore (e.g. end of marathon), or the same run was just edited
  if (!newRunId || newRunId === oldVal?.id) {
    return;
  }

  selectedRunId.value = newRunId;

  if (!config.useEsaLayouts && settings.value.autoTweet) {
    startCountdown(newRunId);
  }
});

selectedRunId.on('change', (newVal) => {
  const { countdownActive, runId } = countdownTimer.value;

  if (countdownActive && runId !== newVal) {
    cancelCountdown('a different run was selected');
  }
});
