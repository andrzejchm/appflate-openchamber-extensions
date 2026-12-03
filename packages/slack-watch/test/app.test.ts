import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/service/app.ts';
import { createStore, DELIVERIES_KEPT } from '../src/service/store.ts';
import type { Workspace } from '../src/service/types.ts';
import { AURORA, needsToken } from '../src/service/workspace.ts';
import { deps, fakeSlack, match, memoryStore, nowSeconds, reply, rootMatch, ROOT_TS, THREAD, type FakeSlack } from './helpers.ts';

const start = (over: Record<string, unknown> = {}): string => JSON.stringify({ v: 1, requestId: 'r1', wait: { id: 'w1', type: 'new-messages', args: {}, session: { id: 'ses_1', directory: '/x' }, ...over } });
const checkBody = (waits: unknown[]): string => JSON.stringify({ v: 1, requestId: 'r2', waits });

const auroraSlack = (pages: ReturnType<typeof match>[][]): FakeSlack => {
  const slack = fakeSlack(pages);
  slack.authTest = async () => ({ userId: 'U1', teamId: 'T9', team: 'Aurora', url: 'https://aurora.slack.com' });
  return slack;
};

// Aurora is unset when `aurora` is null, the way the service sees a missing settings value.
const bothWorkspaces = (stikky: FakeSlack, aurora: FakeSlack | null, store = memoryStore()) => ({
  ...deps(stikky, store),
  slack: async (workspace: Workspace) => {
    if (workspace.id !== AURORA.id) return stikky;
    if (aurora === null) throw new Error(needsToken(AURORA));
    return aurora;
  },
});

test('health answers 200', async () => {
  assert.deepEqual(await createApp(deps(fakeSlack([]))).handle('GET', '/health', ''), [200, { ok: true }]);
});

test('malformed requests answer 400', async () => {
  const app = createApp(deps(fakeSlack([])));
  assert.equal((await app.handle('POST', '/waits/start', 'not json'))[0], 400);
  assert.equal((await app.handle('POST', '/waits/start', JSON.stringify({ v: 2 })))[0], 400);
  assert.equal((await app.handle('POST', '/waits/check', JSON.stringify({ v: 1, requestId: 'r', waits: 'no' })))[0], 400);
  assert.equal((await app.handle('POST', '/waits/check', ''))[0], 400);
  assert.equal((await app.handle('POST', '/nope', ''))[0], 404);
});

test('start takes a good wait with a label and refuses a bad argument and an unknown type', async () => {
  const app = createApp(deps(fakeSlack([])));
  const [status, body] = await app.handle('POST', '/waits/start', start());
  assert.equal(status, 200);
  assert.equal((body as { ok: boolean }).ok, true);
  assert.equal((body as { label: string }).label, 'Acme');
  const [, bad] = await app.handle('POST', '/waits/start', start({ args: { from: '09:00' } }));
  assert.equal((bad as { ok: boolean }).ok, false);
  const [, unknown] = await app.handle('POST', '/waits/start', start({ type: 'other' }));
  assert.equal((unknown as { ok: boolean }).ok, false);
});

test('check answers per wait: gated, fired, and a failed Slack call is a 502 or 429', async () => {
  const slack = fakeSlack([[match(10)]]);
  const app = createApp(deps(slack));
  const state = { v: 1, lastPolledAt: 0, cursor: nowSeconds - 60, since: 0, seen: [] };
  const [status, body] = await app.handle('POST', '/waits/check', checkBody([
    { id: 'gated', type: 'new-messages', args: { from: '12:00', to: '13:00', timezone: 'UTC' }, state },
    { id: 'fires', type: 'new-messages', args: {}, state },
  ]));
  assert.equal(status, 200);
  const results = (body as { results: Array<{ id: string; fired: boolean; summary?: string }> }).results;
  assert.deepEqual(results.map((r) => [r.id, r.fired]), [['gated', false], ['fires', true]]);
  assert.ok((results[1]?.summary?.length ?? 0) <= 2000);

  const failing = fakeSlack([]);
  failing.searchPage = async () => { throw new Error('Slack search.messages failed: invalid_auth'); };
  const [failStatus, failBody] = await createApp(deps(failing)).handle('POST', '/waits/check', checkBody([{ id: 'w', type: 'new-messages', args: {}, state }]));
  assert.equal(failStatus, 502);
  assert.match((failBody as { message: string }).message, /invalid_auth/);
});

