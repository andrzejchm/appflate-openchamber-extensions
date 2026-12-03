import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { ancestry, findTokenFile, readTokenFile } from '../src/service/token-file.ts';

const base = realpathSync(mkdtempSync(join(tmpdir(), 'slack-watch-token-')));
const home = join(base, 'home');
const proj = join(home, 'dev', 'proj');
const session = join(proj, 'sub', 'deeper');
const outside = join(base, 'outside');
after(() => rmSync(base, { recursive: true, force: true }));

const put = (dir: string, name = '.openchamber/slack-token', value = 'xoxp-test-token\n'): string => {
  const file = join(dir, name);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, value, { mode: 0o600 });
  return file;
};
const clean = (): void => {
  rmSync(home, { recursive: true, force: true });
  rmSync(outside, { recursive: true, force: true });
  mkdirSync(session, { recursive: true });
  mkdirSync(outside, { recursive: true });
};
const noGit = async (): Promise<null> => null;
const error = (lookup: Awaited<ReturnType<typeof findTokenFile>>): string => (lookup.ok ? '' : lookup.error);

test('the token file is found in the session folder before any parent', async () => {
  clean();
  put(proj);
  const own = put(session);
  assert.deepEqual(await findTokenFile(session, '', home, noGit), { ok: true, file: own });
});

test('the token file is found in a parent of the session folder', async () => {
  clean();
  const file = put(proj);
  assert.deepEqual(await findTokenFile(session, '', home, noGit), { ok: true, file });
  assert.deepEqual(await findTokenFile(session, 'secrets/slack', home, noGit).then((r) => r.ok), false);
  const custom = put(proj, 'secrets/slack');
  assert.deepEqual(await findTokenFile(session, 'secrets/slack', home, noGit), { ok: true, file: custom });
  assert.deepEqual(await findTokenFile(session, custom, home, noGit), { ok: true, file: custom }, 'an absolute path inside a root');
});

test('home and anything above it are never searched, and a session in home itself is refused', async () => {
  clean();
  put(home);
  put(base);
  const missing = await findTokenFile(session, '', home, noGit);
  assert.equal(missing.ok, false);
  assert.ok(!error(missing).includes(`${home}/.openchamber`), error(missing));
  assert.deepEqual(ancestry(session, home), [session, join(proj, 'sub'), proj, join(home, 'dev')]);
  const atHome = await findTokenFile(home, '', home, noGit);
  assert.match(error(atHome), /home folder/);
  assert.match(error(await findTokenFile(base, '', home, noGit)), /home folder/, 'a folder that holds home is refused too');
});

test('a session with no folder is refused', async () => {
  assert.match(error(await findTokenFile(null, '', home, noGit)), /no project folder/);
});

test('a missing file names only the session\'s own candidates', async () => {
  clean();
  put(join(home, 'dev', 'other'));
  const missing = error(await findTokenFile(session, '', home, noGit));
  assert.match(missing, /^No Slack token file found\. Looked for: /);
  assert.ok(missing.includes(join(session, '.openchamber/slack-token')));
  assert.ok(missing.includes(join(home, 'dev', '.openchamber/slack-token')));
  assert.ok(!missing.includes('other'), missing);
});

test('a path outside the roots and a link that escapes them are refused', async () => {
  clean();
  const foreign = put(outside, 'token');
  assert.match(error(await findTokenFile(session, foreign, home, noGit)), /outside this session's project folders/);
  assert.match(error(await findTokenFile(session, '../../../../../outside/token', home, noGit)), /outside this session's project folders/);
  mkdirSync(join(session, '.openchamber'), { recursive: true });
  symlinkSync(foreign, join(session, '.openchamber', 'slack-token'));
  assert.match(error(await findTokenFile(session, '', home, noGit)), /points outside this session's project folders/);
});

test('a link that stays inside the roots is followed to the real file', async () => {
  clean();
  const real = put(proj, 'tokens/slack');
  mkdirSync(join(session, '.openchamber'), { recursive: true });
  symlinkSync(real, join(session, '.openchamber', 'slack-token'));
  assert.deepEqual(await findTokenFile(session, '', home, noGit), { ok: true, file: real });
});

test('a session in an external git worktree finds the token in the main checkout', async () => {
  clean();
  const repo = join(home, 'dev', 'repo');
  mkdirSync(repo, { recursive: true });
  const git = (cwd: string, ...args: string[]): void => { execFileSync('git', ['-c', 'user.email=t@example.com', '-c', 'user.name=t', ...args], { cwd, stdio: 'ignore' }); };
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'init');
  const worktree = join(base, 'worktrees', 'feature');
  git(repo, 'worktree', 'add', '-q', worktree);
  const inWorktree = join(worktree, 'pkg');
  mkdirSync(inWorktree, { recursive: true });

  const missing = error(await findTokenFile(inWorktree, '', home));
  assert.ok(missing.includes(join(repo, '.openchamber/slack-token')), missing);
  assert.ok(missing.includes(join(worktree, '.openchamber/slack-token')), 'outside home the walk goes up to the worktree top');
  assert.ok(!missing.includes(join(base, 'worktrees', '.openchamber')), 'and no further');

  const file = put(repo);
  assert.deepEqual(await findTokenFile(inWorktree, '', home), { ok: true, file });
  const own = put(worktree);
  assert.deepEqual(await findTokenFile(inWorktree, '', home), { ok: true, file: own }, 'the session side wins');
});

test('reading the token trims it, rereads it when the file changes, and refuses anything but a lone token', async () => {
  clean();
  const file = put(proj, 'token', '  xoxp-test-one \n');
  const first = await readTokenFile(file);
  assert.equal(first.token, 'xoxp-test-one');
  assert.equal(await readTokenFile(file, first), first);
  writeFileSync(file, 'xoxp-test-two');
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  assert.equal((await readTokenFile(file, first)).token, 'xoxp-test-two');
  writeFileSync(file, 'xoxp-test-a\nxoxp-test-b');
  await assert.rejects(readTokenFile(file), (e: Error) => !e.message.includes('xoxp') && /only the Slack user token/.test(e.message));
  await assert.rejects(readTokenFile(join(proj, 'gone')), /is gone/);
});
