import { execFile } from 'node:child_process';
import { lstat, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';

export const DEFAULT_TOKEN_FILE = '.openchamber/slack-token';
const GIT_TIMEOUT_MS = 3000;
const TOKEN_FILE_MAX_BYTES = 4096;

export type TokenLookup = { ok: true; file: string } | { ok: false; error: string };
export type GitInfo = { toplevel: string; commonDir: string };
export type GitLookup = (directory: string) => Promise<GitInfo | null>;

export const gitInfo: GitLookup = (directory) => new Promise((done) => {
  execFile('git', ['-C', directory, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'], { timeout: GIT_TIMEOUT_MS, encoding: 'utf8' }, (error, stdout) => {
    const [toplevel = '', commonDir = ''] = error === null ? stdout.trim().split('\n') : [];
    done(toplevel !== '' && commonDir !== '' ? { toplevel, commonDir } : null);
  });
});

export const isInside = (path: string, root: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
};

const realOrNull = async (path: string): Promise<string | null> => {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
};

// The folder and its parents, below `home`. Outside `home` the walk stops at the top of the folder's git checkout, or
// at the folder itself, because the parents there can be shared ones like /tmp.
export const ancestry = (directory: string, home: string, toplevel: string | null = null): string[] => {
  const stop = isInside(directory, home) ? home : (toplevel !== null && isInside(directory, toplevel) ? dirname(toplevel) : dirname(directory));
  const chain: string[] = [];
  for (let dir = directory; dir !== stop && isInside(dir, stop) && dir !== dirname(dir); dir = dirname(dir)) chain.push(dir);
  return chain.filter((dir) => !isInside(home, dir));
};

// Roots come from the host-given session directory only: that folder upwards, then the main checkout of its git
// worktree upwards. The order is the search order.
export const allowedRoots = async (directory: string, home: string, git: GitLookup): Promise<string[]> => {
  const realDir = await realOrNull(directory);
  if (realDir === null) return [];
  const realHome = (await realOrNull(home)) ?? resolve(home);
  const info = await git(realDir);
  const toplevel = info === null ? null : await realOrNull(info.toplevel);
  const roots = ancestry(realDir, realHome, toplevel);
  const main = info === null || basename(info.commonDir) !== '.git' ? null : await realOrNull(dirname(info.commonDir));
  if (main !== null) for (const dir of ancestry(main, realHome, main)) if (!roots.includes(dir)) roots.push(dir);
  return roots;
};

const isFile = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};

export const findTokenFile = async (directory: string | null, tokenFile: string, home: string, git: GitLookup = gitInfo): Promise<TokenLookup> => {
  if (directory === null || directory === '') return { ok: false, error: 'This session has no project folder, so there is no Slack token file to read. Start the wait from a session that works in a project.' };
  const roots = await allowedRoots(directory, home, git);
  if (roots.length === 0) return { ok: false, error: 'The session folder is your home folder or cannot be read, so no Slack token file is looked up there. Start the wait from a session in a project folder.' };
  const name = tokenFile.trim() || DEFAULT_TOKEN_FILE;
  const absolute = isAbsolute(name) ? ((await realOrNull(dirname(name))) ?? dirname(resolve(name))) + sep + basename(name) : null;
  const candidates = [...new Set(absolute !== null ? [absolute] : roots.map((root) => resolve(root, name)))]
    .filter((candidate) => roots.some((root) => isInside(candidate, root)));
  if (candidates.length === 0) return { ok: false, error: `tokenFile ${name} is outside this session's project folders. Give a path inside ${roots[0]} or one of its parents below your home folder.` };
  for (const candidate of candidates) {
    if (!(await isFile(candidate))) continue;
    const real = await realOrNull(candidate);
    if (real === null || !roots.some((root) => isInside(real, root))) {
      return { ok: false, error: `The Slack token file ${candidate} points outside this session's project folders. Put the token in a plain file there instead of a link.` };
    }
    return { ok: true, file: real };
  }
  return { ok: false, error: `No Slack token file found. Looked for: ${candidates.join(', ')}. Put the Slack user token (xoxp-…) alone in ${resolve(roots[0] ?? '', name)} (chmod 600, gitignored).` };
};

// Reads the token for a check. The file was checked at start; refuse it if it has become a link or something else since.
export const readTokenFile = async (file: string, known?: { token: string; mtimeMs: number }): Promise<{ token: string; mtimeMs: number }> => {
  const info = await lstat(file).catch(() => null);
  if (info === null) throw new Error(`The Slack token file ${file} is gone. Put the token back or start a new wait.`);
  if (!info.isFile()) throw new Error(`The Slack token file ${file} is no longer a plain file.`);
  if (info.size > TOKEN_FILE_MAX_BYTES) throw new Error(`The Slack token file ${file} is too big to hold only a token.`);
  if (known !== undefined && known.mtimeMs === info.mtimeMs) return known;
  const token = (await readFile(file, 'utf8')).trim();
  if (token === '' || /\s/.test(token)) throw new Error(`The Slack token file ${file} must hold only the Slack user token.`);
  return { token, mtimeMs: info.mtimeMs };
};
