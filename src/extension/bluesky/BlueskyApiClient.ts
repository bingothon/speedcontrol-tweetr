import { BlueskyStatus, Configschema } from '@tweetr/types/schemas';
import { readFile, stat } from 'fs/promises';
import { extname } from 'path';
import { get as nodecg } from '@tweetr/util/nodecg';
import {
  BlueskyHttpError, describeError, PostError, toNetworkError,
} from '@tweetr/util/errors';
import {
  BlueskyCreateRecordResult,
  BlueskyFacetData,
  BlueskyHashtagData,
  BlueskyMentionData,
  BlueskySession,
  BlueskyUpdateResult,
  MediaData,
  PostOptions,
  PostResult,
} from '@tweetr/bluesky/types';
import {
  hashtagRegex,
  IMAGE_MAX_SIZE,
  mentionRegex,
  POST_MAX_BYTES,
  POST_MAX_GRAPHEMES,
  TAG_MAX_GRAPHEMES,
  REQUEST_TIMEOUT_MS,
  UPLOAD_TIMEOUT_MS,
  VIDEO_MAX_SIZE,
} from '@tweetr/bluesky/constants';
import utf8 from 'utf8';
import { countGraphemes, displayText, shortenLinks } from '@tweetr/bluesky/richtext';

export type ConnectionStatus = Omit<BlueskyStatus, 'timestamp'>;
type StatusListener = (status: ConnectionStatus) => void;

const AUTH_ERRORS = ['ExpiredToken', 'InvalidToken', 'AuthenticationRequired', 'AuthMissing'];
const REFRESH_INTERVAL_MS = 30 * 60 * 1000;

export { countGraphemes };

const BASE_URL = 'https://bsky.social';
const USER_AGENT = 'BussyClient +github.com/bsgmarathon/speedcontrol-tweetr';

function isAuthError(e: unknown): boolean {
  return e instanceof BlueskyHttpError && (e.status === 401 || AUTH_ERRORS.includes(e.code ?? ''));
}

interface XrpcOptions {
  /** Full Authorization header value. */
  auth?: string;
  /** Query string parameters. */
  params?: Record<string, string>;
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as-is (file uploads), together with `contentType`. */
  body?: Uint8Array;
  contentType?: string;
  timeout?: number;
}

/**
 * Calls a Bluesky XRPC endpoint with Node's built-in fetch.
 * Throws a BlueskyHttpError for error responses and a NetworkError if Bluesky could not be reached.
 */
async function xrpc<T>(method: 'GET' | 'POST', nsid: string, options: XrpcOptions = {}): Promise<T> {
  const url = new URL(`/xrpc/${nsid}`, BASE_URL);
  Object.entries(options.params ?? {}).forEach(([key, value]) => url.searchParams.set(key, value));

  const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
  if (options.auth) {
    headers.Authorization = options.auth;
  }

  let body: string | Uint8Array | undefined;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.body) {
    headers['Content-Type'] = options.contentType ?? 'application/octet-stream';
    ({ body } = options);
  }

  let text: string;
  let status: number;
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body as BodyInit | undefined,
      // Covers the whole request including reading the response body
      signal: AbortSignal.timeout(options.timeout ?? REQUEST_TIMEOUT_MS),
    });
    status = res.status;
    text = await res.text();
  } catch (e: unknown) {
    throw toNetworkError(e);
  }

  let data: unknown;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    data = undefined;
  }

  if (status < 200 || status >= 300) {
    const err = data as { error?: string; message?: string; } | undefined;
    throw new BlueskyHttpError(status, err?.error, err?.message ?? (err ? undefined : text.slice(0, 200)));
  }

  return data as T;
}

export default class BlueskyApiClient {
  private session: BlueskySession | null = null;
  private pendingSession: Promise<BlueskySession> | null = null;
  private refreshTimer: NodeJS.Timeout | undefined;

  /** Handles we already resolved to a DID, so we do not look them up for every post. */
  private didCache = new Map<string, string>();

  /**
   * @param offline Never talk to Bluesky at all. Everything that can be checked locally
   *                (text length, media files, placeholders) still is.
   */
  constructor(
    private config: Configschema,
    private onStatus: StatusListener = () => undefined,
    readonly offline = false,
  ) {}

