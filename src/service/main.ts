import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, watch, type FSWatcher } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { createServiceHost } from '@openchamber/sdk';
import type { BoardResponse, CommentRequest, CommentResponse, DelegateRequest, DelegateResponse, Store } from '../shared.ts';
import { parseExport, type Parsed } from './beads.ts';

const PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT);
const TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN ?? '';
const FALLBACK_MS = 60_000;
const DEBOUNCE_MS = 300;
const WHERE_TTL_MS = 5 * 60_000;
const COMMENT_MAX = 16_000;
// A second click within this window, before the agent has claimed the bead, gets the session already started.
const DELEGATE_WINDOW_MS = 10 * 60_000;
const delegated = new Map<string, { sessionId: string; at: number }>();
const BD_CANDIDATES = [process.env.BD_BIN, 'bd', '/opt/homebrew/bin/bd', '/usr/local/bin/bd'].filter((v): v is string => !!v);

const host = createServiceHost({ env: process.env });

type Where = { store: string; prefix: string; database: string } | null;
type Cache = { version: string; parsed: Parsed };
type Watched = { store: string; database: string; version: string; watcher: FSWatcher | null; timer: NodeJS.Timeout | null };

const whereCache = new Map<string, { at: number; where: Where }>();
const boards = new Map<string, Cache>();
const loading = new Map<string, Promise<Cache>>();
const watched = new Map<string, Watched>();
let bdBin: string | null = null;

const BD_PARALLEL = 3;
let active = 0;
const queue: (() => void)[] = [];

const run = async (bin: string, args: string[], cwd: string): Promise<string> => {
  if (active >= BD_PARALLEL) await new Promise<void>((resolve) => queue.push(resolve));
  active += 1;
  try {
    return await new Promise((resolve, reject) => {
      execFile(bin, args, { cwd, maxBuffer: 256 * 1024 * 1024, timeout: 60_000 }, (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr).trim() || error.message));
        else resolve(String(stdout));
      });
    });
  } finally {
    active -= 1;
    queue.shift()?.();
  }
};

const bd = async (args: string[], cwd: string): Promise<string> => {
  if (bdBin !== null) return run(bdBin, args, cwd);
  let last: unknown = null;
  for (const bin of BD_CANDIDATES) {
    try {
      const out = await run(bin, args, cwd);
      bdBin = bin;
      return out;
    } catch (e) {
      last = e;
      if (!(e instanceof Error) || !/ENOENT/.test(e.message)) {
        bdBin = bin;
        throw e;
      }
    }
  }
  throw last instanceof Error ? last : new Error('bd not found');
};

const where = async (directory: string): Promise<Where> => {
  const cached = whereCache.get(directory);
  if (cached !== undefined && Date.now() - cached.at < WHERE_TTL_MS) return cached.where;
  let result: Where = null;
  const local = join(directory, '.beads');
  if (existsSync(join(local, 'embeddeddolt'))) {
    // The common case needs no bd process: the store sits in the folder itself.
    result = { store: local, prefix: '', database: join(local, 'embeddeddolt') };
  } else if (existsSync(local)) {
    try {
      const raw = JSON.parse(await bd(['where', '--json'], directory)) as { path?: string; database_path?: string; prefix?: string };
      if (raw.path) result = { store: raw.path, prefix: raw.prefix ?? '', database: raw.database_path ?? join(raw.path, 'embeddeddolt') };
    } catch {
      result = null;
    }
  }
  whereCache.set(directory, { at: Date.now(), where: result });
  return result;
};

// Reads touch the Dolt manifest's mtime but never its content, so the content is the change signal.
const versionOf = (database: string): string => {
  const hash = createHash('sha1');
  let found = false;
  try {
    for (const name of readdirSync(database).sort()) {
      const manifest = join(database, name, '.dolt', 'noms', 'manifest');
      if (!existsSync(manifest)) continue;
      hash.update(name).update(readFileSync(manifest));
      found = true;
    }
  } catch {
    found = false;
  }
  return found ? hash.digest('hex').slice(0, 16) : `t${Math.floor(Date.now() / FALLBACK_MS)}`;
};

const check = (entry: Watched): void => {
  const version = versionOf(entry.database);
  if (version === entry.version) return;
  entry.version = version;
  host.emit('changed', { store: entry.store, version }).catch((e: unknown) => console.error('emit failed', e));
};

const ensureWatch = (store: string, database: string): Watched => {
  const existing = watched.get(store);
  if (existing !== undefined) return existing;
  const entry: Watched = { store, database, version: versionOf(database), watcher: null, timer: null };
  try {
    entry.watcher = watch(database, { recursive: true }, (_event, file) => {
      if (file !== null && !String(file).endsWith('manifest')) return;
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = null;
        check(entry);
      }, DEBOUNCE_MS);
    });
  } catch (e) {
    console.error('watch failed', database, e);
  }
  watched.set(store, entry);
  return entry;
};

setInterval(() => {
  for (const entry of watched.values()) check(entry);
}, FALLBACK_MS).unref();

const load = (store: string, database: string): Promise<Cache> => {
  const version = versionOf(database);
  const cached = boards.get(store);
  if (cached !== undefined && cached.version === version) return Promise.resolve(cached);
  const pending = loading.get(store);
  if (pending !== undefined) return pending;
  const promise = bd(['export'], dirname(store))
    .then((out) => {
      const fresh = { version, parsed: parseExport(out) };
      boards.set(store, fresh);
      return fresh;
    })
    .finally(() => loading.delete(store));
  loading.set(store, promise);
  return promise;
};

const known = (store: string): Watched => {
  const entry = watched.get(store);
  if (entry === undefined) throw Object.assign(new Error('Unknown store, list stores first'), { status: 404 });
  return entry;
};

