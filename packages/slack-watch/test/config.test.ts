import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseConfig, parseDays } from '../src/service/config.ts';
import type { WaitArgs } from '../src/service/types.ts';
import { intervalElapsed, isActive } from '../src/service/schedule.ts';

test('defaults: every day, around the clock, own and bot messages ignored, 2 minutes', () => {
  const parsed = parseConfig({}, 'Europe/Warsaw');
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.config, { minIntervalMs: 120_000, window: null, days: null, timezone: 'Europe/Warsaw', ignoreOwn: true, ignoreBots: true, channels: [], tokenFile: '' });
});

test('reads every argument', () => {
  const parsed = parseConfig({ minIntervalMinutes: 5, window: '8:30-16:30', days: '1-5', timezone: 'Europe/Warsaw', ignoreOwn: false, ignoreBots: false, channels: '#Dev, C0123ABCD ,', tokenFile: ' secrets/slack ' }, 'UTC');
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.config, { minIntervalMs: 300_000, window: { fromMin: 510, toMin: 990 }, days: [1, 2, 3, 4, 5], timezone: 'Europe/Warsaw', ignoreOwn: false, ignoreBots: false, channels: ['dev', 'c0123abcd'], tokenFile: 'secrets/slack' });
});

test('refuses bad arguments with a sentence the agent can act on', () => {
  for (const args of [{ minIntervalMinutes: 0 } as WaitArgs, { window: '08:30' }, { window: '08:30-' }, { window: '25:00-10:00' }, { window: '09:00-09:00' }, { window: '9-17' }, { days: '0-9' }, { days: '5-1' }, { timezone: 'Mars/Base' }]) {
    const parsed = parseConfig(args, 'UTC');
    assert.equal(parsed.ok, false, JSON.stringify(args));
  }
});

test('a window can run past midnight and allows spaces around the dash', () => {
  const parsed = parseConfig({ window: '22:00 - 06:00' }, 'UTC');
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.config.window, { fromMin: 1320, toMin: 360 });
});

test('parses ISO weekday ranges and lists', () => {
  assert.deepEqual(parseDays('1-5'), [1, 2, 3, 4, 5]);
  assert.deepEqual(parseDays('1,3,5-7'), [1, 3, 5, 6, 7]);
  assert.equal(parseDays(''), null);
  assert.equal(parseDays('mon'), null);
});

const at = (iso: string): number => Date.parse(iso);

test('the window and the weekdays are read in the given timezone', () => {
  const config = { window: { fromMin: 510, toMin: 990 }, days: [1, 2, 3, 4, 5], timezone: 'Europe/Warsaw' };
  assert.equal(isActive(at('2026-12-02T08:00:00Z'), config), true);
  assert.equal(isActive(at('2026-12-02T07:00:00Z'), config), false, '08:00 in Warsaw is before 08:30');
  assert.equal(isActive(at('2026-12-02T15:30:00Z'), config), false, '16:30 in Warsaw is the end, exclusive');
  assert.equal(isActive(at('2026-12-05T10:00:00Z'), config), false, 'Saturday');
});

test('no window means all day; no days means every day', () => {
  assert.equal(isActive(at('2026-12-06T03:00:00Z'), { window: null, days: null, timezone: 'UTC' }), true);
  assert.equal(isActive(at('2026-12-06T03:00:00Z'), { window: null, days: [1], timezone: 'UTC' }), false, 'Sunday is 7');
});

test('a window past midnight counts its early hours for the day it opened on', () => {
  const config = { window: { fromMin: 22 * 60, toMin: 6 * 60 }, days: [5], timezone: 'UTC' };
  assert.equal(isActive(at('2026-12-04T23:00:00Z'), config), true, 'Friday 23:00');
  assert.equal(isActive(at('2026-12-05T02:00:00Z'), config), true, 'Saturday 02:00 still belongs to Friday');
  assert.equal(isActive(at('2026-12-05T23:00:00Z'), config), false, 'Saturday 23:00');
  assert.equal(isActive(at('2026-12-05T12:00:00Z'), config), false, 'midday');
});

test('the minimum interval gates polls', () => {
  assert.equal(intervalElapsed(200_000, 0, 120_000), true);
  assert.equal(intervalElapsed(100_000, 0, 120_000), false);
  assert.equal(intervalElapsed(120_000, 0, 120_000), true);
});