  /**
   * Returns an error message if the text cannot be posted, null if it is fine.
   * Measures the text as it will be posted, so with links shortened.
   */
  static checkText(rawText: string): string | null {
    if (!rawText.trim()) {
      return 'Post text is empty.';
    }

    const text = displayText(rawText);
    const length = countGraphemes(text);
    if (length > POST_MAX_GRAPHEMES) {
      return `Post is too long: ${length}/${POST_MAX_GRAPHEMES} characters.`;
    }

    // Only reachable with lots of multi-byte characters (emoji etc.)
    const bytes = Buffer.byteLength(text, 'utf8');
    if (bytes > POST_MAX_BYTES) {
      return `Post is too large: ${bytes}/${POST_MAX_BYTES} bytes (emoji count as up to 4+ bytes each).`;
    }

    return null;
  }

  /** Checks a media file locally (exists, type, size). Throws a PostError if it cannot be posted. */
  async checkMedia(file: string): Promise<{ contentType: string; fileType: string; }> {
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch (e: unknown) {
      throw new PostError(`Media file not found: ${file}. Re-upload it under Assets or pick other media for this run.`);
    }

    const contentType = this.guessContentType(file);
    const fileType = contentType.split('/')[0];

    if (fileType === 'image' && size > IMAGE_MAX_SIZE) {
      throw new PostError(`Image too large: ${(size / 1e6).toFixed(2)} MB, Bluesky allows ${IMAGE_MAX_SIZE / 1e6} MB.`);
    } else if (fileType === 'video' && size > VIDEO_MAX_SIZE) {
      throw new PostError(`Video too large: ${(size / 1e6).toFixed(2)} MB, Bluesky allows ${VIDEO_MAX_SIZE / 1e6} MB.`);
    } else if (fileType !== 'image' && fileType !== 'video') {
      throw new PostError(`Unsupported media type "${extname(file)}". Use png, jpg, webp or gif.`);
    }

    return { contentType, fileType };
  }

  /** Makes an authenticated, side-effect free request to prove the login works. Throws if not. */
  async verifySession(): Promise<void> {
    if (this.offline) {
      return;
    }

    await this.withAuth(async (_, auth) => {
      await xrpc('GET', 'com.atproto.server.getSession', { auth });
    });
  }

  /** Returns the @handles in the text that do not exist on Bluesky (they would not become links). */
  async findUnresolvedMentions(text: string): Promise<string[]> {
    if (this.offline) {
      return [];
    }

    return (await this.buildFacets(text)).unresolved;
  }

  /**
   * Logs in and keeps the session fresh in the background.
   * Never rejects; failures are reported through the status listener and the log,
   * and the next post attempt will try to log in again.
   */
  async connect(): Promise<void> {
    if (this.offline) {
      return;
    }

    try {
      await this.getSession();
    } catch (e: unknown) {
      // Already reported by login()
    }

    if (!this.refreshTimer) {
      this.refreshTimer = setInterval(() => this.backgroundRefresh(), REFRESH_INTERVAL_MS);
    }
  }

  /**
   * Publishes a post.
   *
   * @param media Embed returned by {@link uploadMedia}, if the post should have an image.
   */
  async post(text: string, media?: MediaData, options: PostOptions = {}): Promise<PostResult> {
    const textError = BlueskyApiClient.checkText(text);
    if (textError) {
      throw new PostError(textError);
    }

    const prepared = await this.buildFacets(text);
    const { facets, unresolved } = prepared;
    const warnings = unresolved.map((h) => `@${h} was not found on Bluesky, so it is not a link.`);

    const record = {
      $type: 'app.bsky.feed.post',
      text: prepared.text,
      createdAt: new Date().toISOString(),
      embed: media,
      facets: facets.length ? facets : undefined,
    };

    if (options.dryRun || this.offline) {
      // Prove the login works (no-op when offline), then stop right before publishing.
      await this.verifySession();
      nodecg().log.info(`[Dry run] Would have posted: ${JSON.stringify(record)}`);
      return { url: null, warnings };
    }

    const data = await this.withAuth((session, auth) => xrpc<BlueskyCreateRecordResult>(
      'POST',
      'com.atproto.repo.createRecord',
      { auth, json: { repo: session.did, collection: 'app.bsky.feed.post', record } },
    ));

    nodecg().log.debug('Post create response', data);

    const rkey = data.uri.split('/').pop();
    const profile = this.session?.handle || this.session?.did;

    return {
      url: rkey && profile ? `https://bsky.app/profile/${profile}/post/${rkey}` : null,
      warnings,
    };
  }

