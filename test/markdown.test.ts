import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBlocks, parseInline, shortUrl } from '../src/panel/markdown.ts';

test('parses inline code, emphasis, links, sessions and known bead ids', () => {
  const parts = parseInline('See `bd ready`, **bold** and *soft* in aurora-8bg (not x-yz) by ses_abcdefghijklmnopqrst at https://github.com/o/repo/pull/341.', (id) => id === 'aurora-8bg');
  assert.deepEqual(
    parts.map((p) => p.kind),
    ['text', 'code', 'text', 'strong', 'text', 'em', 'text', 'bead', 'text', 'session', 'text', 'link', 'text'],
  );
  const link = parts.find((p) => p.kind === 'link');
  assert.equal(link?.kind === 'link' && link.href, 'https://github.com/o/repo/pull/341');
  assert.equal(parts[parts.length - 1]?.kind === 'text' && (parts[parts.length - 1] as { text: string }).text, '.');
});

test('leaves snake_case and unknown ids as text', () => {
  assert.deepEqual(parseInline('thread_id and some_value_here, lf-zzz'), [{ kind: 'text', text: 'thread_id and some_value_here, lf-zzz' }]);
});

test('marks file paths as code but not short slashes', () => {
  assert.deepEqual(
    parseInline('see next/dist/server/base-server.js:502-504 and worktrees/app/rec-tiles, not B/C or REC-1/REC-2').filter((p) => p.kind === 'code').map((p) => (p as { text: string }).text),
    ['next/dist/server/base-server.js:502-504', 'worktrees/app/rec-tiles'],
  );
});

test('shortens GitHub links', () => {
  assert.equal(shortUrl('https://github.com/aurora/app/pull/341'), 'app#341');
  assert.equal(shortUrl('https://github.com/aurora/app/actions/runs/45735270005'), 'app run 45735270005');
});

test('parses blocks: headings, lists with nesting and tasks, code, tables, paragraphs', () => {
  const blocks = parseBlocks(
    ['## Plan', '- one', '  - nested', '- [x] done', '', '```ts', 'const a = 1;', '```', '| a | b |', '|---|---|', '| 1 | 2 |', 'Sources: gh', 'Next: QA'].join('\n'),
  );
  assert.deepEqual(
    blocks.map((b) => b.kind),
    ['heading', 'list', 'code', 'table', 'para'],
  );
  const list = blocks[1];
  assert.ok(list?.kind === 'list');
  assert.deepEqual(
    list.items.map((i) => [i.depth, i.task]),
    [
      [0, null],
      [1, null],
      [0, true],
    ],
  );
  const para = blocks[4];
  assert.ok(para?.kind === 'para');
  assert.deepEqual(para.lines, ['Sources: gh', 'Next: QA']);
});
