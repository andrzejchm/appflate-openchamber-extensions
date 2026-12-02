import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Checkpoint } from './types.ts';

export const DELIVERIES_KEPT = 20;
// A thread wait saves a checkpoint per thread; forget the ones nobody has delivered to for a month.
export const THREAD_PREFIX = 'thread:';
export const THREAD_KEPT_MS = 30 * 86_400_000;

export type Store = {
  readCheckpoint(key: string): Checkpoint | null;
  writeCheckpoint(key: string, checkpoint: Checkpoint): void;
  writeDelivery(payload: unknown, at: number, waitId: string): string;
};

const isCheckpoint = (value: unknown): value is Checkpoint => {
  const entry = value as Partial<Checkpoint> | null;
  return entry !== null && typeof entry === 'object' && typeof entry.cursor === 'number' && Array.isArray(entry.seen) && entry.seen.every((ts) => typeof ts === 'string');
};

export const createStore = (dir: string, log: (line: string) => void = () => {}): Store => {
  const checkpointFile = join(dir, 'checkpoints.json');
  const deliveries = join(dir, 'deliveries');

  const readAll = (): Record<string, unknown> => {
    if (!existsSync(checkpointFile)) return {};
    try {
      const parsed: unknown = JSON.parse(readFileSync(checkpointFile, 'utf8'));
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
    } catch (e) {
      log(`slack-watch: checkpoints.json is unreadable and is being started over: ${e instanceof Error ? e.message : String(e)}`);
      return {};
    }
  };

  return {
    readCheckpoint: (key) => {
      const entry = readAll()[key];
      return isCheckpoint(entry) ? entry : null;
    },
    writeCheckpoint: (key, checkpoint) => {
      mkdirSync(dir, { recursive: true });
      const temp = `${checkpointFile}.tmp`;
      const all = { ...readAll(), [key]: checkpoint };
      for (const [name, entry] of Object.entries(all)) {
        if (name.startsWith(THREAD_PREFIX) && isCheckpoint(entry) && entry.updatedAt < checkpoint.updatedAt - THREAD_KEPT_MS) delete all[name];
      }
      writeFileSync(temp, JSON.stringify(all, null, 2), { mode: 0o600 });
      renameSync(temp, checkpointFile);
    },
    writeDelivery: (payload, at, waitId) => {
      mkdirSync(deliveries, { recursive: true });
      const stamp = new Date(at).toISOString().replace(/[:.]/g, '-');
      const file = join(deliveries, `${stamp}-${waitId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 12)}.json`);
      writeFileSync(file, JSON.stringify(payload, null, 2), { mode: 0o600 });
      chmodSync(file, 0o600);
      for (const old of readdirSync(deliveries).filter((name) => name.endsWith('.json')).sort().slice(0, -DELIVERIES_KEPT)) rmSync(join(deliveries, old), { force: true });
      return file;
    },
  };
};
