import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitState, freshMessages, pruneSeen, searchAfterDay, startCursor } from '../src/service/dedupe.ts';
import { buildSummary, channelHeader, cleanText, oneLine, SUMMARY_MAX } from '../src/service/summary.ts';
import type { Found, Message } from '../src/service/types.ts';

const wake = (messages: Message[], filePath: string, capped = false): string => buildSummary(messages, filePath, channelHeader(messages, capped, 'Aurora'));

const message = (n: number, over: Partial<Message> = {}): Message => ({
  ts: `${1_800_000_000 + n}.000100`,
  at: '2027-01-15T08:00:00.000Z',
  conversationId: 'C1',
  conversation: n % 2 === 0 ? '#dev' : 'DM @Ann',
  dm: n % 2 !== 0,
  authorId: 'U1',
  author: 'Ann Example',
  permalink: `https://acme.slack.com/archives/C1/p${n}`,
  text: `message number ${n} ${'x'.repeat(300)}`,
  ...over,
});

test('a short list is printed whole, each message on one line', () => {
  const summary = wake([message(1), message(2)], '/data/deliveries/a.json');
  const lines = summary.split('\n');
  assert.match(lines[0] ?? '', /^2 new Slack messages in 2 conversations \(.*\) in the Aurora Slack workspace\.$/);
  assert.match(lines[1] ?? '', /\/data\/deliveries\/a\.json$/);
  assert.equal(lines.length, 4);
  assert.match(lines[2] ?? '', /^- DM @Ann \| Ann Example \| https:\/\/acme\.slack\.com\/archives\/C1\/p1 \| message number 1 x+…$/);
  assert.ok(!summary.includes('+'));
});

test('a long list is cut under the host limit and says how many are in the file', () => {
  const many = Array.from({ length: 60 }, (_, i) => message(i));
  const summary = wake(many, '/data/deliveries/a.json');
  assert.ok(summary.length <= SUMMARY_MAX, `${summary.length}`);
  const last = summary.split('\n').at(-1) ?? '';
  assert.match(last, /^\+\d+ more in the file$/);
  const shown = summary.split('\n').filter((line) => line.startsWith('- ')).length;
  assert.equal(Number(/\d+/.exec(last)?.[0]), 60 - shown);
  assert.ok(shown > 5);
  assert.ok(summary.includes('/data/deliveries/a.json'));
});

test('the header says when the search limit hid older messages', () => {
  assert.match(wake([message(1)], '/f.json', true), /search limit was reached/);
});

test('summary text has no angle brackets for the host to strip and no line breaks inside a message', () => {
  const summary = wake([message(1, { text: 'see <b>this</b>\nsecond line' })], '/f.json');
  assert.ok(!summary.includes('<'));
  assert.equal(summary.split('\n').length, 3);
});

test('cleanText turns Slack markup into plain text', () => {
  const names = new Map([['U2', 'Bob']]);
  assert.equal(cleanText('hi <@U2> and <@U3|carl> in <#C1|dev> <!here> <https://x.io|docs> <https://y.io> a &amp; b &lt;3', names), 'hi @Bob and @carl in #dev @here docs https://y.io a & b <3');
});

test('oneLine flattens and truncates', () => {
  assert.equal(oneLine('a\n\n b   c', 20), 'a b c');
  assert.equal(oneLine('abcdefghij', 5), 'abcd…');
});

const found = (ts: string, over: Partial<Found> = {}): Found => ({ ts, channelId: 'C1', channelName: 'dev', userId: 'U1', username: null, bot: false, permalink: '', text: 't', ...over });

test('freshMessages keeps what is newer than the floor and not seen, oldest first, once', () => {
  const list = [found('105.1'), found('99.0'), found('103.5'), found('103.5'), found('101.2')];
  assert.deepEqual(freshMessages(list, 100, new Set(['101.2'])).map((m) => m.ts), ['103.5', '105.1']);
});

test('pruneSeen drops what the cursor has passed, newest first, bounded', () => {
  assert.deepEqual(pruneSeen(['5.1', '10.2', '20.3', '20.3'], 6), ['20.3', '10.2']);
  const long = Array.from({ length: 300 }, (_, i) => `${1000 + i}.0`);
  assert.equal(pruneSeen(long, 0).length, 100);
});

test('fitState shrinks the seen list until the state fits 4096 characters', () => {
  const seen = Array.from({ length: 100 }, (_, i) => `${1_800_000_000 + i}.000100`);
  const state = fitState({ v: 1, lastPolledAt: 1, cursor: 2, since: 0, seen });
  assert.ok(JSON.stringify(state).length <= 4096);
  const tight = fitState({ v: 1, lastPolledAt: 1, cursor: 2, since: 0, seen: Array.from({ length: 400 }, (_, i) => `${1_800_000_000 + i}.000100`) });
  assert.ok(JSON.stringify(tight).length <= 4096);
});

test('startCursor starts at now without a checkpoint and never reaches back more than 48 hours', () => {
  assert.equal(startCursor(null, 1000), 1000);
  assert.equal(startCursor(990, 1000), 990);
  assert.equal(startCursor(1000 - 10 * 86400, 1000 + 0), 1000 - 48 * 3600);
});

test('the search day is two UTC days before the cursor, so no timezone loses a message', () => {
  assert.equal(searchAfterDay(Date.parse('2026-12-02T00:30:00Z') / 1000), '2026-11-30');
});
