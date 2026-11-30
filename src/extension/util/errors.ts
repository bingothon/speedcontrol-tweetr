/**
 * An error whose message is already written for the dashboard operator,
 * so it can be shown as-is without any further decoration.
 */
export class PostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PostError';
  }
}

/** Bluesky answered, but with an error status. */
export class BlueskyHttpError extends Error {
  constructor(
    readonly status: number,
    /** Bluesky's error code, e.g. "ExpiredToken" or "RateLimitExceeded". */
    readonly code: string | undefined,
    readonly detail: string | undefined,
  ) {
    super(`HTTP ${status}${code ? ` ${code}` : ''}${detail ? `: ${detail}` : ''}`);
    this.name = 'BlueskyHttpError';
  }
}

/** Bluesky could not be reached at all (DNS, refused connection, timeout, ...). */
export class NetworkError extends Error {
  constructor(message: string, readonly code: string | undefined) {
    super(message);
    this.name = 'NetworkError';
  }
}

const NETWORK_CODES: Record<string, string> = {
  TimeoutError: 'the request timed out',
  ETIMEDOUT: 'the request timed out',
  UND_ERR_CONNECT_TIMEOUT: 'the request timed out',
  UND_ERR_HEADERS_TIMEOUT: 'the request timed out',
  ENOTFOUND: 'DNS lookup failed (is the internet connection up?)',
  EAI_AGAIN: 'DNS lookup failed (is the internet connection up?)',
  ECONNREFUSED: 'the connection was refused',
  ECONNRESET: 'the connection was reset',
  UND_ERR_SOCKET: 'the connection was reset',
  ENETUNREACH: 'the network is unreachable',
};

/** Turns whatever `fetch` threw into a NetworkError with a readable reason. */
export function toNetworkError(e: unknown): NetworkError {
  // Timeouts from AbortSignal.timeout() are a DOMException named "TimeoutError"; everything else
  // is a TypeError("fetch failed") with the real reason (an errno-style code) in `cause`.
  const err = e as { name?: string; message?: string; cause?: { code?: string; message?: string; }; };
  const code = err?.name === 'TimeoutError' ? 'TimeoutError' : err?.cause?.code;
  const reason = (code && NETWORK_CODES[code]) || err?.cause?.message || err?.message || String(e);
  return new NetworkError(reason, code);
}

/**
 * Turns anything thrown while talking to Bluesky (or the file system) into
 * a single human readable line.
 */
export function describeError(e: unknown): string {
  if (e instanceof PostError) {
    return e.message;
  }

  if (e instanceof BlueskyHttpError) {
    const detail = [e.code, e.detail].filter(Boolean).join(': ');

    if (e.status === 429) {
      return `Bluesky rate limit hit (HTTP 429)${detail ? ` - ${detail}` : ''}. Wait a bit and retry.`;
    }

    if (e.status >= 500) {
      return `Bluesky is having problems (HTTP ${e.status})${detail ? ` - ${detail}` : ''}. Retry in a moment.`;
    }

    return `Bluesky rejected the request (HTTP ${e.status})${detail ? ` - ${detail}` : ''}`;
  }

  if (e instanceof NetworkError) {
    return `Could not reach Bluesky: ${e.message}`;
  }

  if (e instanceof Error) {
    const { code } = e as NodeJS.ErrnoException;
    if (code === 'ENOENT') {
      return `File not found: ${(e as NodeJS.ErrnoException).path ?? e.message}`;
    }

    return e.message;
  }

  return String(e);
}
