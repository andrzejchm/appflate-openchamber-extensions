import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseExport } from '../src/service/beads.ts';

const NOW = Date.parse('2026-11-27T12:00:00Z');
const ROOT = 'ses_aaaaaaaaaaaaaaaaaaaaaaaa';
const WORKER = 'ses_bbbbbbbbbbbbbbbbbbbbbbbb';

const line = (row: Record<string, unknown>): string => JSON.stringify({ _type: 'issue', priority: 2, issue_type: 'task', ...row });

const jsonl = [
  line({ id: 'p-1', title: 'Ready one', status: 'open', updated_at: '2026-11-26T00:00:00Z' }),
  line({ id: 'p-2', title: 'Waits on p-1', status: 'open', dependencies: [{ issue_id: 'p-2', depends_on_id: 'p-1', type: 'blocks' }] }),
  line({ id: 'p-3', title: 'Child of epic', status: 'open', dependencies: [{ issue_id: 'p-3', depends_on_id: 'p-9', type: 'parent-child' }] }),
  line({
    id: 'p-4',
    title: 'Claimed',
    status: 'in_progress',
    assignee: `opencode:${ROOT}`,
    comments: [
      { author: 'root', text: `Shipper started (${WORKER}). Next: research`, created_at: '2026-11-26T10:00:00Z' },
      { author: 'root', text: 'Research done. Next: implement, then PR', created_at: '2026-11-27T10:00:00Z' },
    ],
  }),
  line({ id: 'p-5', title: 'Decision', status: 'blocked', labels: ['human'], assignee: 'Andrzej Chmielewski' }),
  line({ id: 'p-6', title: 'Recently done', status: 'closed', closed_at: '2026-11-20T00:00:00Z' }),
  line({ id: 'p-7', title: 'Long done', status: 'closed', closed_at: '2026-10-01T00:00:00Z' }),
  line({ id: 'p-8', title: 'Custom status', status: 'review', priority: 0 }),
  line({ id: 'p-9', title: 'Closed dependency target', status: 'closed', closed_at: '2026-11-26T00:00:00Z' }),
  line({ id: 'p-10', title: 'Waits on closed', status: 'open', dependencies: [{ issue_id: 'p-10', depends_on_id: 'p-9', type: 'blocks' }] }),
].join('\n');

test('assigns columns from status and open blocking dependencies', () => {
  const { details } = parseExport(jsonl, NOW);
  const column = (id: string) => details.get(id)?.column;
  assert.equal(column('p-1'), 'ready');
  assert.equal(column('p-2'), 'waiting');
  assert.equal(column('p-3'), 'ready');
  assert.equal(column('p-4'), 'in_progress');
  assert.equal(column('p-5'), 'blocked');
  assert.equal(column('p-6'), 'done');
  assert.equal(column('p-8'), 'other');
  assert.equal(column('p-10'), 'ready');
  assert.deepEqual(details.get('p-2')?.waitingOn, ['p-1']);
  assert.deepEqual(details.get('p-1')?.dependents.map((d) => d.id), ['p-2']);
});

test('keeps closed beads for 14 days and counts the rest', () => {
  const { details, olderDone } = parseExport(jsonl, NOW);
  assert.equal(details.has('p-7'), false);
  assert.equal(olderDone, 1);
});

test('reads the session, workers and latest Next line', () => {
  const bead = parseExport(jsonl, NOW).details.get('p-4');
  assert.equal(bead?.sessionId, ROOT);
  assert.deepEqual(bead?.workers, [WORKER]);
  assert.equal(bead?.next, 'implement, then PR');
  assert.equal(bead?.comments[0]?.createdAt, '2026-11-27T10:00:00Z');
});

test('marks human decisions and leaves human assignees without a session', () => {
  const bead = parseExport(jsonl, NOW).details.get('p-5');
  assert.equal(bead?.human, true);
  assert.equal(bead?.sessionId, null);
  assert.equal(bead?.assignee, 'Andrzej Chmielewski');
});

test('sorts by priority, done by closing time', () => {
  const { board } = parseExport(jsonl, NOW);
  assert.equal(board[0]?.id, 'p-8');
  const done = board.filter((b) => b.column === 'done').map((b) => b.id);
  assert.deepEqual(done, ['p-9', 'p-6']);
});

test('counts epic children from parent-child links only', () => {
  const { board } = parseExport(jsonl, NOW);
  assert.deepEqual(board.find((b) => b.id === 'p-9')?.children, { done: 0, total: 1 });
  assert.equal(board.find((b) => b.id === 'p-1')?.children, null);
});

test('lists the open beads a bead blocks and its latest activity', () => {
  const { details } = parseExport(jsonl, NOW);
  assert.deepEqual(details.get('p-1')?.blocks, ['p-2']);
  assert.deepEqual(details.get('p-9')?.blocks, []);
  assert.equal(details.get('p-4')?.activityAt, '2026-11-27T10:00:00Z');
  assert.equal(details.get('p-1')?.activityAt, '2026-11-26T00:00:00Z');
});
