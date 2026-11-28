import type { BeadDetail, BeadSummary, Column, Comment, Dependency } from '../shared.ts';

export const DONE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;
const NEXT_MAX = 240;
const WORKERS_MAX = 5;
const SESSION_ID = /ses_[A-Za-z0-9]{16,}/g;
const ASSIGNEE_SESSION = /^opencode:(ses_[A-Za-z0-9]{16,})$/;
const NEXT = /Next:\s*([^\n]+)/g;

type Raw = Record<string, unknown>;
type RawDep = { issue_id?: unknown; depends_on_id?: unknown; type?: unknown };

export type Parsed = {
  details: Map<string, BeadDetail>;
  board: BeadSummary[];
  olderDone: number;
};

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

const lastNext = (text: string): string | null => {
  let found: string | null = null;
  for (const match of text.matchAll(NEXT)) found = match[1].trim();
  if (found === null || found === '') return null;
  return found.length > NEXT_MAX ? `${found.slice(0, NEXT_MAX - 1)}…` : found;
};

const columnOf = (status: string, waiting: boolean): Column => {
  if (status === 'closed') return 'done';
  if (status === 'in_progress' || status === 'hooked') return 'in_progress';
  if (status === 'blocked') return 'blocked';
  if (status === 'deferred') return 'deferred';
  if (status === 'open') return waiting ? 'waiting' : 'ready';
  return 'other';
};

const byPriority = (a: BeadSummary, b: BeadSummary): number =>
  (a.priority ?? 9) - (b.priority ?? 9) || b.blocks.length - a.blocks.length || (b.updatedAt ?? '').localeCompare(a.updatedAt ?? '');

export const parseExport = (jsonl: string, now = Date.now()): Parsed => {
  const rows: Raw[] = [];
  for (const line of jsonl.split('\n')) {
    if (line.trim() === '') continue;
    const row = JSON.parse(line) as Raw;
    if (row._type !== undefined && row._type !== 'issue') continue;
    if (row.status === 'tombstone') continue;
    rows.push(row);
  }

  const status = new Map<string, string>();
  const title = new Map<string, string>();
  for (const row of rows) {
    status.set(String(row.id), String(row.status ?? ''));
    title.set(String(row.id), String(row.title ?? ''));
  }

  const dependents = new Map<string, Dependency[]>();
  const depsOf = (row: Raw): RawDep[] => (Array.isArray(row.dependencies) ? (row.dependencies as RawDep[]) : []);
  for (const row of rows) {
    for (const dep of depsOf(row)) {
      const target = String(dep.depends_on_id ?? '');
      const list = dependents.get(target) ?? [];
      const id = String(row.id);
      list.push({ id, type: String(dep.type ?? ''), title: title.get(id) ?? null, status: status.get(id) ?? null });
      dependents.set(target, list);
    }
  }

  const details = new Map<string, BeadDetail>();
  const board: BeadSummary[] = [];
  let olderDone = 0;

  for (const row of rows) {
    const id = String(row.id);
    const rowStatus = String(row.status ?? '');
    const closedAt = str(row.closed_at);
    if (rowStatus === 'closed') {
      const at = Date.parse(closedAt ?? str(row.updated_at) ?? '');
      if (!Number.isFinite(at) || now - at > DONE_DAYS * DAY_MS) {
        olderDone += 1;
        continue;
      }
    }

    const dependsOn: Dependency[] = depsOf(row).map((dep) => {
      const target = String(dep.depends_on_id ?? '');
      return { id: target, type: String(dep.type ?? ''), title: title.get(target) ?? null, status: status.get(target) ?? null };
    });
    const waitingOn = dependsOn.filter((d) => d.type === 'blocks' && d.status !== null && d.status !== 'closed').map((d) => d.id);

    const rawComments = Array.isArray(row.comments) ? (row.comments as Raw[]) : [];
    const comments: Comment[] = rawComments
      .map((c) => ({ author: String(c.author ?? ''), text: String(c.text ?? ''), createdAt: String(c.created_at ?? '') }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const notes = String(row.notes ?? '');

    let next: string | null = null;
    for (const comment of comments) {
      next = lastNext(comment.text);
      if (next !== null) break;
    }
    next ??= lastNext(notes);

    const assignee = str(row.assignee);
    const sessionId = assignee?.match(ASSIGNEE_SESSION)?.[1] ?? null;
    const workers: string[] = [];
    for (const text of [...comments.map((c) => c.text), notes]) {
      for (const match of text.matchAll(SESSION_ID)) {
        if (match[0] !== sessionId && !workers.includes(match[0])) workers.push(match[0]);
      }
    }

    const blocks =
      rowStatus === 'closed' ? [] : (dependents.get(id) ?? []).filter((d) => d.type === 'blocks' && d.status !== null && d.status !== 'closed').map((d) => d.id);
    const updatedAt = str(row.updated_at);
    const activityAt = [updatedAt, comments[0]?.createdAt ?? null].reduce<string | null>((a, b) => (b !== null && b !== '' && (a === null || b > a) ? b : a), null);

    const kids = (dependents.get(id) ?? []).filter((d) => d.type === 'parent-child');
    const children = kids.length === 0 ? null : { done: kids.filter((d) => d.status === 'closed').length, total: kids.length };

    const labels = Array.isArray(row.labels) ? row.labels.map(String) : [];
    const summary: BeadSummary = {
      id,
      title: String(row.title ?? ''),
      status: rowStatus,
      column: columnOf(rowStatus, waitingOn.length > 0),
      priority: typeof row.priority === 'number' ? row.priority : null,
      type: String(row.issue_type ?? ''),
      labels,
      human: labels.includes('human'),
      assignee,
      sessionId,
      workers: workers.slice(0, WORKERS_MAX),
      waitingOn,
      blocks,
      next,
      commentCount: comments.length,
      children,
      updatedAt,
      activityAt,
      closedAt,
    };
    board.push(summary);
    details.set(id, {
      ...summary,
      description: String(row.description ?? ''),
      notes,
      closeReason: str(row.close_reason),
      dependsOn,
      dependents: dependents.get(id) ?? [],
      comments,
    });
  }

  board.sort((a, b) =>
    a.column === 'done' && b.column === 'done' ? (b.closedAt ?? '').localeCompare(a.closedAt ?? '') : byPriority(a, b),
  );
  return { details, board, olderDone };
};
