import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWait, readState, startWait } from '../src/service/watch.ts';
import { SUMMARY_MAX } from '../src/service/summary.ts';
import type { WaitState } from '../src/service/types.ts';
import { deps, fakeSlack, match, memoryStore, NOW, nowSeconds, ts } from './helpers.ts';

const freshState = (over: Partial<WaitState> = {}): WaitState => ({ v: 1, lastPolledAt: 0, cursor: nowSeconds - 120, since: nowSeconds - 3600, seen: [], ...over });
const check = (d: ReturnType<typeof deps>, args = {}, state: unknown = freshState()) => checkWait(d, { id: 'w1', args, state });

test('start without a checkpoint begins now and refuses nothing older', async () => {
  const d = deps(fakeSlack([]));
  const started = await startWait(d, {});
  assert.ok(started.ok);
  assert.equal(started.label, 'Acme');
  assert.equal(started.state.cursor, nowSeconds);
  assert.equal(started.state.since, nowSeconds);
});

test('start with a checkpoint resumes from it and keeps the ids already delivered', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 3600, seen: [ts(3500), ts(10)], updatedAt: 1 });
  const started = await startWait(deps(fakeSlack([]), store), {});
  assert.ok(started.ok);
  assert.equal(started.state.cursor, nowSeconds - 3600);
  assert.equal(started.state.since, 0);
  assert.deepEqual(started.state.seen, [ts(10), ts(3500)].filter((t) => Number(t) > nowSeconds - 3600 - 600));
});

test('re-arming inside the gap since the last wake does not call Slack', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 30, seen: [], updatedAt: NOW - 60_000 });
  const slack = fakeSlack([[match(10)]]);
  const d = deps(slack, store);
  const started = await startWait(d, {});
  assert.ok(started.ok);
  assert.equal(started.state.lastPolledAt, NOW - 60_000);
  slack.calls.splice(0);
  assert.deepEqual(await check(d, {}, started.state), { id: 'w1', fired: false });
  assert.equal(slack.calls.length, 0);
});

test('the gap follows minIntervalMinutes: still closed just before it ends, open after', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 30, seen: [], updatedAt: NOW - 60_000 });
  const slack = fakeSlack([[match(10)]]);
  const d = deps(slack, store);
  const started = await startWait(d, { minIntervalMinutes: 10 });
  assert.ok(started.ok);
  slack.calls.splice(0);
  d.clock.now = NOW + 9 * 60_000 - 1;
  assert.equal((await check(d, { minIntervalMinutes: 10 }, started.state)).fired, false);
  assert.equal(slack.calls.length, 0);
  d.clock.now = NOW + 9 * 60_000;
  const open = await check(d, { minIntervalMinutes: 10 }, started.state);
  assert.ok(slack.calls.includes('search:1'));
  assert.ok(open.fired);
});

test('re-arming after the gap polls at once', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 30, seen: [], updatedAt: NOW - 3 * 60_000 });
  const slack = fakeSlack([[match(10)]]);
  const d = deps(slack, store);
  const started = await startWait(d, {});
  assert.ok(started.ok);
  slack.calls.splice(0);
  const outcome = await check(d, {}, started.state);
  assert.ok(slack.calls.includes('search:1'));
  assert.ok(outcome.fired);
});

test('re-arming with no checkpoint polls at once', async () => {
  const slack = fakeSlack([[match(10)]]);
  const d = deps(slack);
  const started = await startWait(d, {});
  assert.ok(started.ok);
  assert.equal(started.state.lastPolledAt, 0);
  slack.calls.splice(0);
  await check(d, {}, started.state);
  assert.ok(slack.calls.includes('search:1'));
});

test('a checkpoint dated in the future cannot block a wait for longer than the interval', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 30, seen: [], updatedAt: NOW + 3_600_000 });
  const started = await startWait(deps(fakeSlack([]), store), {});
  assert.ok(started.ok);
  assert.equal(started.state.lastPolledAt, NOW);
});

