// A small Markdown subset for bead text. It builds a tree first (pure, tested) and only then DOM nodes,
// so nothing from a bead ever reaches innerHTML.

export type Inline =
  | { kind: 'text'; text: string }
  | { kind: 'code'; text: string }
  | { kind: 'strong' | 'em' | 'del'; children: Inline[] }
  | { kind: 'link'; href: string; children: Inline[] }
  | { kind: 'session'; id: string }
  | { kind: 'bead'; id: string };

export type ListItem = { depth: number; ordered: boolean; task: boolean | null; text: string };

export type Block =
  | { kind: 'heading'; level: number; text: string }
  | { kind: 'para'; lines: string[] }
  | { kind: 'list'; items: ListItem[] }
  | { kind: 'code'; lang: string; text: string }
  | { kind: 'quote'; blocks: Block[] }
  | { kind: 'rule' }
  | { kind: 'table'; head: string[]; rows: string[][] };

const INLINE =
  /(`+)([^`]+?)\1|\*\*(.+?)\*\*|__(.+?)__|~~(.+?)~~|(?<![\w*])\*(?![\s*])(.+?)(?<!\s)\*(?![\w*])|(?<!\w)_(?![\s_])(.+?)(?<!\s)_(?!\w)|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])|\b(?:opencode:)?(ses_[A-Za-z0-9]{16,})\b|(?<![\w/@.-])((?:[\w@.-]+\/)+[\w@-][\w@.-]*\.[A-Za-z]\w*(?::\d+(?:-\d+)?)?|(?:[\w@.-]+\/){2,}[\w@.-]*\w)|\b([a-z][a-z0-9]*(?:-[a-z0-9]+)*-[a-z0-9]{2,6}(?:\.\d+)*)\b/g;

export const parseInline = (source: string, isBead: (id: string) => boolean = () => false): Inline[] => {
  const out: Inline[] = [];
  const text = (value: string): void => {
    if (value === '') return;
    const last = out[out.length - 1];
    if (last?.kind === 'text') last.text += value;
    else out.push({ kind: 'text', text: value });
  };
  let at = 0;
  for (const m of source.matchAll(INLINE)) {
    const index = m.index ?? 0;
    text(source.slice(at, index));
    at = index + m[0].length;
    if (m[2] !== undefined) out.push({ kind: 'code', text: m[2].trim() === '' ? m[2] : m[2].trim() });
    else if (m[3] !== undefined || m[4] !== undefined) out.push({ kind: 'strong', children: parseInline(m[3] ?? m[4] ?? '', isBead) });
    else if (m[5] !== undefined) out.push({ kind: 'del', children: parseInline(m[5], isBead) });
    else if (m[6] !== undefined || m[7] !== undefined) out.push({ kind: 'em', children: parseInline(m[6] ?? m[7] ?? '', isBead) });
    else if (m[8] !== undefined && m[9] !== undefined) out.push({ kind: 'link', href: m[9], children: parseInline(m[8], isBead) });
    else if (m[10] !== undefined) out.push({ kind: 'link', href: m[10], children: [{ kind: 'text', text: shortUrl(m[10]) }] });
    else if (m[11] !== undefined) out.push({ kind: 'session', id: m[11] });
    else if (m[12] !== undefined) out.push({ kind: 'code', text: m[12] });
    else if (m[13] !== undefined && isBead(m[13])) out.push({ kind: 'bead', id: m[13] });
    else text(m[0]);
  }
  text(source.slice(at));
  return out;
};

// Long links read badly in a sheet; GitHub pulls and runs get their own short names.
export const shortUrl = (href: string): string => {
  try {
    const url = new URL(href);
    const gh = url.hostname === 'github.com' ? url.pathname.split('/').filter(Boolean) : [];
    if (gh.length >= 4 && (gh[2] === 'pull' || gh[2] === 'issues')) return `${gh[1]}#${gh[3]}`;
    if (gh.length >= 5 && gh[2] === 'actions' && gh[3] === 'runs') return `${gh[1]} run ${gh[4]}`;
    const path = url.pathname.replace(/\/$/, '');
    const tail = path.length > 28 ? `…${path.slice(-24)}` : path;
    return `${url.hostname.replace(/^www\./, '')}${tail}`;
  } catch {
    return href;
  }
};

