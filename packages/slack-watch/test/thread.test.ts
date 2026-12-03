import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseThreadConfig } from '../src/service/config.ts';
import { SUMMARY_MAX } from '../src/service/summary.ts';
import { parseThreadRef, permalinkThreadTs } from '../src/service/thread.ts';
import { checkThread, startThread } from '../src/service/thread-watch.ts';
import type { WaitState } from '../src/service/types.ts';
import { deps, fakeSlack, match, memoryStore, NOW, nowSeconds, reply, rootMatch, ROOT_TS, THREAD, TOKEN_REF, ts } from './helpers.ts';

const KEY = `thread:T1:U1:C1:${ROOT_TS}`;
const freshState = (over: Partial<WaitState> = {}): WaitState => ({ v: 1, lastPolledAt: 0, cursor: nowSeconds - 120, since: nowSeconds - 3600, seen: [], token: TOKEN_REF, ...over });
const check = (d: ReturnType<typeof deps>, args: Record<string, string | number | boolean> = {}, state: unknown = freshState()) => checkThread(d, { id: 'w1', args: { thread: THREAD, ...args }, state });
const withReplies = (pages: ReturnType<typeof reply>[][], extra: Parameters<typeof fakeSlack>[2] = {}) => fakeSlack([], undefined, { root: rootMatch(), pages, ...extra });

test('a permalink names the thread: thread_ts is the root when present, else the message itself', () => {
  assert.deepEqual(parseThreadRef('https://stikkyapp.slack.com/archives/C0AKEE17UCX/p1796253743819639?thread_ts=1796224745.009029'), { channelId: 'C0AKEE17UCX', threadTs: '1796224745.009029', origin: 'https://stikkyapp.slack.com' });
  assert.deepEqual(parseThreadRef('https://acme.slack.com/archives/C0123ABCD/p1796253686367809'), { channelId: 'C0123ABCD', threadTs: '1796253686.367809', origin: 'https://acme.slack.com' });
  assert.deepEqual(parseThreadRef('  <https://acme.slack.com/archives/G0123ABCD/p1796253686367809?thread_ts=1796253000.000100&cid=G0123ABCD|link>  '), { channelId: 'G0123ABCD', threadTs: '1796253000.000100', origin: 'https://acme.slack.com' });
  assert.deepEqual(parseThreadRef('C0123ABCD:1796253686.367809'), { channelId: 'C0123ABCD', threadTs: '1796253686.367809', origin: null });
  assert.deepEqual(parseThreadRef('D0123ABCD:1796253686.367809'), { channelId: 'D0123ABCD', threadTs: '1796253686.367809', origin: null });
});

test('anything that is not a Slack thread reference is refused', () => {
  for (const bad of [undefined, 5, '', 'hello', 'C0123ABCD', 'C0123ABCD:12345', 'c0123abcd:1.2', 'http://acme.slack.com/archives/C0123ABCD/p1796253686367809', 'https://evil.com/archives/C0123ABCD/p1796253686367809', 'https://acme.slack.com/messages/C0123ABCD/p1796253686367809', 'https://acme.slack.com/archives/C0123ABCD/p123', 'https://acme.slack.com/archives/C0123ABCD/p1796253686367809?thread_ts=abc']) {
    assert.equal(parseThreadRef(bad), null, String(bad));
  }
});

test('permalinkThreadTs reads the thread of a search match', () => {
  assert.equal(permalinkThreadTs('https://a.slack.com/archives/C1/p1?thread_ts=1.5&cid=C1'), '1.5');
  assert.equal(permalinkThreadTs('https://a.slack.com/archives/C1/p1'), null);
});

test('thread config reuses the channel wait rules and defaults includeParent to false', () => {
  const ok = parseThreadConfig({ thread: THREAD }, 'UTC');
  assert.ok(ok.ok);
  assert.equal(ok.config.includeParent, false);
  assert.equal(ok.config.ignoreOwn, true);
  assert.equal(ok.config.ignoreBots, true);
  assert.equal(ok.config.minIntervalMs, 120_000);
  assert.equal(parseThreadConfig({ thread: THREAD, includeParent: true }, 'UTC').ok, true);
  assert.equal(parseThreadConfig({}, 'UTC').ok, false);
  assert.equal(parseThreadConfig({ thread: THREAD, minIntervalMinutes: 0.1 }, 'UTC').ok, false);
  assert.equal(parseThreadConfig({ thread: THREAD, window: '09:00' }, 'UTC').ok, false);
});

test('start refuses an unparsable thread before it talks to Slack', async () => {
  const slack = fakeSlack([]);
  const started = await startThread(deps(slack), { thread: 'not a thread' }, '/proj');
  assert.equal(started.ok, false);
  assert.match((started as { error: string }).error, /thread must be a Slack message permalink/);
  assert.equal(slack.calls.length, 0);
});

test('start checks that Slack can read the thread and names the Slack error code', async () => {
  const missing = await startThread(deps(fakeSlack([], undefined, { failWith: 'thread_not_found' })), { thread: THREAD }, '/proj');
  assert.equal(missing.ok, false);
  assert.match((missing as { error: string }).error, /thread_not_found/);
  const noScope = await startThread(deps(fakeSlack([], undefined, { failWith: 'missing_scope' })), { thread: THREAD }, '/proj');
  assert.ok(noScope.ok, 'a token without history scopes falls back to search');
});