test('start fails with a clear error for a bad argument or a refused token', async () => {
  const bad = await startWait(deps(fakeSlack([])), { timezone: 'Mars/Base' });
  assert.equal(bad.ok, false);
  const slack = fakeSlack([]);
  slack.authTest = async () => { throw Object.assign(new Error('Slack auth.test failed: invalid_auth'), { code: 'invalid_auth', isAuth: true }); };
  const refused = await startWait(deps(slack), {});
  assert.equal(refused.ok, false);
});

test('outside the window or before the minimum interval nothing calls Slack', async () => {
  const slack = fakeSlack([[match(30)]]);
  const d = deps(slack);
  const outside = await check(d, { from: '12:00', to: '13:00', timezone: 'UTC' });
  assert.deepEqual(outside, { id: 'w1', fired: false });
  const tooSoon = await check(d, {}, freshState({ lastPolledAt: NOW - 60_000 }));
  assert.deepEqual(tooSoon, { id: 'w1', fired: false });
  assert.equal(slack.calls.length, 0);
  const inside = await check(d, { from: '09:00', to: '13:00', timezone: 'UTC', days: '3' }, freshState({ lastPolledAt: NOW - 150_000 }));
  assert.equal(inside.fired, true);
});

test('fires with every new message, writes the full list and moves the persisted checkpoint', async () => {
  const slack = fakeSlack([[match(10, { text: 'newest <@U3> look' }), match(40, { channelId: 'D1', channelName: 'U2', text: 'private note' }), match(70, { channelId: 'G1' })]]);
  const d = deps(slack);
  const outcome = await check(d);
  assert.ok(outcome.fired);
  assert.match(outcome.summary, /^3 new Slack messages in 3 conversations/);
  assert.ok(outcome.summary.includes('/data/deliveries/d0.json'));
  assert.ok(outcome.summary.includes('DM @Ann'));
  assert.ok(outcome.summary.includes('group DM ann, bob'));
  const [delivery] = d.store.deliveries;
  assert.deepEqual(delivery?.payload.messages.map((m: { text: string; conversation: string; dm: boolean; author: string }) => [m.conversation, m.dm, m.author, m.text]), [
    ['group DM ann, bob', true, 'Ann', 'hello 70'],
    ['DM @Ann', true, 'Ann', 'private note'],
    ['#dev', false, 'Ann', 'newest @Bob look'],
  ]);
  const saved = d.store.checkpoints.get('T1:U1');
  assert.equal(saved?.cursor, nowSeconds);
  assert.equal(saved?.seen.length, 3);
});

test('nothing new keeps waiting and moves the wait cursor forward', async () => {
  const d = deps(fakeSlack([[match(5000)]]));
  const outcome = await check(d);
  assert.ok(!outcome.fired);
  assert.equal((outcome as { state: WaitState }).state.cursor, nowSeconds);
  assert.equal((outcome as { state: WaitState }).state.lastPolledAt, NOW);
  assert.equal(d.store.deliveries.length, 0);
  assert.equal(d.store.checkpoints.size, 0);
});

test('messages that are not in a conversation of the user are dropped', async () => {
  const outcome = await check(deps(fakeSlack([[match(10, { channelId: 'CX' })]])));
  assert.ok(!outcome.fired);
});

test('own messages and bots are skipped by default and kept when asked', async () => {
  const pages = [[match(10, { userId: 'U1' }), match(20, { userId: null, bot: true, username: 'Deploy' }), match(30, { userId: 'B1' }), match(40)]];
  const defaults = await check(deps(fakeSlack(pages)));
  assert.ok(defaults.fired);
  assert.match(defaults.summary, /^1 new Slack message in 1 conversation/);
  const everything = await check(deps(fakeSlack(pages)), { ignoreOwn: false, ignoreBots: false });
  assert.ok(everything.fired);
  assert.match(everything.summary, /^4 new Slack messages/);
});

