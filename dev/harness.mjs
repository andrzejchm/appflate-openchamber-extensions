// Local preview without OpenChamber: serves the panel inside a fake host page, runs the real service
// against your bd stores, and lists sessions with `opencode session list` (top-level only, all idle).
// Usage: node dev/harness.mjs [--running <session id>] [--dir <extra project>] then open http://127.0.0.1:47900/
// Query: ?dir=<current project>&phone=1&theme=light&locale=en
import { execFile, execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 47900;
const SERVICE_PORT = 47901;
const running = new Set(process.argv.flatMap((a, i, all) => (all[i - 1] === '--running' ? [a] : [])));
const events = [];

const service = spawn(process.execPath, [join(ROOT, 'service/main.js')], {
  env: { PATH: process.env.PATH, HOME: process.env.HOME, OPENCHAMBER_SERVICE_PORT: String(SERVICE_PORT), OPENCHAMBER_SERVICE_TOKEN: 'dev', OPENCHAMBER_HOST_CALLBACK_URL: `http://127.0.0.1:${PORT}/callback` },
  stdio: 'inherit',
});
process.on('exit', () => service.kill());
process.on('SIGINT', () => process.exit(0));
process.on('SIGTERM', () => process.exit(0));

const projects = execFileSync('sh', ['-c', `find "$HOME/Developer" -maxdepth 5 -type d -name .beads -not -path '*/.worktrees/*' | xargs -n1 dirname`])
  .toString()
  .trim()
  .split('\n')
  .concat(process.argv.flatMap((a, i, all) => (all[i - 1] === '--dir' ? [a] : [])))
  .map((directory, i) => ({ id: `p${i}`, name: directory.split('/').pop(), directory }));

const sessionCache = new Map();
const listSessions = (directory) =>
  new Promise((resolve) => {
    execFile('opencode', ['session', 'list', '--format', 'json', '--max-count', '200'], { cwd: directory, timeout: 60_000, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => {
      try {
        resolve(error ? [] : JSON.parse(stdout));
      } catch {
        resolve([]);
      }
    });
  });

const sessionsFor = async (project) => {
  if (!sessionCache.has(project.id)) sessionCache.set(project.id, listSessions(project.directory));
  const list = await sessionCache.get(project.id);
  return list.map((s) => ({
    id: s.id,
    title: s.title || s.id,
    projectId: project.id,
    directory: s.directory ?? project.directory,
    parentId: null,
    createdAt: s.created ?? 0,
    updatedAt: s.updated ?? 0,
    archivedAt: null,
    worktree: null,
    activity: running.has(s.id) ? 'running' : 'idle',
    outcome: null,
    items: [],
  }));
};

const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml' };
const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => resolve(b)); });

createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  if (url.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(readFileSync(join(ROOT, 'dev/harness.html')));
    return;
  }
  if (url.pathname.startsWith('/ext/')) {
    try {
      const file = join(ROOT, url.pathname.slice(5));
      res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    } catch {
      res.writeHead(404).end();
    }
    return;
  }
  if (url.pathname === '/projects') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(projects));
    return;
  }
  if (url.pathname === '/sessions') {
    const project = projects.find((p) => p.id === url.searchParams.get('projectId'));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(project ? await sessionsFor(project) : []));
    return;
  }
  if (url.pathname === '/svc') {
    const { method, path, query, body: payload } = JSON.parse(await body(req));
    const target = new URL(path, `http://127.0.0.1:${SERVICE_PORT}`);
    for (const [k, v] of Object.entries(query ?? {})) target.searchParams.set(k, v);
    const answer = await fetch(target, { method, headers: { authorization: 'Bearer dev' }, body: payload });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: answer.status, body: await answer.text() }));
    return;
  }
  if (url.pathname.startsWith('/callback')) {
    const call = JSON.parse(await body(req));
    if (call.method === 'panels.emit') events.push(call.input);
    if (call.method === 'sessions.send') console.log(`sessions.send ${call.input.sessionId}\n${call.input.prompt}`);
    if (call.method === 'sessions.start') console.log(`sessions.start ${call.input.directory} "${call.input.title}"\n${call.input.prompt}`);
    const result = call.method === 'sessions.start' ? { sessionId: 'ses_harnessStarted0001', directory: call.input.directory } : { delivered: true };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, result }));
    return;
  }
  if (url.pathname === '/events') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(events.splice(0)));
    return;
  }
  res.writeHead(404).end();
}).listen(PORT, '127.0.0.1', () => console.log(`Harness on http://127.0.0.1:${PORT}/`));
