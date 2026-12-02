import type { ThreadRef } from './types.ts';

const SHORT = /^([CGD][A-Z0-9]+):(\d+\.\d+)$/;
const ARCHIVE_PATH = /^\/archives\/([A-Z0-9]+)\/p(\d{7,})\/?$/;
const TS = /^\d+\.\d+$/;

// p1796253686367809 is the ts 1796253686.367809: the last six digits are the microseconds.
const permalinkTs = (digits: string): string => `${digits.slice(0, -6)}.${digits.slice(-6)}`;

// Accepts a message permalink (the root is its thread_ts when present, else the message itself) or `<channelId>:<thread_ts>`.
export const parseThreadRef = (value: unknown): ThreadRef | null => {
  if (typeof value !== 'string') return null;
  const text = value.trim().replace(/^<(.*)>$/, '$1').replace(/\|.*$/, '');
  const short = SHORT.exec(text);
  if (short !== null) return { channelId: short[1] ?? '', threadTs: short[2] ?? '', origin: null };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.slack.com')) return null;
  const path = ARCHIVE_PATH.exec(url.pathname);
  if (path === null) return null;
  const rootParam = url.searchParams.get('thread_ts');
  if (rootParam !== null && !TS.test(rootParam)) return null;
  return { channelId: path[1] ?? '', threadTs: rootParam ?? permalinkTs(path[2] ?? ''), origin: url.origin };
};

// Search results carry the thread in the permalink, for the root message too.
export const permalinkThreadTs = (permalink: string): string | null => {
  const match = /[?&]thread_ts=(\d+\.\d+)/.exec(permalink);
  return match === null ? null : (match[1] ?? null);
};

export const replyPermalink = (origin: string, ref: ThreadRef, ts: string): string => (
  `${origin}/archives/${ref.channelId}/p${ts.replace('.', '')}?thread_ts=${ref.threadTs}&cid=${ref.channelId}`
);