  /**
   * Uploads an image. In a dry run the upload still happens (it is not visible to anyone and
   * Bluesky deletes blobs that never get attached to a post), as that is the only way to know
   * Bluesky accepts the file. Offline mode only does the local checks.
   */
  async uploadMedia(file: string): Promise<MediaData> {
    const { contentType, fileType } = await this.checkMedia(file);

    if (this.offline) {
      nodecg().log.info(`[Offline] Media checked locally, not uploaded: ${file}`);
      const fakeBlob = {
        $type: 'blob' as const, ref: { $link: 'offline' }, mimeType: contentType, size: 0,
      };
      return { $type: 'app.bsky.embed.images', images: [{ alt: '', image: fakeBlob }] };
    }

    const fileBuff = await readFile(file);

    const data = await this.withAuth((_, auth) => xrpc<BlueskyUpdateResult>(
      'POST',
      'com.atproto.repo.uploadBlob',
      {
        auth, body: fileBuff, contentType, timeout: UPLOAD_TIMEOUT_MS,
      },
    ));

    nodecg().log.debug('Image upload response', data);

    // So turns out this does not work???
    // Keep getting "Video not found"
    // Documentation: https://github.com/bluesky-social/atproto/blob/main/lexicons/app/bsky/feed/post.json#L30
    if (fileType === 'video') {
      return {
        $type: 'app.bsky.embed.video',
        video: data.blob,
      };
    }

    return {
      $type: 'app.bsky.embed.images',
      images: [
        {
          alt: '',
          image: data.blob,
        },
      ],
    };
  }

  /**
   * Runs an authenticated request. If the access token turns out to be expired/invalid,
   * the session is refreshed (or re-created) and the request is retried once.
   */
  private async withAuth<T>(fn: (session: BlueskySession, auth: string) => Promise<T>): Promise<T> {
    const session = await this.getSession();

    try {
      return await fn(session, `Bearer ${session.accessJwt}`);
    } catch (e: unknown) {
      if (!isAuthError(e)) {
        throw e;
      }

      nodecg().log.warn('Bluesky token rejected, refreshing session and retrying:', describeError(e));
      const fresh = await this.renewSession(session);
      return fn(fresh, `Bearer ${fresh.accessJwt}`);
    }
  }

  private async getSession(): Promise<BlueskySession> {
    if (this.session) {
      return this.session;
    }
    return this.login();
  }

  /** Logs in, de-duplicating concurrent attempts. */
  private login(): Promise<BlueskySession> {
    if (!this.pendingSession) {
      this.pendingSession = this.doLogin().finally(() => {
        this.pendingSession = null;
      });
    }
    return this.pendingSession;
  }

  private async doLogin(): Promise<BlueskySession> {
    const { identifier, password } = this.config.bluesky ?? {};

    if (!identifier || !password) {
      const message = 'Bluesky identifier/password missing in cfg/speedcontrol-tweetr.json';
      this.onStatus({ state: 'error', handle: identifier || null, message });
      throw new PostError(message);
    }

    this.onStatus({ state: 'connecting', handle: identifier, message: null });

    try {
      const data = await xrpc<BlueskySession>('POST', 'com.atproto.server.createSession', {
        json: { identifier, password },
      });

      this.session = data;
      nodecg().log.info(`Logged in to Bluesky as ${data.handle ?? identifier}`);
      this.onStatus({ state: 'connected', handle: data.handle ?? identifier, message: null });

      return data;
    } catch (e: unknown) {
      const message = `Bluesky login failed: ${describeError(e)}`;
      nodecg().log.error(message);
      this.onStatus({ state: 'error', handle: identifier, message });
      throw new PostError(message);
    }
  }

  /** Refreshes the given session, falling back to a full login if that fails. */
  private async renewSession(old: BlueskySession): Promise<BlueskySession> {
    // Someone else already renewed it in the meantime
    if (this.session && this.session !== old) {
      return this.session;
    }

    this.session = null;

    try {
      const data = await xrpc<BlueskySession>('POST', 'com.atproto.server.refreshSession', {
        auth: `Bearer ${old.refreshJwt}`,
      });
      this.session = data;
      this.onStatus({ state: 'connected', handle: data.handle ?? old.handle ?? null, message: null });
      return data;
    } catch (e: unknown) {
      nodecg().log.warn('Bluesky session refresh failed, logging in again:', describeError(e));
      return this.login();
    }
  }

  private async backgroundRefresh(): Promise<void> {
    try {
      if (this.session) {
        await this.renewSession(this.session);
      } else {
        await this.login();
      }
    } catch (e: unknown) {
      // login() already reported it; the next post attempt will retry.
    }
  }

  private guessContentType(fileName: string): string {
    switch (extname(fileName).toLowerCase()) {
      case '.png':
        return 'image/png';
      case '.jpg':
      case '.jpeg':
        return 'image/jpeg';
      case '.webp':
        return 'image/webp';
      case '.gif':
        return 'image/gif';
      case '.mp4':
        return 'video/mp4';
      default:
        return 'application/octet-stream';
    }
  }