test('the channels filter takes names, ids and the person in a DM', async () => {
  const pages = [[match(10), match(20, { channelId: 'D1' }), match(30, { channelId: 'G1' })]];
  for (const [channels, count] of [['dev', 1], ['#DEV, d1', 2], ['ann', 1], ['nothing', 0]] as const) {
    const outcome = await check(deps(fakeSlack(pages)), { channels });
    assert.equal(outcome.fired, count > 0, channels);
    if (outcome.fired) assert.match(outcome.summary, new RegExp(`^${count} new Slack message`), channels);
  }
});

test('a message already seen is not delivered again, one that is indexed late inside the overlap is', async () => {
  const seenTs = ts(100);
  const state = freshState({ cursor: nowSeconds - 30, seen: [seenTs] });
  const outcome = await check(deps(fakeSlack([[match(5), match(100), match(300)]])), {}, state);
  assert.ok(outcome.fired);
  assert.match(outcome.summary, /^2 new Slack messages/, 'ts 100s ago is seen; 300s ago is inside the 10 minute overlap and was never delivered');
  assert.ok(!outcome.summary.includes('hello 100'));
});

test('a message older than the start of a wait without a checkpoint is never delivered', async () => {
  const state = freshState({ cursor: nowSeconds - 20, since: nowSeconds - 15 });
  const outcome = await check(deps(fakeSlack([[match(5), match(200)]])), {}, state);
  assert.ok(outcome.fired);
  assert.match(outcome.summary, /^1 new Slack message in/);
});

test('search stops paging once a page reaches the overlap floor, and flags the cap', async () => {
  const newOnly = fakeSlack([[match(10)], [match(20)], [match(3000)]]);
  await check(deps(newOnly));
  assert.deepEqual(newOnly.calls.filter((c) => c.startsWith('search')), ['search:1', 'search:2', 'search:3']);
  const stops = fakeSlack([[match(10), match(5000)], [match(20)]]);
  await check(deps(stops));
  assert.deepEqual(stops.calls.filter((c) => c.startsWith('search')), ['search:1']);
  const endless = fakeSlack(Array.from({ length: 12 }, (_, i) => [match(10 + i)]));
  const outcome = await check(deps(endless));
  assert.equal(endless.calls.filter((c) => c.startsWith('search')).length, 10);
  assert.ok(outcome.fired && /search limit was reached/.test(outcome.summary));
});

test('a long list is truncated to the host limit and the file keeps everything', async () => {
  const pages = [Array.from({ length: 80 }, (_, i) => match(5 + i, { text: `message ${i} ${'y'.repeat(400)}` }))];
  const d = deps(fakeSlack(pages));
  const outcome = await check(d);
  assert.ok(outcome.fired);
  assert.ok(outcome.summary.length <= SUMMARY_MAX);
  assert.match(outcome.summary, /\+\d+ more in the file$/);
  assert.equal(d.store.deliveries[0]?.payload.count, 80);
  assert.equal(d.store.deliveries[0]?.payload.messages[0].text.length > 400, true);
});

test('Slack failures surface as errors so the host backs off, and nothing is advanced', async () => {
  const slack = fakeSlack([]);
  slack.searchPage = async () => { throw new Error('Slack search.messages failed: ratelimited'); };
  const d = deps(slack);
  await assert.rejects(check(d), /ratelimited/);
  assert.equal(d.store.checkpoints.size, 0);
});

test('readState rejects anything that is not this version of the state', () => {
  assert.equal(readState(null), null);
  assert.equal(readState({ v: 2 }), null);
  assert.equal(readState({ v: 1, lastPolledAt: 1, cursor: 2, seen: [] }), null);
  assert.deepEqual(readState({ v: 1, lastPolledAt: 1, cursor: 2, since: 0, seen: ['1.0', 5] }), { v: 1, lastPolledAt: 1, cursor: 2, since: 0, seen: ['1.0'] });
});
