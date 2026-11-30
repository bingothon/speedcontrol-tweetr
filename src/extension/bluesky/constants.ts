/* eslint-disable @stylistic/max-len */
// All regexes are run against a UTF-8 "byte string" (see utf8.encode), so match indices are byte offsets.
// Group 1 is always the actual entity; the non-capturing prefix makes sure it starts at the beginning
// of the text or after a non-word character.

// regex based on: https://atproto.com/specs/handle#handle-identifier-syntax
export const mentionRegex = /(?:^|\W)(@([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)/g;

export const urlRegex = /(?:^|\W)(https?:\/\/(www\.)?[-a-zA-Z0-9@:%._x+~#=]{1,256}\.[a-zA-Z0-9()]{1,6}\b([-a-zA-Z0-9()@:%_+.~#?&//=]*[-a-zA-Z0-9@%_+~#//=])?)/g;

export const hashtagRegex = /(?:^|\W)(#[a-zA-Z0-9_-]*[a-zA-Z_-][a-zA-Z0-9_-]*)/g;

// Limits from the Bluesky lexicons (checked against @atproto/api 0.32.10, November 2026):
// app.bsky.embed.images / app.bsky.embed.video / app.bsky.feed.post / app.bsky.richtext.facet
export const IMAGE_MAX_SIZE = 2000000; // bytes ("May be up to 2 MB, formerly limited to 1 MB")
export const VIDEO_MAX_SIZE = 300000000; // bytes ("May be up to 300mb, formerly limited to 100mb")

/** Post text limits: both have to be met. */
export const POST_MAX_GRAPHEMES = 300;
export const POST_MAX_BYTES = 3000;

/** Hashtag limit (without the '#'); longer tags would make Bluesky reject the whole post. */
export const TAG_MAX_GRAPHEMES = 64;

export const REQUEST_TIMEOUT_MS = 20000;
export const UPLOAD_TIMEOUT_MS = 60000;
