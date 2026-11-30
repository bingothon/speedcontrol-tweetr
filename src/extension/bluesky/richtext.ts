/*
 * Pure text helpers, shared by the extension and the dashboard (edit dialog counter),
 * so both count characters the exact same way. Keep this file free of Node imports
 * and only use relative imports.
 */
import { urlRegex } from './constants';

export interface LinkSpan {
  /** UTF-16 index (normal JS string index) in the shortened text, inclusive. */
  start: number;
  /** UTF-16 index in the shortened text, exclusive. */
  end: number;
  /** The full URL the link points to. */
  uri: string;
}

/** Counts user-perceived characters, which is what Bluesky's 300 limit is based on. */
export function countGraphemes(text: string): number {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { Segmenter } = Intl as any;
  if (Segmenter) {
    return [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].length;
  }
  return [...text].length;
}

/**
 * How a link is displayed, the same way the official Bluesky app does it:
 * no protocol, and long paths cut off after 13 characters with "...".
 *   https://twitch.tv/bsgmarathon            -> twitch.tv/bsgmarathon
 *   https://example.com/a/very/long/path?x=1 -> example.com/a/very/long/...
 */
export function toShortUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return url;
    }

    const path = (parsed.pathname === '/' ? '' : parsed.pathname) + parsed.search + parsed.hash;
    return parsed.host + (path.length > 15 ? `${path.slice(0, 13)}...` : path);
  } catch {
    return url;
  }
}

/**
 * Replaces every http(s) link in the text with its short display form and returns
 * where each one ended up together with its full URL.
 *
 * The two always go together: a link is only shortened here if it is also returned
 * in `links`, and every entry in `links` must become a link facet in the post.
 * That is what keeps a shortened link clickable instead of turning it into plain text.
 */
export function shortenLinks(text: string): { text: string; links: LinkSpan[]; } {
  let result = '';
  let last = 0;
  const links: LinkSpan[] = [];

  for (const match of text.matchAll(new RegExp(urlRegex.source, urlRegex.flags))) {
    const uri = match[1];
    const uriStart = (match.index ?? 0) + match[0].length - uri.length;
    const display = toShortUrl(uri);

    result += text.slice(last, uriStart);
    links.push({ start: result.length, end: result.length + display.length, uri });
    result += display;
    last = uriStart + uri.length;
  }

  result += text.slice(last);

  return { text: result, links };
}

/** The text exactly as it will appear in the post (and count towards the limit). */
export function displayText(text: string): string {
  return shortenLinks(text).text;
}
