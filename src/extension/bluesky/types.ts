export interface BlueskySession {
  accessJwt: string;
  refreshJwt: string;
  did: string;
  handle?: string;
}

export interface BlueskyCreateRecordResult {
  uri: string;
  cid: string;
}

export interface BlueskyUpdateResult {
  blob: {
    $type: 'blob';
    ref: {
      $link: string;
    };
    mimeType: string;
    size: number;
  };
}

export type MediaData = BlueskyImageData | BlueskyVideoData;

export interface BlueskyImageData {
  $type: 'app.bsky.embed.images';
  images: {
    alt: string;
    image: BlueskyUpdateResult['blob'];
  }[];
}

export interface BlueskyVideoData {
  $type: 'app.bsky.embed.video';
  video: BlueskyUpdateResult['blob'];
}

export interface BlueskySpanData {
  start: number;
  end: number;
}

export interface BlueskyMentionData extends BlueskySpanData {
  handle: string;
}

export interface BlueskyHashtagData extends BlueskySpanData {
  tag: string;
}

type FacetFeature
  = { $type: 'app.bsky.richtext.facet#mention'; did: string; }
    | { $type: 'app.bsky.richtext.facet#link'; uri: string; }
    | { $type: 'app.bsky.richtext.facet#tag'; tag: string; };

export interface BlueskyFacetData {
  index: {
    byteStart: number;
    byteEnd: number;
  };
  features: FacetFeature[];
}

export interface PostOptions {
  /** Do everything except actually publishing the post. */
  dryRun?: boolean;
}

export interface PostResult {
  /** Public, human-openable URL of the created post (null in a dry run). */
  url: string | null;
  /** Things that did not stop the post, but the operator should know about. */
  warnings: string[];
}
