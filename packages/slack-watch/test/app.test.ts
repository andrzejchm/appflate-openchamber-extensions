import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/service/app.ts';
import { createStore, DELIVERIES_KEPT } from '../src/service/store.ts';
import { findTokenFile } from '../src/service/token-file.ts';
import { deps, fakeSlack, match, nowSeconds, reply, rootMatch, ROOT_TS, THREAD, TOKEN_REF } from './helpers.ts';

const start = (over: Record<string, unknown> = {}): string => JSON.stringify({ v: 1, requestId: 'r1', wait: { id: 'w1', type: 'new-messages', args: {}, session: { id: 'ses_1', directory: '/x' }, ...over } });
const checkBody = (waits: unknown[]): string => JSON.stringify({ v: 1, requestId: 'r2', waits });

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
  const [, bad] = await app.handle('POST', '/waits/start', start({ args: { window: '09:00' } }));
  assert.equal((bad as { ok: boolean }).ok, false);
  const [, unknown] = await app.handle('POST', '/waits/start', start({ type: 'other' }));
  assert.equal((unknown as { ok: boolean }).ok, false);
});

test('check answers per wait: gated, fired, and a failed Slack call is a 502 or 429', async () => {
  const slack = fakeSlack([[match(10)]]);
  const app = createApp(deps(slack));
  const state = { v: 1, lastPolledAt: 0, cursor: nowSeconds - 60, since: 0, seen: [], token: TOKEN_REF };
  const [status, body] = await app.handle('POST', '/waits/check', checkBody([
    { id: 'gated', type: 'new-messages', args: { window: '12:00-13:00', timezone: 'UTC' }, state },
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

const threadStart = (args: Record<string, unknown>, directory: string | null = '/x'): string => JSON.stringify({ v: 1, requestId: 'r1', wait: { id: 'w2', type: 'thread', args, session: { id: 'ses_1', directory } } });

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
  const [, window] = await app.handle('POST', '/waits/start', threadStart({ thread: THREAD, window: '10:00' }));
  assert.equal((window as { ok: boolean }).ok, false);
});

test('start finds the token file from the host-given session folder and refuses a session without one', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'slack-watch-app-')));
  try {
    const home = join(base, 'home');
    const project = join(home, 'proj');
    mkdirSync(join(project, '.openchamber'), { recursive: true });
    mkdirSync(join(project, 'src'));
    mkdirSync(join(home, 'elsewhere'));
    writeFileSync(join(project, '.openchamber', 'slack-token'), 'xoxp-test-app\n', { mode: 0o600 });
    const files: string[] = [];
    const slack = fakeSlack([]);
    const app = createApp({ ...deps(slack), findToken: (directory, tokenFile) => findTokenFile(directory, tokenFile, home, async () => null), slack: async (file) => { files.push(file); return slack; } });
    const session = (directory: string | null) => ({ id: 'ses_1', directory });

    const [, found] = await app.handle('POST', '/waits/start', start({ args: { window: '08:30-16:30' }, session: session(join(project, 'src')) }));
    assert.equal((found as { ok: boolean }).ok, true);
    assert.deepEqual((found as { state: { token: unknown } }).state.token, { file: join(project, '.openchamber', 'slack-token'), teamId: 'T1', userId: 'U1', team: 'Acme' });
    assert.ok(!JSON.stringify(found).includes('xoxp'), 'the token never leaves the service');

    const [, none] = await app.handle('POST', '/waits/start', threadStart({ thread: THREAD }, null));
    assert.match((none as { error: string }).error, /no project folder/);
    const [, missing] = await app.handle('POST', '/waits/start', start({ session: session(join(home, 'elsewhere')) }));
    assert.match((missing as { error: string }).error, /^No Slack token file found/);
    assert.deepEqual(files, [join(project, '.openchamber', 'slack-token')]);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('check answers thread waits: gated, fired, and a failed Slack call is a 502', async () => {
  const slack = fakeSlack([], undefined, { root: rootMatch(), pages: [[reply(10)]] });
  const app = createApp(deps(slack));
  const state = { v: 1, lastPolledAt: 0, cursor: nowSeconds - 60, since: 0, seen: [], token: TOKEN_REF };
  const thread = (id: string, args: Record<string, unknown>) => ({ id, type: 'thread', args: { thread: THREAD, ...args }, state });
  const [status, body] = await app.handle('POST', '/waits/check', checkBody([
    thread('gated', { window: '12:00-13:00', timezone: 'UTC' }),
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
