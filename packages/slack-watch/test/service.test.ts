import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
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
let settings: Record<string, string> = {};
const hostCalls: string[] = [];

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
  dataDir = mkdtempSync(join(tmpdir(), 'slack-watch-service-'));
  host = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const { method } = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { method: string };
      hostCalls.push(method);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ result: method === 'settings.read' ? { settings } : { saved: true } }));
    });
  });
  await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [ENTRY], {
    env: {
      PATH: process.env.PATH,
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
const startBody = (args: Record<string, unknown>): string => JSON.stringify({ v: 1, requestId: 'r', wait: { id: 'w1', type: 'new-messages', args, session: { id: 'ses_1', directory: null } } });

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

test('without a token a start is refused with the place to paste it and the card is flagged', async () => {
  settings = {};
  const { status, json } = await call('POST', '/waits/start', startBody({}));
  assert.equal(status, 200);
  assert.equal(json.ok, false);
  assert.match(json.error, /Paste the Slack user token/);
  assert.ok(hostCalls.includes('status.set'));
});

test('outside the window or inside the minimum interval a check answers fired:false without calling Slack', async () => {
  settings = { 'slack-token': 'xoxp-not-a-real-token' };
  const state = { v: 1, lastPolledAt: 0, cursor: Date.now() / 1000 - 60, since: 0, seen: [] };
  const today = new Date().getUTCDay() || 7;
  const tomorrow = (today % 7) + 1;
  const gated = await call('POST', '/waits/check', checkBody([wait({ days: String(tomorrow), timezone: 'UTC' }, state), wait({}, { ...state, lastPolledAt: Date.now() })]));
  assert.equal(gated.status, 200);
  assert.deepEqual(gated.json, { results: [{ id: 'w1', fired: false }, { id: 'w1', fired: false }] });
});

test('a thread wait refuses a bad thread at start, naming what a thread looks like', async () => {
  settings = { 'slack-token': 'xoxp-not-a-real-token' };
  for (const args of [{}, { thread: 'nonsense' }, { thread: 'https://acme.slack.com/archives/C0123ABCD' }]) {
    const { status, json } = await call('POST', '/waits/start', threadStart(args));
    assert.equal(status, 200);
    assert.equal(json.ok, false);
    assert.match(json.error, /thread must be a Slack message permalink/);
  }
  const badWindow = await call('POST', '/waits/start', threadStart({ thread: THREAD, from: '09:00' }));
  assert.equal(badWindow.json.ok, false);
});

test('a thread wait outside its window or inside its gap answers fired:false without calling Slack', async () => {
  settings = { 'slack-token': 'xoxp-not-a-real-token' };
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
  settings = { 'slack-token': 'xoxp-not-a-real-token' };
  const state = { v: 1, lastPolledAt: Date.now(), cursor: Date.now() / 1000 - 60, since: 0, seen: [] };
  const mixed = await call('POST', '/waits/check', checkBody([wait({}, state), threadWait({}, state), { id: 'x', type: 'other', args: {}, state }]));
  assert.deepEqual(mixed.json, { results: [{ id: 'w1', fired: false }, { id: 'w2', fired: false }] });
});

test('an Aurora wait without the Aurora token is refused at start and names the Aurora setting', async () => {
  settings = { 'slack-token': 'xoxp-not-a-real-token' };
  const start = await call('POST', '/waits/start', JSON.stringify({ v: 1, requestId: 'r', wait: { id: 'w5', type: 'aurora-new-messages', args: {}, session: { id: 'ses_1', directory: null } } }));
  assert.equal(start.status, 200);
  assert.equal(start.json.ok, false);
  assert.match(start.json.error, /Paste the Aurora Slack user token/);
});

test('an Aurora wait outside its window answers fired:false without calling Slack', async () => {
  settings = { 'slack-token': 'xoxp-not-a-real-token', 'aurora-slack-token': 'xoxp-not-a-real-aurora' };
  const state = { v: 1, lastPolledAt: 0, cursor: Date.now() / 1000 - 60, since: 0, seen: [] };
  const today = new Date().getUTCDay() || 7;
  const tomorrow = (today % 7) + 1;
  const gated = await call('POST', '/waits/check', JSON.stringify({ v: 1, requestId: 'r', waits: [
    { id: 'a1', type: 'aurora-new-messages', args: { days: String(tomorrow), timezone: 'UTC' }, state },
    { id: 'a2', type: 'aurora-thread', args: { thread: THREAD, days: String(tomorrow), timezone: 'UTC' }, state },
  ] }));
  assert.equal(gated.status, 200);
  assert.deepEqual(gated.json, { results: [{ id: 'a1', fired: false }, { id: 'a2', fired: false }] });
});