const threadStart = (args: Record<string, unknown>): string => JSON.stringify({ v: 1, requestId: 'r1', wait: { id: 'w2', type: 'thread', args, session: { id: 'ses_1', directory: '/x' } } });

test('start takes a thread wait and refuses a bad thread or window', async () => {
  const app = createApp(deps(fakeSlack([], undefined, { root: rootMatch() })));
  const [status, body] = await app.handle('POST', '/waits/start', threadStart({ thread: THREAD }));
  assert.equal(status, 200);
  assert.equal((body as { ok: boolean }).ok, true);
  assert.equal((body as { label: string }).label, `Thread C1 ${ROOT_TS}`);
  const [, bad] = await app.handle('POST', '/waits/start', threadStart({ thread: 'nonsense' }));
  assert.equal((bad as { ok: boolean }).ok, false);
  assert.match((bad as { error: string }).error, /thread must be a Slack message permalink/);
  const [, missing] = await app.handle('POST', '/waits/start', threadStart({}));
  assert.equal((missing as { ok: boolean }).ok, false);
  const [, window] = await app.handle('POST', '/waits/start', threadStart({ thread: THREAD, to: '10:00' }));
  assert.equal((window as { ok: boolean }).ok, false);
});

test('an Aurora wait checks only the Aurora token, names Aurora and keeps its checkpoint under its own team', async () => {
  const stikky = fakeSlack([[match(10)]]);
  const aurora = auroraSlack([[match(20)]]);
  const store = memoryStore();
  const state = { v: 1, lastPolledAt: 0, cursor: nowSeconds - 60, since: 0, seen: [] };
  const [, body] = await createApp(bothWorkspaces(stikky, aurora, store)).handle('POST', '/waits/check', checkBody([{ id: 'a', type: 'aurora-new-messages', args: {}, state }]));
  const [result] = (body as { results: Array<{ fired: boolean; summary?: string }> }).results;
  assert.equal(result?.fired, true);
  assert.match(result?.summary?.split('\n')[0] ?? '', /^1 new Slack message in 1 conversation \(.*\) in the Aurora Slack workspace\.$/);
  assert.deepEqual(stikky.calls, []);
  assert.deepEqual([...store.checkpoints.keys()], ['T9:U1']);
});

test('an Aurora thread wait refuses to start without the Aurora token, with the place to paste it', async () => {
  const app = createApp(bothWorkspaces(fakeSlack([]), null));
  const [, body] = await app.handle('POST', '/waits/start', JSON.stringify({ v: 1, requestId: 'r1', wait: { id: 'w3', type: 'aurora-thread', args: { thread: THREAD }, session: { id: 'ses_1', directory: '/x' } } }));
  assert.equal((body as { ok: boolean }).ok, false);
  assert.match((body as { error: string }).error, /Paste the Aurora Slack user token \(xoxp-…\) in the Aurora Slack user token setting\./);
});

test('an Aurora channel wait started with the Aurora token is labelled with its team', async () => {
  const app = createApp(bothWorkspaces(fakeSlack([]), auroraSlack([])));
  const [, body] = await app.handle('POST', '/waits/start', JSON.stringify({ v: 1, requestId: 'r1', wait: { id: 'w4', type: 'aurora-new-messages', args: {}, session: { id: 'ses_1', directory: '/x' } } }));
  assert.equal((body as { ok: boolean }).ok, true);
  assert.equal((body as { label: string }).label, 'Aurora');
});