  private async fetchTheStupidDid(handle: string): Promise<string | null> {
    const cached = this.didCache.get(handle.toLowerCase());
    if (cached) {
      return cached;
    }

    try {
      const data = await xrpc<{ did: string; }>('GET', 'com.atproto.identity.resolveHandle', {
        params: { handle },
      });

      this.didCache.set(handle.toLowerCase(), data.did);
      return data.did;
    } catch (e: unknown) {
      nodecg().log.warn(`Could not resolve Bluesky handle @${handle}, it will not be linked:`, describeError(e));
      return null;
    }
  }

  private static spans(message: string, regex: RegExp): { start: number; end: number; text: string; }[] {
    const result: { start: number; end: number; text: string; }[] = [];

    // Iterators do not have forEach

    for (const match of message.matchAll(regex)) {
      const entity = match[1];
      // match[0] is "<optional prefix char><entity>"
      const start = (match.index ?? 0) + match[0].length - entity.length;

      result.push({ start, end: start + entity.length, text: entity });
    }

    return result;
  }

  private parseMentions(message: string): BlueskyMentionData[] {
    return BlueskyApiClient.spans(message, mentionRegex).map(({ start, end, text }) => ({
      start,
      end,
      handle: utf8.decode(text).substring(1), // strip off the '@'
    }));
  }

  private parseHashtags(message: string): BlueskyHashtagData[] {
    return BlueskyApiClient.spans(message, hashtagRegex)
      .map(({ start, end, text }) => ({
        start,
        end,
        tag: utf8.decode(text).substring(1), // strip off the '#'
      }))
      // Too long tags stay plain text instead of getting the whole post rejected
      .filter(({ tag }) => countGraphemes(tag) <= TAG_MAX_GRAPHEMES);
  }

  async parseFacets(message: string): Promise<BlueskyFacetData[]> {
    return (await this.buildFacets(message)).facets;
  }

  /**
   * Shortens links for display and builds the facets (links, mentions, hashtags) for the result.
   * Returns the text to post, which is NOT the same as the input if it contains links.
   */
  private async buildFacets(message: string): Promise<{
    text: string; facets: BlueskyFacetData[]; unresolved: string[];
  }> {
    const { text, links } = shortenLinks(message);
    // utf8.encode gives us a string with one char per byte, so indices are byte offsets
    const utf8Message = utf8.encode(text);
    const toByte = (index: number): number => Buffer.byteLength(text.slice(0, index), 'utf8');
    const facets: BlueskyFacetData[] = [];

    // Links go first, so they always win over a mention/hashtag that overlaps them below
    links.forEach((link) => {
      facets.push({
        index: { byteStart: toByte(link.start), byteEnd: toByte(link.end) },
        features: [{ $type: 'app.bsky.richtext.facet#link', uri: link.uri }],
      });
    });

    // Offline we cannot resolve handles, so mentions just stay plain text
    const mentions = this.offline ? [] : this.parseMentions(utf8Message);
    const dids = await Promise.all(mentions.map((m) => this.fetchTheStupidDid(m.handle)));
    const unresolved: string[] = [];

    mentions.forEach((mention, i) => {
      const did = dids[i];
      if (!did) {
        unresolved.push(mention.handle);
      } else {
        facets.push({
          index: { byteStart: mention.start, byteEnd: mention.end },
          features: [{ $type: 'app.bsky.richtext.facet#mention', did }],
        });
      }
    });

    this.parseHashtags(utf8Message).forEach((hashtag) => {
      facets.push({
        index: { byteStart: hashtag.start, byteEnd: hashtag.end },
        features: [{ $type: 'app.bsky.richtext.facet#tag', tag: hashtag.tag }],
      });
    });

    // Drop facets overlapping an earlier one (e.g. a "#anchor" or "@user" inside a URL)
    const accepted: BlueskyFacetData[] = [];
    facets.forEach((facet) => {
      const overlaps = accepted.some(
        (a) => facet.index.byteStart < a.index.byteEnd && a.index.byteStart < facet.index.byteEnd,
      );
      if (!overlaps) {
        accepted.push(facet);
      }
    });

    // Shortened links are only clickable through their facet. Never post one without it.
    const linkFacets = accepted.filter((f) => f.features[0].$type === 'app.bsky.richtext.facet#link');
    if (linkFacets.length !== links.length) {
      throw new PostError('Internal error: a shortened link would not be clickable, refusing to post.');
    }

    return {
      text,
      facets: accepted.sort((a, b) => a.index.byteStart - b.index.byteStart),
      unresolved,
    };
  }
}
