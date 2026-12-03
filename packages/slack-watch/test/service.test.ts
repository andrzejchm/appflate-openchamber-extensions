import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const ENTRY = fileURLToPath(new URL('../service/main.js', import.meta.url));
const BEARER = 'test-service-token';

let host: Server;
let child: ChildProcess;
let base = '';
let dataDir = '';
let home = '';

const freePort = (): Promise<number> => new Promise((resolve) => {
  const probe = createNetServer().listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

const call = async (method: string, path: string, body?: string, auth = `Bearer ${BEARER}`): Promise<{ status: number; json: any }> => {
  const response = await fetch(`${base}${path}`, { method, headers: { authorization: auth }, body });
  return { status: response.status, json: await response.json() };
};

before(async () => {
  dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'slack-watch-service-')));
  home = join(dataDir, 'home');
  mkdirSync(join(home, '.openchamber'), { recursive: true });
  writeFileSync(join(home, '.openchamber', 'slack-token'), 'xoxp-test-home', { mode: 0o600 });
  host = createServer((_req, res) => {
    res.writeHead(500);
    res.end();
  });
  await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [ENTRY], {
    env: {
      PATH: process.env.PATH,
      HOME: home,
      OPENCHAMBER_SERVICE_PORT: String(port),
      OPENCHAMBER_SERVICE_TOKEN: BEARER,
      OPENCHAMBER_SERVICE_DATA_DIR: dataDir,
      OPENCHAMBER_HOST_CALLBACK_URL: `http://127.0.0.1:${(host.address() as { port: number }).port}`,
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i += 1) {
    if (await fetch(`${base}/health`, { headers: { authorization: `Bearer ${BEARER}` } }).then((r) => r.ok, () => false)) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error('service did not become ready');
});

after(() => {
  child?.kill();
  host?.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const wait = (args: Record<string, unknown>, state: unknown) => ({ id: 'w1', type: 'new-messages', args, state });
const checkBody = (waits: unknown[]): string => JSON.stringify({ v: 1, requestId: 'r', waits });
const startBody = (args: Record<string, unknown>, directory: string | null = null): string => JSON.stringify({ v: 1, requestId: 'r', wait: { id: 'w1', type: 'new-messages', args, session: { id: 'ses_1', directory } } });

const THREAD = 'https://acme.slack.com/archives/C0123ABCD/p1796253686367809?thread_ts=1796224745.009029';
const threadWait = (args: Record<string, unknown>, state: unknown) => ({ id: 'w2', type: 'thread', args: { thread: THREAD, ...args }, state });
const threadStart = (args: Record<string, unknown>): string => JSON.stringify({ v: 1, requestId: 'r', wait: { id: 'w2', type: 'thread', args, session: { id: 'ses_1', directory: null } } });

test('every request needs the service bearer, health answers 200', async () => {
  assert.equal((await call('GET', '/health', undefined, 'Bearer wrong')).status, 401);
  assert.equal((await call('GET', '/health')).status, 200);
});

test('malformed bodies answer 400 and unknown routes 404', async () => {
  assert.equal((await call('POST', '/waits/start', '{"v":1')).status, 400);
  assert.equal((await call('POST', '/waits/start', JSON.stringify({ v: 1, requestId: 'r' }))).status, 400);
  assert.equal((await call('POST', '/waits/check', JSON.stringify({ v: 1, requestId: 'r', waits: [{ id: 1 }] }))).status, 400);
  assert.equal((await call('POST', '/waits/other', '{}')).status, 404);
});

test('a start without a session folder, or without a token file in the session\'s own folders, is refused', async () => {
  const none = await call('POST', '/waits/start', startBody({}));
  assert.equal(none.status, 200);
  assert.equal(none.json.ok, false);
  assert.match(none.json.error, /no project folder/);

  const project = join(home, 'dev', 'proj');
  mkdirSync(project, { recursive: true });
  const missing = await call('POST', '/waits/start', startBody({}, project));
  assert.equal(missing.json.ok, false);
  assert.match(missing.json.error, /^No Slack token file found/);
  assert.ok(missing.json.error.includes(join(project, '.openchamber/slack-token')));
  assert.ok(!missing.json.error.includes(`${home}/.openchamber`), 'the file in home is never read');

  const atHome = await call('POST', '/waits/start', startBody({}, home));
  assert.match(atHome.json.error, /home folder/);
});

test('outside the window or inside the minimum interval a check answers fired:false without calling Slack', async () => {
  const state = { v: 1, lastPolledAt: 0, cursor: Date.now() / 1000 - 60, since: 0, seen: [] };
  const today = new Date().getUTCDay() || 7;
  const tomorrow = (today % 7) + 1;
  const gated = await call('POST', '/waits/check', checkBody([wait({ days: String(tomorrow), timezone: 'UTC' }, state), wait({}, { ...state, lastPolledAt: Date.now() })]));
  assert.equal(gated.status, 200);
  assert.deepEqual(gated.json, { results: [{ id: 'w1', fired: false }, { id: 'w1', fired: false }] });
});

test('a thread wait refuses a bad thread at start, naming what a thread looks like', async () => {
  for (const args of [{}, { thread: 'nonsense' }, { thread: 'https://acme.slack.com/archives/C0123ABCD' }]) {
    const { status, json } = await call('POST', '/waits/start', threadStart(args));
    assert.equal(status, 200);
    assert.equal(json.ok, false);
    assert.match(json.error, /thread must be a Slack message permalink/);
  }
  const badWindow = await call('POST', '/waits/start', threadStart({ thread: THREAD, window: '09:00' }));
  assert.equal(badWindow.json.ok, false);
});

test('a thread wait outside its window or inside its gap answers fired:false without calling Slack', async () => {
  const state = { v: 1, lastPolledAt: 0, cursor: Date.now() / 1000 - 60, since: 0, seen: [] };
  const today = new Date().getUTCDay() || 7;
  const tomorrow = (today % 7) + 1;
  const gated = await call('POST', '/waits/check', checkBody([
    threadWait({ days: String(tomorrow), timezone: 'UTC' }, state),
    threadWait({}, { ...state, lastPolledAt: Date.now() }),
    threadWait({ thread: 'garbage' }, state),
  ]));
  assert.equal(gated.status, 200);
  assert.deepEqual(gated.json, { results: [{ id: 'w2', fired: false }, { id: 'w2', fired: false }, { id: 'w2', fired: false }] });
});

test('waits of both types in one check are answered in order', async () => {
  const state = { v: 1, lastPolledAt: Date.now(), cursor: Date.now() / 1000 - 60, since: 0, seen: [] };
  const mixed = await call('POST', '/waits/check', checkBody([wait({}, state), threadWait({}, state), { id: 'x', type: 'other', args: {}, state }]));
  assert.deepEqual(mixed.json, { results: [{ id: 'w1', fired: false }, { id: 'w2', fired: false }] });
});