const FENCE = /^\s*(```|~~~)\s*([\w+-]*)\s*$/;
const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d+[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s*>\s?(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const startsBlock = (line: string, next: string | undefined): boolean =>
  FENCE.test(line) || HEADING.test(line) || ITEM.test(line) || RULE.test(line) || QUOTE.test(line) || (line.includes('|') && next !== undefined && TABLE_SEP.test(next));

export const parseBlocks = (source: string): Block[] => {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') {
      i += 1;
      continue;
    }
    const fence = line.match(FENCE);
    if (fence !== null) {
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !(lines[i] ?? '').trim().startsWith(fence[1] ?? '```')) body.push(lines[i++] ?? '');
      i += 1;
      blocks.push({ kind: 'code', lang: fence[2] ?? '', text: body.join('\n') });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading !== null) {
      blocks.push({ kind: 'heading', level: heading[1]?.length ?? 1, text: heading[2] ?? '' });
      i += 1;
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ kind: 'rule' });
      i += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) body.push((lines[i++] ?? '').match(QUOTE)?.[1] ?? '');
      blocks.push({ kind: 'quote', blocks: parseBlocks(body.join('\n')) });
      continue;
    }
    if (line.includes('|') && TABLE_SEP.test(lines[i + 1] ?? '')) {
      const head = cells(line);
      const rows: string[][] = [];
      i += 2;
      while (i < lines.length && (lines[i] ?? '').includes('|') && (lines[i] ?? '').trim() !== '') rows.push(cells(lines[i++] ?? ''));
      blocks.push({ kind: 'table', head, rows });
      continue;
    }
    if (ITEM.test(line)) {
      const items: ListItem[] = [];
      const base = line.match(ITEM)?.[1]?.length ?? 0;
      while (i < lines.length) {
        const current = lines[i] ?? '';
        const m = current.match(ITEM);
        if (m !== null) {
          const indent = Math.max(0, (m[1]?.length ?? 0) - base);
          const task = m[3] === undefined ? null : m[3].toLowerCase() === 'x';
          items.push({ depth: Math.min(3, Math.floor(indent / 2)), ordered: /\d/.test(m[2] ?? ''), task, text: m[4] ?? '' });
          i += 1;
        } else if (current.trim() !== '' && /^\s+/.test(current) && items.length > 0) {
          const last = items[items.length - 1] as ListItem;
          last.text += ` ${current.trim()}`;
          i += 1;
        } else break;
      }
      blocks.push({ kind: 'list', items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && (lines[i] ?? '').trim() !== '' && (para.length === 0 || !startsBlock(lines[i] ?? '', lines[i + 1]))) para.push((lines[i++] ?? '').trim());
    blocks.push({ kind: 'para', lines: para });
  }
  return blocks;
};