test('check answers thread waits: gated, fired, and a failed Slack call is a 502', async () => {
  const slack = fakeSlack([], undefined, { root: rootMatch(), pages: [[reply(10)]] });
  const app = createApp(deps(slack));
  const state = { v: 1, lastPolledAt: 0, cursor: nowSeconds - 60, since: 0, seen: [] };
  const thread = (id: string, args: Record<string, unknown>) => ({ id, type: 'thread', args: { thread: THREAD, ...args }, state });
  const [status, body] = await app.handle('POST', '/waits/check', checkBody([
    thread('gated', { from: '12:00', to: '13:00', timezone: 'UTC' }),
    thread('fires', {}),
  ]));
  assert.equal(status, 200);
  const results = (body as { results: Array<{ id: string; fired: boolean; summary?: string }> }).results;
  assert.deepEqual(results.map((r) => [r.id, r.fired]), [['gated', false], ['fires', true]]);
  assert.match(results[1]?.summary ?? '', /^1 new reply in the Slack thread/);
  assert.ok((results[1]?.summary?.length ?? 0) <= 2000);

  const failing = fakeSlack([], undefined, { failWith: 'invalid_auth' });
  const [failStatus, failBody] = await createApp(deps(failing)).handle('POST', '/waits/check', checkBody([thread('w', {})]));
  assert.equal(failStatus, 502);
  assert.match((failBody as { message: string }).message, /invalid_auth/);
});

test('thread checkpoints older than a month are forgotten when another is saved, channel ones stay', () => {
  const dir = mkdtempSync(join(tmpdir(), 'slack-watch-test-'));
  try {
    const store = createStore(dir);
    const day = 86_400_000;
    store.writeCheckpoint('T1:U1', { cursor: 1, seen: [], updatedAt: 1 });
    store.writeCheckpoint('thread:T1:U1:C1:1.0', { cursor: 1, seen: [], updatedAt: 2 });
    store.writeCheckpoint('thread:T1:U1:C1:2.0', { cursor: 1, seen: [], updatedAt: 10 * day });
    assert.notEqual(store.readCheckpoint('thread:T1:U1:C1:1.0'), null, 'still inside a month');
    store.writeCheckpoint('thread:T1:U1:C1:3.0', { cursor: 1, seen: [], updatedAt: 40 * day });
    assert.equal(store.readCheckpoint('thread:T1:U1:C1:1.0'), null);
    assert.notEqual(store.readCheckpoint('thread:T1:U1:C1:2.0'), null);
    assert.notEqual(store.readCheckpoint('thread:T1:U1:C1:3.0'), null);
    assert.notEqual(store.readCheckpoint('T1:U1'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the store keeps checkpoints per workspace and only the last deliveries', () => {
  const dir = mkdtempSync(join(tmpdir(), 'slack-watch-test-'));
  try {
    const store = createStore(dir);
    assert.equal(store.readCheckpoint('T1:U1'), null);
    store.writeCheckpoint('T1:U1', { cursor: 5, seen: ['4.0'], updatedAt: 1 });
    store.writeCheckpoint('T2:U9', { cursor: 9, seen: [], updatedAt: 2 });
    assert.equal(store.readCheckpoint('T1:U1')?.cursor, 5);
    assert.equal(store.readCheckpoint('T2:U9')?.cursor, 9);
    assert.equal(statSync(join(dir, 'checkpoints.json')).mode & 0o077, 0, 'private to the user');
    let last = '';
    for (let i = 0; i < DELIVERIES_KEPT + 5; i += 1) last = store.writeDelivery({ n: i }, Date.parse('2026-12-02T10:00:00Z') + i * 1000, 'wait_abc');
    const files = readdirSync(join(dir, 'deliveries'));
    assert.equal(files.length, DELIVERIES_KEPT);
    assert.deepEqual(JSON.parse(readFileSync(last, 'utf8')), { n: DELIVERIES_KEPT + 4 });
    assert.ok(!files.some((name) => name.includes('10-00-00-000Z')), 'the oldest are gone');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
