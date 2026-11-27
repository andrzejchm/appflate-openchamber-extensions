import type { GuestSessionRecord } from '@openchamber/sdk';

export type SessionState = 'running' | 'waiting' | 'idle' | 'archived' | 'unknown';

export type SessionIndex = {
  byId: Map<string, GuestSessionRecord>;
  children: Map<string, string[]>;
};

export const indexSessions = (lists: Iterable<GuestSessionRecord[]>): SessionIndex => {
  const byId = new Map<string, GuestSessionRecord>();
  const children = new Map<string, string[]>();
  for (const list of lists) for (const s of list) byId.set(s.id, s);
  for (const s of byId.values()) {
    if (s.parentId === null) continue;
    const list = children.get(s.parentId) ?? [];
    list.push(s.id);
    children.set(s.parentId, list);
  }
  return { byId, children };
};

const own = (s: GuestSessionRecord): SessionState | null => {
  if (s.activity === 'waiting-permission' || s.activity === 'waiting-question') return 'waiting';
  if (s.activity === 'running' || s.activity === 'retrying') return 'running';
  return null;
};

// A session counts as working while any of its subagents works, and waiting while any of them waits on the user.
export const stateOf = (index: SessionIndex, id: string): SessionState => {
  const root = index.byId.get(id);
  if (root === undefined) return 'unknown';
  let running = false;
  const seen = new Set<string>();
  const stack = [id];
  while (stack.length > 0) {
    const current = stack.pop() as string;
    if (seen.has(current)) continue;
    seen.add(current);
    const s = index.byId.get(current);
    const state = s === undefined ? null : own(s);
    if (state === 'waiting') return 'waiting';
    if (state === 'running') running = true;
    stack.push(...(index.children.get(current) ?? []));
  }
  if (running) return 'running';
  return root.archivedAt !== null ? 'archived' : 'idle';
};

export const tone = (state: SessionState): 'success' | 'warning' | 'neutral' =>
  state === 'running' ? 'success' : state === 'waiting' ? 'warning' : 'neutral';