test('start without a saved delivery begins now and polls at once', async () => {
  const slack = fakeSlack([], undefined, { root: rootMatch() });
  const started = await startThread(deps(slack), { thread: THREAD }, '/proj');
  assert.ok(started.ok);
  assert.equal(started.state.cursor, nowSeconds);
  assert.equal(started.state.since, nowSeconds);
  assert.equal(started.state.lastPolledAt, 0);
  assert.equal(started.label, `Thread C1 ${ROOT_TS}`);
  assert.ok(slack.calls.includes('replies:1'));
});

test('start resumes from the thread checkpoint and honours the gap since the last wake', async () => {
  const store = memoryStore();
  store.checkpoints.set(KEY, { cursor: nowSeconds - 3600, seen: [ts(10)], updatedAt: NOW - 60_000 });
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 10, seen: [], updatedAt: NOW });
  const slack = withReplies([[reply(20)]]);
  const d = deps(slack, store);
  const started = await startThread(d, { thread: THREAD }, '/proj');
  assert.ok(started.ok);
  assert.equal(started.state.cursor, nowSeconds - 3600);
  assert.equal(started.state.since, 0);
  assert.equal(started.state.lastPolledAt, NOW - 60_000);
  slack.calls.splice(0);
  assert.deepEqual(await check(d, {}, started.state), { id: 'w1', fired: false });
  assert.equal(slack.calls.length, 0);
  d.clock.now = NOW + 61_000;
  assert.equal((await check(d, {}, started.state)).fired, true);
});