const readBody = (req: IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      try {
        resolve(text === '' ? null : JSON.parse(text));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const route = async (req: IncomingMessage, url: URL): Promise<[number, unknown]> => {
  const path = `${req.method} ${url.pathname}`;
  if (path === 'GET /health') return [200, { ok: true }];

  if (path === 'POST /stores') {
    const body = (await readBody(req)) as { directories?: unknown } | null;
    const directories = Array.isArray(body?.directories) ? body.directories.filter((d): d is string => typeof d === 'string') : [];
    const stores = new Map<string, Store>();
    const found = await Promise.all(directories.map(async (d) => [d, await where(d)] as const));
    for (const [directory, w] of found) {
      if (w === null) continue;
      ensureWatch(w.store, w.database);
      const store = stores.get(w.store) ?? { store: w.store, prefix: w.prefix, directories: [] };
      store.directories.push(directory);
      stores.set(w.store, store);
    }
    return [200, { stores: [...stores.values()] }];
  }

  if (path === 'GET /versions') {
    const versions: Record<string, string> = {};
    for (const entry of watched.values()) {
      entry.version = versionOf(entry.database);
      versions[entry.store] = entry.version;
    }
    return [200, { versions }];
  }

  if (path === 'GET /board') {
    const entry = known(url.searchParams.get('store') ?? '');
    const { version, parsed } = await load(entry.store, entry.database);
    const body: BoardResponse = { store: entry.store, version, beads: parsed.board, olderDone: parsed.olderDone };
    return [200, body];
  }

  if (path === 'GET /bead') {
    const entry = known(url.searchParams.get('store') ?? '');
    const { parsed } = await load(entry.store, entry.database);
    const bead = parsed.details.get(url.searchParams.get('id') ?? '');
    return bead === undefined ? [404, { message: 'No such bead' }] : [200, { bead }];
  }

  // The one write: a comment from the user, then a note to the session that holds the bead.
  if (path === 'POST /comment') {
    const body = (await readBody(req)) as Partial<CommentRequest> | null;
    const entry = known(typeof body?.store === 'string' ? body.store : '');
    const text = typeof body?.text === 'string' ? body.text.trim() : '';
    if (text === '' || text.length > COMMENT_MAX) return [400, { message: 'Comment is empty or too long' }];
    const { parsed } = await load(entry.store, entry.database);
    const bead = parsed.details.get(typeof body?.id === 'string' ? body.id : '');
    if (bead === undefined) return [404, { message: 'No such bead' }];
    const cwd = dirname(entry.store);
    await bd(['comments', 'add', bead.id, '--', text], cwd);
    check(watched.get(entry.store) ?? entry);
    const result: CommentResponse = { added: true, notified: false, notifyError: null };
    if (body?.notify === true && bead.sessionId !== null) {
      const prompt = [
        `The user added a comment to bead ${bead.id} ("${bead.title}") from the Beads board in OpenChamber:`,
        '',
        text,
        '',
        `Read it in context with \`bd comments ${bead.id}\` (in ${cwd}) and take it into account in your work on this bead.`,
      ].join('\n');
      try {
        await host.sessions.send(bead.sessionId, prompt);
        result.notified = true;
      } catch (e) {
        result.notifyError = e instanceof Error ? e.message : String(e);
      }
    }
    return [200, result];
  }

  // Starts an agent session on a ready bead. The agent claims and writes the bead; the service runs no bd write here.
  if (path === 'POST /delegate') {
    const body = (await readBody(req)) as Partial<DelegateRequest> | null;
    const entry = known(typeof body?.store === 'string' ? body.store : '');
    const { parsed } = await load(entry.store, entry.database);
    const bead = parsed.details.get(typeof body?.id === 'string' ? body.id : '');
    if (bead === undefined) return [404, { message: 'No such bead' }];
    if (bead.column !== 'ready' || bead.sessionId !== null) return [409, { message: 'This bead is not ready or is already taken' }];
    const key = `${entry.store}|${bead.id}`;
    const earlier = delegated.get(key);
    if (earlier !== undefined && Date.now() - earlier.at < DELEGATE_WINDOW_MS) {
      const already: DelegateResponse = { sessionId: earlier.sessionId, already: true };
      return [200, already];
    }
    const cwd = dirname(entry.store);
    const prompt = [
      `Take bead ${bead.id} ("${bead.title}") from the beads backlog in ${cwd}. The user started this session from the Beads board in OpenChamber.`,
      '',
      'Follow the working-beads-backlog skill if this project has it. Otherwise:',
      `1. Read it with \`bd show ${bead.id}\` and \`bd comments ${bead.id}\`.`,
      `2. Claim it before any work: \`bd update ${bead.id} --status in_progress --assignee opencode:<your session id>\`. If someone else already holds it, stop and say so.`,
      '3. Do the work, leave a comment with what you did and a `Next:` line, and close it when it is done.',
    ].join('\n');
    const started = await host.sessions.start({ prompt, directory: cwd, title: `${bead.id} ${bead.title}`.slice(0, 120) });
    delegated.set(key, { sessionId: started.sessionId, at: Date.now() });
    const result: DelegateResponse = { sessionId: started.sessionId, already: false };
    return [200, result];
  }

  return [404, { message: 'Not found' }];
};

createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    send(res, 401, { message: 'Unauthorized' });
    return;
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  route(req, url)
    .then(([status, body]) => send(res, status, body))
    .catch((e: unknown) => {
      const status = typeof (e as { status?: unknown }).status === 'number' ? (e as { status: number }).status : 500;
      send(res, status, { message: e instanceof Error ? e.message : String(e) });
    });
}).listen(PORT, '127.0.0.1');
