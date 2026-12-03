import { parseThreadRef } from './thread.ts';
import type { Config, ThreadConfig, WaitArgs } from './types.ts';

export const MIN_INTERVAL_MINUTES = 0.5;
export const MAX_INTERVAL_MINUTES = 1440;
export const DEFAULT_INTERVAL_MINUTES = 2;

const CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;

export const systemTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;

const text = (args: WaitArgs, name: string): string => {
  const value = args[name];
  return typeof value === 'string' ? value.trim() : '';
};

const clock = (value: string): number | null => {
  const match = CLOCK.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

export const parseDays = (value: string): number[] | null => {
  if (value === '') return null;
  const days = new Set<number>();
  for (const part of value.split(',')) {
    const range = /^\s*([1-7])\s*(?:-\s*([1-7])\s*)?$/.exec(part);
    if (range === null) return null;
    const first = Number(range[1]);
    const last = range[2] === undefined ? first : Number(range[2]);
    if (last < first) return null;
    for (let day = first; day <= last; day += 1) days.add(day);
  }
  return [...days].sort((a, b) => a - b);
};

const validTimezone = (zone: string): boolean => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};

const flag = (args: WaitArgs, name: string): boolean => (typeof args[name] === 'boolean' ? args[name] : true);

export const parseConfig = (args: WaitArgs, fallbackTimezone: string): { ok: true; config: Config } | { ok: false; error: string } => {
  const interval = args.minIntervalMinutes === undefined ? DEFAULT_INTERVAL_MINUTES : Number(args.minIntervalMinutes);
  if (!Number.isFinite(interval) || interval < MIN_INTERVAL_MINUTES || interval > MAX_INTERVAL_MINUTES) {
    return { ok: false, error: `minIntervalMinutes must be between ${MIN_INTERVAL_MINUTES} and ${MAX_INTERVAL_MINUTES}.` };
  }

  const windowText = text(args, 'window');
  let window: Config['window'] = null;
  if (windowText !== '') {
    const parts = /^(\S+?)\s*-\s*(\S+)$/.exec(windowText);
    const fromMin = parts === null ? null : clock(parts[1] ?? '');
    const toMin = parts === null ? null : clock(parts[2] ?? '');
    if (fromMin === null || toMin === null) return { ok: false, error: 'window must be HH:mm-HH:mm, for example 08:30-16:30.' };
    if (fromMin === toMin) return { ok: false, error: 'window must start and end at different times. Leave it out to watch around the clock.' };
    window = { fromMin, toMin };
  }

  const daysText = text(args, 'days');
  const days = parseDays(daysText);
  if (daysText !== '' && days === null) return { ok: false, error: 'days must be ISO weekdays 1 to 7, like 1-5 or 1,3,5.' };

  const timezone = text(args, 'timezone') || fallbackTimezone;
  if (!validTimezone(timezone)) return { ok: false, error: `timezone "${timezone}" is not an IANA timezone, for example Europe/Warsaw.` };

  const channels = text(args, 'channels')
    .split(',')
    .map((entry) => entry.trim().replace(/^#/, '').toLowerCase())
    .filter((entry) => entry !== '');

  return {
    ok: true,
    config: {
      minIntervalMs: interval * 60_000,
      window,
      days,
      timezone,
      ignoreOwn: flag(args, 'ignoreOwn'),
      ignoreBots: flag(args, 'ignoreBots'),
      channels,
      tokenFile: text(args, 'tokenFile'),
    },
  };
};

export const parseThreadConfig = (args: WaitArgs, fallbackTimezone: string): { ok: true; config: ThreadConfig } | { ok: false; error: string } => {
  const parsed = parseConfig(args, fallbackTimezone);
  if (!parsed.ok) return parsed;
  const thread = parseThreadRef(args.thread);
  if (thread === null) {
    return { ok: false, error: 'thread must be a Slack message permalink (https://<team>.slack.com/archives/C0123ABCD/p1796253686367809) or <channelId>:<thread_ts> such as C0123ABCD:1796253686.367809.' };
  }
  return { ok: true, config: { ...parsed.config, thread, includeParent: typeof args.includeParent === 'boolean' ? args.includeParent : false } };
};
