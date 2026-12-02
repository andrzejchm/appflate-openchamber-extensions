import type { Config } from './types.ts';

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

export const localTime = (ms: number, timezone: string): { weekday: number; minutes: number } => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(ms));
  const get = (type: string): string => parts.find((part) => part.type === type)?.value ?? '';
  return { weekday: WEEKDAYS[get('weekday')] ?? 1, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
};

// The days filter names the day a window opens on, so the early hours of an overnight window belong to the day before.
export const isActive = (ms: number, config: Pick<Config, 'window' | 'days' | 'timezone'>): boolean => {
  const { weekday, minutes } = localTime(ms, config.timezone);
  let day = weekday;
  if (config.window !== null) {
    const { fromMin, toMin } = config.window;
    if (fromMin < toMin) {
      if (minutes < fromMin || minutes >= toMin) return false;
    } else if (minutes >= toMin && minutes < fromMin) {
      return false;
    } else if (minutes < toMin) {
      day = weekday === 1 ? 7 : weekday - 1;
    }
  }
  return config.days === null || config.days.includes(day);
};

export const intervalElapsed = (now: number, lastPolledAt: number, minIntervalMs: number): boolean => now - lastPolledAt >= minIntervalMs;
