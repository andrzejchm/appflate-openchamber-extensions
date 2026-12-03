import { createServer } from 'node:http';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from './app.ts';
import { systemTimezone } from './config.ts';
import { createSlack, type FetchLike } from './slack.ts';
import { createStore } from './store.ts';
import { findTokenFile, readTokenFile } from './token-file.ts';

const PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
const DATA_DIR = process.env.OPENCHAMBER_SERVICE_DATA_DIR ?? join(tmpdir(), 'openchamber-slack-watch');
const BODY_MAX = 512 * 1024;

const log = (line: string): void => console.error(line);
const store = createStore(DATA_DIR, log);

// One client per token file, rebuilt when the file changes. The token lives only here, in memory.
const clients = new Map<string, { mtimeMs: number; token: string; slack: ReturnType<typeof createSlack> }>();

const slackFor = async (file: string): Promise<ReturnType<typeof createSlack>> => {
  const cached = clients.get(file);
  const { token, mtimeMs } = await readTokenFile(file, cached);
  if (cached !== undefined && cached.token === token) {
    cached.mtimeMs = mtimeMs;
    return cached.slack;
  }
  const slack = createSlack({ token, fetch: fetch as unknown as FetchLike });
  clients.set(file, { mtimeMs, token, slack });
  return slack;
};

const app = createApp({
  findToken: (directory, tokenFile) => findTokenFile(directory, tokenFile, homedir()),
  slack: slackFor,
  store,
  now: Date.now,
  timezone: systemTimezone(),
  log,
});

const readBody = (req: import('node:http').IncomingMessage): Promise<string> => new Promise((resolve, reject) => {
  const chunks: Buffer[] = [];
  let size = 0;
  req.on('data', (chunk: Buffer) => {
    size += chunk.length;
    if (size > BODY_MAX) reject(new Error('Body too large'));
    else chunks.push(chunk);
  });
  req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  req.on('error', reject);
});

const send = (res: import('node:http').ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    send(res, 401, { message: 'Unauthorized' });
    return;
  }
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
  readBody(req)
    .then((body) => app.handle(req.method ?? 'GET', path, body))
    .then(([status, body]) => send(res, status, body))
    .catch((e: unknown) => send(res, 500, { message: e instanceof Error ? e.message : String(e) }));
}).listen(PORT, '127.0.0.1');