// Agents write "Next: …", "Sources: …" lines; the label becomes a quiet heading for the line.
export const LABEL = /^([A-Z][\p{L}' /-]{1,28}):\s+(?=\S)/u;

export type RenderOptions = {
  isBead: (id: string) => boolean;
  beadTitle: (id: string) => string | null;
  openBead: (id: string) => void;
  openSession: (id: string) => void;
  sessionTitle: (id: string) => string | null;
  openUrl: (href: string) => void;
};

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] => {
  const out = document.createElement(tag);
  if (className !== undefined) out.className = className;
  if (text !== undefined) out.textContent = text;
  return out;
};

const renderInline = (parts: Inline[], o: RenderOptions, into: HTMLElement): void => {
  for (const part of parts) {
    if (part.kind === 'text') into.append(part.text);
    else if (part.kind === 'code') into.append(node('code', 'md-code', part.text));
    else if ('children' in part && part.kind !== 'link') {
      const tag = node(part.kind);
      renderInline(part.children, o, tag);
      into.append(tag);
    } else if (part.kind === 'link') {
      const a = node('a', 'md-link');
      a.href = part.href;
      a.title = part.href;
      a.addEventListener('click', (e) => {
        e.preventDefault();
        o.openUrl(part.href);
      });
      renderInline(part.children, o, a);
      into.append(a);
    } else if (part.kind === 'session') {
      const b = node('button', 'md-ref is-session', o.sessionTitle(part.id) ?? `${part.id.slice(0, 12)}…`);
      b.type = 'button';
      b.title = part.id;
      b.addEventListener('click', () => o.openSession(part.id));
      into.append(b);
    } else if (part.kind === 'bead') {
      const b = node('button', 'md-ref is-bead', part.id);
      b.type = 'button';
      b.title = o.beadTitle(part.id) ?? part.id;
      b.addEventListener('click', () => o.openBead(part.id));
      into.append(b);
    }
  }
};

// A labelled line always reads as a small heading with its text below it.
const renderLine = (line: string, o: RenderOptions, into: HTMLElement): void => {
  const label = line.match(LABEL);
  if (label === null) {
    renderInline(parseInline(line, o.isBead), o, into);
    return;
  }
  const value = node('div', 'md-field-value');
  renderInline(parseInline(line.slice(label[0].length), o.isBead), o, value);
  into.append(node('div', 'md-label', label[1]), value);
};

const renderList = (items: ListItem[], o: RenderOptions): HTMLElement => {
  const root = node(items[0]?.ordered === true ? 'ol' : 'ul', 'md-list');
  const stack: HTMLElement[] = [root];
  let lastLi: HTMLElement | null = null;
  for (const item of items) {
    while (stack.length - 1 < item.depth && lastLi !== null) {
      const sub = node(item.ordered ? 'ol' : 'ul', 'md-list');
      lastLi.append(sub);
      stack.push(sub);
    }
    while (stack.length - 1 > item.depth) stack.pop();
    const li = node('li', item.task === null ? undefined : `md-task${item.task ? ' is-done' : ''}`);
    if (item.task !== null) li.append(node('span', 'md-check', item.task ? '✓' : ''));
    const text = node(LABEL.test(item.text) ? 'div' : 'span');
    renderLine(item.text, o, text);
    li.append(text);
    (stack[stack.length - 1] as HTMLElement).append(li);
    lastLi = li;
  }
  return root;
};

export const renderMarkdown = (source: string, o: RenderOptions): HTMLElement => {
  const root = node('div', 'md');
  const draw = (blocks: Block[], into: HTMLElement): void => {
    for (const block of blocks) {
      if (block.kind === 'heading') {
        const h = node('div', `md-h md-h${Math.min(block.level, 3)}`);
        renderInline(parseInline(block.text, o.isBead), o, h);
        into.append(h);
      } else if (block.kind === 'para') {
        // Agents write one fact per line, so single line breaks stay.
        if (block.lines.some((l) => LABEL.test(l))) {
          let p: HTMLElement | null = null;
          for (const line of block.lines) {
            if (LABEL.test(line)) {
              p = null;
              const field = node('div', 'md-field');
              renderLine(line, o, field);
              into.append(field);
            } else {
              if (p === null) into.append((p = node('p')));
              else p.append(node('br'));
              renderLine(line, o, p);
            }
          }
        } else if (block.lines.length === 1 && /^[^:]{2,40}:$/.test(block.lines[0] ?? '')) {
          into.append(node('div', 'md-h md-h3', (block.lines[0] ?? '').slice(0, -1)));
        } else {
          const p = node('p');
          block.lines.forEach((line, i) => {
            if (i > 0) p.append(node('br'));
            renderLine(line, o, p);
          });
          into.append(p);
        }
      } else if (block.kind === 'list') into.append(renderList(block.items, o));
      else if (block.kind === 'code') into.append(Object.assign(node('pre', 'md-pre'), { textContent: block.text }));
      else if (block.kind === 'quote') {
        const q = node('blockquote', 'md-quote');
        draw(block.blocks, q);
        into.append(q);
      } else if (block.kind === 'rule') into.append(node('hr', 'md-rule'));
      else {
        const wrap = node('div', 'md-table');
        const table = node('table');
        const head = node('tr');
        for (const cell of block.head) {
          const th = node('th');
          renderInline(parseInline(cell, o.isBead), o, th);
          head.append(th);
        }
        table.append(head);
        for (const row of block.rows) {
          const tr = node('tr');
          for (const cell of row) {
            const td = node('td');
            renderInline(parseInline(cell, o.isBead), o, td);
            tr.append(td);
          }
          table.append(tr);
        }
        wrap.append(table);
        into.append(wrap);
      }
    }
  };
  draw(parseBlocks(source), root);
  return root;
};
