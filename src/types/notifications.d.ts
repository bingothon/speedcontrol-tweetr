/** Payload of the `tweetrNotification` message the extension broadcasts to dashboard panels. */
export interface TweetrNotification {
  level: 'success' | 'info' | 'warning' | 'error';
  title: string;
  message: string;
  runId: string | null;
  postUrl: string | null;
}

/** Result returned to the dashboard after an `importCSV` message. */
export interface ImportCsvResult {
  imported: number;
  /** Rows without a post that didn't match a run (day headers, notes), left out on purpose. */
  ignored: number;
  skipped: { line: number; run: string; reason: string; }[];
  warnings: string[];
}

export interface PreflightIssue {
  runId: string | null;
  run: string;
  level: 'error' | 'warning';
  message: string;
}

/** Result returned to the dashboard after a `checkAllPosts` message. */
export interface PreflightResult {
  checked: number;
  issues: PreflightIssue[];
}
