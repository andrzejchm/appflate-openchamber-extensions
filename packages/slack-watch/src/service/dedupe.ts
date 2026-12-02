import type { Found } from './types.ts';

// Slack search lags a little behind posting, so the cursor trails the clock by this much and a message
// that is indexed late is still ahead of it. Messages already delivered stay in `seen` until the cursor passes them.
export const OVERLAP_SECONDS = 600;
export const MAX_CATCHUP_SECONDS = 48 * 3600;
export const SEEN_MAX = 100;
export const STATE_MAX_CHARS = 3800;

export const trailingCursor = (cursor: number, nowSeconds: number): number => Math.max(cursor, nowSeconds - OVERLAP_SECONDS);

export const startCursor = (saved: number | null, nowSeconds: number): number => (
  saved === null ? nowSeconds : Math.max(saved, nowSeconds - MAX_CATCHUP_SECONDS)
);

export const pruneSeen = (seen: Iterable<string>, cursor: number): string[] => (
  [...new Set(seen)]
    .filter((ts) => Number(ts) > cursor)
    .sort((a, b) => Number(b) - Number(a))
    .slice(0, SEEN_MAX)
);

export const freshMessages = (found: Found[], cursor: number, seen: ReadonlySet<string>): Found[] => {
  const byTs = new Map<string, Found>();
  for (const message of found) {
    if (Number(message.ts) > cursor && !seen.has(message.ts)) byTs.set(message.ts, message);
  }
  return [...byTs.values()].sort((a, b) => Number(a.ts) - Number(b.ts));
};

export const fitState = <T extends { seen: string[] }>(state: T): T => {
  let next = state;
  while (next.seen.length > 0 && JSON.stringify(next).length > STATE_MAX_CHARS) next = { ...next, seen: next.seen.slice(0, Math.floor(next.seen.length / 2)) };
  return next;
};

// Slack's after: is day-granular and exclusive and reads the day in the user's timezone, so go two days back in UTC.
export const searchAfterDay = (cursor: number): string => new Date((cursor - 2 * 86400) * 1000).toISOString().slice(0, 10);