test('fires with the new replies, saves the full list and a checkpoint of its own', async () => {
  const slack = withReplies([[reply(300, { text: 'older <@U3> look' }), reply(10)]]);
  const d = deps(slack);
  const outcome = await check(d);
  assert.ok(outcome.fired);
  const [header, file, ...lines] = outcome.summary.split('\n');
  assert.equal(header, `2 new replies in the Slack thread ${ROOT_TS} in #dev in the Acme Slack workspace.`);
  assert.ok(file?.includes('/data/deliveries/d0.json'));
  assert.equal(lines.length, 2);
  assert.match(lines[0] ?? '', /^- #dev \| Ann \| https:\/\/acme\.slack\.com\/archives\/C1\/p300\?thread_ts=.* \| older @Bob look$/);
  assert.ok(!outcome.summary.includes('the root'), 'the root is not delivered unless asked');
  const [delivery] = d.store.deliveries;
  assert.deepEqual(delivery?.payload.thread, { channelId: 'C1', threadTs: ROOT_TS });
  assert.deepEqual(delivery?.payload.messages.map((m: { text: string }) => m.text), ['older @Bob look', 'reply 10']);
  assert.equal(d.store.checkpoints.get(KEY)?.cursor, nowSeconds);
  assert.equal(d.store.checkpoints.get(KEY)?.updatedAt, NOW);
  assert.equal(d.store.checkpoints.get('T1:U1'), undefined, 'the channel checkpoint is untouched');
  assert.equal(slack.calls.some((call) => call.startsWith('search')), false);
});

test('a single reply reads as a reply', async () => {
  const outcome = await check(deps(withReplies([[reply(10)]])));
  assert.ok(outcome.fired);
  assert.match(outcome.summary, /^1 new reply in the Slack thread/);
});

test('includeParent lists the root first, as context, without counting it', async () => {
  const d = deps(withReplies([[reply(10)]]));
  const outcome = await check(d, { includeParent: true });
  assert.ok(outcome.fired);
  const lines = outcome.summary.split('\n');
  assert.match(lines[0] ?? '', /^1 new reply in the Slack thread .* The thread root is listed first\.$/);
  assert.match(lines[2] ?? '', /\| \[thread root\] the root$/);
  assert.match(lines[3] ?? '', /\| reply 10$/);
  assert.deepEqual(d.store.deliveries[0]?.payload.messages.map((m: { parent?: boolean }) => m.parent ?? false), [true, false]);
  assert.equal(d.store.checkpoints.get(KEY)?.seen.length, 1, 'the root is not recorded as a delivered reply');
});

test('includeParent alone never wakes the session', async () => {
  const d = deps(withReplies([[]]));
  const outcome = await check(d, { includeParent: true });
  assert.ok(!outcome.fired);
  assert.equal(d.store.deliveries.length, 0);
});

test('own replies and bots are skipped by default and kept when asked', async () => {
  const pages = [[reply(10, { userId: 'U1' }), reply(20, { userId: null, bot: true, username: 'Deploy' }), reply(30, { userId: 'B1' }), reply(40)]];
  const defaults = await check(deps(withReplies(pages)));
  assert.ok(defaults.fired);
  assert.match(defaults.summary, /^1 new reply in/);
  const everything = await check(deps(withReplies(pages)), { ignoreOwn: false, ignoreBots: false });
  assert.ok(everything.fired);
  assert.match(everything.summary, /^4 new replies/);
});

test('a reply already delivered is not delivered again, one inside the overlap is', async () => {
  const outcome = await check(deps(withReplies([[reply(5), reply(100), reply(300)]])), {}, freshState({ cursor: nowSeconds - 30, seen: [ts(100)] }));
  assert.ok(outcome.fired);
  assert.match(outcome.summary, /^2 new replies/);
  assert.ok(!outcome.summary.includes('reply 100'));
});

test('nothing new keeps waiting, moves the wait cursor and writes nothing', async () => {
  const d = deps(withReplies([[reply(5000)]]));
  const outcome = await check(d);
  assert.ok(!outcome.fired);
  assert.equal((outcome as { state: WaitState }).state.cursor, nowSeconds);
  assert.equal((outcome as { state: WaitState }).state.lastPolledAt, NOW);
  assert.equal(d.store.deliveries.length, 0);
  assert.equal(d.store.checkpoints.size, 0);
});

test('outside the window or inside the gap nothing calls Slack', async () => {
  const slack = withReplies([[reply(10)]]);
  const d = deps(slack);
  assert.deepEqual(await check(d, { window: '12:00-13:00', timezone: 'UTC' }), { id: 'w1', fired: false });
  assert.deepEqual(await check(d, {}, freshState({ lastPolledAt: NOW - 60_000 })), { id: 'w1', fired: false });
  assert.deepEqual(await check(d, { thread: 'garbage' }), { id: 'w1', fired: false });
  assert.equal(slack.calls.length, 0);
  assert.equal((await check(d, { window: '09:00-13:00', timezone: 'UTC' })).fired, true);
});

test('replies page through the cursor and the cap is flagged', async () => {
  const slack = withReplies([[reply(10)], [reply(20)], [reply(30)]]);
  const outcome = await check(deps(slack));
  assert.ok(outcome.fired);
  assert.match(outcome.summary, /^3 new replies/);
  assert.deepEqual(slack.calls.filter((call) => call.startsWith('replies')), ['replies:200:oldest', 'replies:200:oldest:1', 'replies:200:oldest:2']);
  const endless = withReplies(Array.from({ length: 12 }, (_, i) => [reply(10 + i)]));
  const capped = await check(deps(endless));
  assert.equal(endless.calls.filter((call) => call.startsWith('replies')).length, 10);
  assert.ok(capped.fired && /reply limit was reached/.test(capped.summary));
});

test('a long list is truncated to the host limit and the file keeps everything', async () => {
  const d = deps(withReplies([Array.from({ length: 60 }, (_, i) => reply(5 + i, { text: `reply ${i} ${'y'.repeat(400)}` }))]));
  const outcome = await check(d);
  assert.ok(outcome.fired);
  assert.ok(outcome.summary.length <= SUMMARY_MAX);
  assert.match(outcome.summary, /\+\d+ more in the file$/);
  assert.equal(d.store.deliveries[0]?.payload.count, 60);
});

test('without the history scopes it falls back to search for that channel and remembers it', async () => {
  const other = match(15, { permalink: 'https://acme.slack.com/archives/C1/p15?thread_ts=1.000000&cid=C1', text: 'another thread' });
  const plain = match(25, { text: 'not in a thread' });
  const slack = fakeSlack([[reply(10), other, plain, rootMatch({ ts: ROOT_TS }), reply(30)]], undefined, { failWith: 'missing_scope' });
  const d = deps(slack);
  const first = await check(d);
  assert.ok(first.fired);
  assert.match(first.summary, /^2 new replies in the Slack thread/);
  assert.ok(!first.summary.includes('another thread') && !first.summary.includes('not in a thread'));
  assert.deepEqual(d.store.deliveries[0]?.payload.messages.map((m: { text: string }) => m.text), ['reply 30', 'reply 10']);
  assert.deepEqual(slack.calls.filter((call) => call.startsWith('search')), ['search:1:C1']);
  slack.calls.splice(0);
  await check(d);
  assert.deepEqual(slack.calls.filter((call) => call.startsWith('replies')), [], 'later checks skip conversations.replies');
  assert.ok(slack.calls.includes('search:1:C1'));
});

test('Slack failures other than a missing scope surface as errors and advance nothing', async () => {
  const slack = withReplies([], { failWith: 'ratelimited' });
  const d = deps(slack);
  await assert.rejects(check(d), /ratelimited/);
  assert.equal(d.store.checkpoints.size, 0);
  assert.equal(slack.calls.some((call) => call.startsWith('search')), false);
});

test('a failing root lookup does not stop the replies from being delivered', async () => {
  const slack = withReplies([[reply(10)]]);
  const logs: string[] = [];
  const d = { ...deps(slack), log: (line: string) => logs.push(line) };
  const original = slack.repliesPage;
  slack.repliesPage = async (ref, options, signal) => {
    if (options.limit === 1) throw new Error('boom');
    return original(ref, options, signal);
  };
  const outcome = await check(d, { includeParent: true });
  assert.ok(outcome.fired);
  assert.ok(!outcome.summary.includes('[thread root]'));
  assert.match(logs.join('\n'), /cannot read the thread root: boom/);
});
