import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkWait, readState, startWait } from '../src/service/watch.ts';
import { SlackError } from '../src/service/slack.ts';
import { SUMMARY_MAX } from '../src/service/summary.ts';
import type { WaitState } from '../src/service/types.ts';
import { deps, fakeSlack, match, memoryStore, NOW, nowSeconds, TOKEN_REF, ts } from './helpers.ts';

const freshState = (over: Partial<WaitState> = {}): WaitState => ({ v: 1, lastPolledAt: 0, cursor: nowSeconds - 120, since: nowSeconds - 3600, seen: [], token: TOKEN_REF, ...over });
const check = (d: ReturnType<typeof deps>, args = {}, state: unknown = freshState()) => checkWait(d, { id: 'w1', args, state });

test('start without a checkpoint begins now and refuses nothing older', async () => {
  const d = deps(fakeSlack([]));
  const started = await startWait(d, {}, '/proj');
  assert.ok(started.ok);
  assert.equal(started.label, 'Acme');
  assert.equal(started.state.cursor, nowSeconds);
  assert.equal(started.state.since, nowSeconds);
});

test('start with a checkpoint resumes from it and keeps the ids already delivered', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 3600, seen: [ts(3500), ts(10)], updatedAt: 1 });
  const started = await startWait(deps(fakeSlack([]), store), {}, '/proj');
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
  const started = await startWait(d, {}, '/proj');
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
  const started = await startWait(d, { minIntervalMinutes: 10 }, '/proj');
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
  const started = await startWait(d, {}, '/proj');
  assert.ok(started.ok);
  slack.calls.splice(0);
  const outcome = await check(d, {}, started.state);
  assert.ok(slack.calls.includes('search:1'));
  assert.ok(outcome.fired);
});

test('re-arming with no checkpoint polls at once', async () => {
  const slack = fakeSlack([[match(10)]]);
  const d = deps(slack);
  const started = await startWait(d, {}, '/proj');
  assert.ok(started.ok);
  assert.equal(started.state.lastPolledAt, 0);
  slack.calls.splice(0);
  await check(d, {}, started.state);
  assert.ok(slack.calls.includes('search:1'));
});

test('a checkpoint dated in the future cannot block a wait for longer than the interval', async () => {
  const store = memoryStore();
  store.checkpoints.set('T1:U1', { cursor: nowSeconds - 30, seen: [], updatedAt: NOW + 3_600_000 });
  const started = await startWait(deps(fakeSlack([]), store), {}, '/proj');
  assert.ok(started.ok);
  assert.equal(started.state.lastPolledAt, NOW);
});

test('start fails with a clear error for a bad argument or a refused token', async () => {
  const bad = await startWait(deps(fakeSlack([])), { timezone: 'Mars/Base' }, '/proj');
  assert.equal(bad.ok, false);
  const slack = fakeSlack([]);
  slack.authTest = async () => { throw Object.assign(new Error('Slack auth.test failed: invalid_auth'), { code: 'invalid_auth', isAuth: true }); };
  const refused = await startWait(deps(slack), {}, '/proj');
  assert.equal(refused.ok, false);
});

test('start keeps the token file, team and user in the state, never the token, and refuses when no file is found', async () => {
  const seen: string[] = [];
  const d = { ...deps(fakeSlack([])), findToken: async (directory: string | null, tokenFile: string) => { seen.push(`${directory}|${tokenFile}`); return { ok: true as const, file: '/proj/secret' }; } };
  const started = await startWait(d, { tokenFile: 'secret' }, '/proj');
  assert.ok(started.ok);
  assert.deepEqual(started.state.token, { file: '/proj/secret', teamId: 'T1', userId: 'U1', team: 'Acme' });
  assert.deepEqual(seen, ['/proj|secret']);

  const refusing = await startWait({ ...deps(fakeSlack([])), findToken: async () => ({ ok: false as const, error: 'No Slack token file found.' }) }, {}, null);
  assert.deepEqual(refusing, { ok: false, error: 'No Slack token file found.' });

  const slack = fakeSlack([]);
  slack.authTest = async () => { throw new SlackError('invalid_auth', 'Slack auth.test failed: invalid_auth'); };
  const refused = await startWait({ ...deps(slack), slack: async () => slack }, {}, '/proj');
  assert.equal(refused.ok, false);
  assert.match(refused.ok ? '' : refused.error, /^Slack refused the token in \/proj\/\.openchamber\/slack-token \(invalid_auth\)/);
});

test('a due check without a token file in its state, or whose file now holds another user, wakes once to say so', async () => {
  const slack = fakeSlack([[match(30)]]);
  const old = await checkWait(deps(slack), { id: 'w1', args: {}, state: freshState({ token: undefined }) });
  assert.equal(old.fired, true);
  assert.match(old.fired ? old.summary : '', /older version/);
  assert.deepEqual(slack.calls, []);

  const moved = await checkWait(deps(slack), { id: 'w1', args: {}, state: freshState({ token: { ...TOKEN_REF, userId: 'U9' } }) });
  assert.equal(moved.fired, true);
  assert.match(moved.fired ? moved.summary : '', /another Slack user or workspace/);
  assert.deepEqual(slack.calls, ['auth']);
});

test('the slack client is built from the token file saved at start', async () => {
  const files: string[] = [];
  const slack = fakeSlack([[match(30)]]);
  const d = { ...deps(slack), slack: async (file: string) => { files.push(file); return slack; } };
  const outcome = await checkWait(d, { id: 'w1', args: {}, state: freshState({ token: { ...TOKEN_REF, file: '/elsewhere/token' } }) });
  assert.equal(outcome.fired, true);
  assert.deepEqual(files, ['/elsewhere/token']);
});

test('outside the window or before the minimum interval nothing calls Slack', async () => {
  const slack = fakeSlack([[match(30)]]);
  const d = deps(slack);
  const outside = await check(d, { window: '12:00-13:00', timezone: 'UTC' });
  assert.deepEqual(outside, { id: 'w1', fired: false });
  const tooSoon = await check(d, {}, freshState({ lastPolledAt: NOW - 60_000 }));
  assert.deepEqual(tooSoon, { id: 'w1', fired: false });
  assert.equal(slack.calls.length, 0);
  const inside = await check(d, { window: '09:00-13:00', timezone: 'UTC', days: '3' }, freshState({ lastPolledAt: NOW - 150_000 }));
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
