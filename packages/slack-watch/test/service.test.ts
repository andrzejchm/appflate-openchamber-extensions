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
