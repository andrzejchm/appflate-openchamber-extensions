import { mountBadge, mountBanner, mountButton, mountSpinner } from '@openchamber/sdk/ui';
import type { BeadDetail, BeadSummary, Dependency } from '../shared.ts';
import { el } from './dom.ts';
import type { Strings } from './i18n.ts';
import { stateOf, tone, type SessionIndex } from './sessions.ts';

const MAX_COMMENTS = 40;

export type DetailOptions = {
  t: Strings;
  locale: string;
  sessions: () => SessionIndex;
  load: () => Promise<BeadDetail>;
  openSession: (id: string) => Promise<void>;
  openBead: (id: string) => void;
};

const section = (title: string): HTMLElement => {
  const node = el('div', 'bd-section');
  node.append(el('h3', undefined, title));
  return node;
};

export const sessionLine = (t: Strings, index: SessionIndex, bead: BeadSummary): HTMLElement | null => {
  if (bead.sessionId === null) {
    if (bead.assignee === null || bead.column === 'done') return null;
    const line = el('div', 'bd-session');
    line.append(el('span', 'bd-dot'), el('span', undefined, t.session.human(bead.assignee)));
    return line;
  }
  const state = stateOf(index, bead.sessionId);
  const line = el('div', 'bd-session');
  const dot = el('span', `bd-dot is-${tone(state)}${state === 'running' ? ' is-pulse' : ''}`);
  line.append(dot, el('span', undefined, t.session[state]));
  const running = bead.workers.filter((w) => stateOf(index, w) === 'running').length;
  if (running > 0) line.append(el('span', 'bd-chip', t.workersRunning(running)));
  return line;
};

export const openDetail = (summary: BeadSummary, options: DetailOptions): (() => void) => {
  const { t } = options;
  const backdrop = el('div', 'bd-backdrop');
  const sheet = el('div', 'bd-sheet');
  sheet.tabIndex = -1;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-label', summary.title);
  backdrop.append(sheet);

  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') close();
  };
  const close = (): void => {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
  };
  document.addEventListener('keydown', onKey);
  backdrop.addEventListener('click', (e) => e.target === backdrop && close());

  const head = el('div', 'bd-sheet-head');
  const closeButton = el('button', 'bd-close', '×');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', t.close);
  closeButton.addEventListener('click', close);
  head.append(el('h2', 'bd-sheet-title', summary.title), closeButton);
  const notice = el('div');
  const body = el('div', 'bd-section');
  sheet.append(head, notice, body);
  document.body.append(backdrop);
  sheet.focus();

  const fail = (e: unknown): void => {
    notice.replaceChildren();
    mountBanner(notice, { tone: 'error', title: t.loadFailed, body: e instanceof Error ? e.message : String(e) });
  };
  const open = (id: string): void => {
    options.openSession(id).catch(fail);
  };

  const depList = (title: string, deps: Dependency[]): HTMLElement | null => {
    if (deps.length === 0) return null;
    const part = section(title);
    for (const dep of deps) {
      const row = el('div', 'bd-dep');
      const link = el('button', 'bd-link bd-id', dep.id);
      link.type = 'button';
      link.addEventListener('click', () => {
        close();
        options.openBead(dep.id);
      });
      row.append(link, el('span', undefined, dep.title ?? ''), el('span', 'bd-chip', dep.status ?? dep.type));
      part.append(row);
    }
    return part;
  };

  const draw = (bead: BeadSummary | BeadDetail): void => {
    const index = options.sessions();
    body.replaceChildren();

    const tags = el('div', 'bd-row');
    mountBadge(tags, { label: t.columns[bead.column], tone: 'primary' });
    if (bead.human) mountBadge(tags, { label: t.decision, tone: 'warning' });
    tags.append(el('span', 'bd-id bd-chip', bead.id));
    if (bead.priority !== null) tags.append(el('span', 'bd-chip', `P${bead.priority}`));
    if (bead.type !== '') tags.append(el('span', 'bd-chip', bead.type));
    for (const label of bead.labels) tags.append(el('span', 'bd-chip', label));
    body.append(tags);

    const session = sessionLine(t, index, bead);
    if (session !== null || bead.sessionId !== null) {
      const row = el('div', 'bd-row');
      if (session !== null) row.append(session);
      const sessionId = bead.sessionId;
      if (sessionId !== null) mountButton(row, { label: t.openSession, size: 'sm', onClick: () => open(sessionId) });
      body.append(row);
    }

    if (bead.workers.length > 0) {
      const part = section(t.workers);
      for (const worker of bead.workers) {
        const state = stateOf(index, worker);
        const row = el('div', 'bd-worker');
        row.append(el('span', `bd-dot is-${tone(state)}`));
        const record = index.byId.get(worker);
        row.append(el('span', undefined, record?.title ?? worker));
        row.append(el('span', 'bd-chip', t.session[state]));
        mountButton(row, { label: t.openSession, size: 'xs', variant: 'outline', onClick: () => open(worker) });
        part.append(row);
      }
      body.append(part);
    }

    if (bead.next !== null) {
      const part = section(t.next);
      part.append(el('p', 'bd-text', bead.next));
      body.append(part);
    }

    if (!('description' in bead)) {
      const wait = el('div', 'bd-center');
      mountSpinner(wait, { size: 'sm' });
      body.append(wait);
      return;
    }

    if (bead.closeReason !== null) {
      const part = section(t.closeReason);
      part.append(el('p', 'bd-text', bead.closeReason));
      body.append(part);
    }
    if (bead.description !== '') {
      const part = section(t.description);
      part.append(el('p', 'bd-text', bead.description));
      body.append(part);
    }
    if (bead.notes !== '') {
      const part = section(t.notes);
      part.append(el('p', 'bd-text', bead.notes));
      body.append(part);
    }
    for (const part of [depList(t.dependsOn, bead.dependsOn), depList(t.dependents, bead.dependents)]) if (part !== null) body.append(part);

    const comments = section(t.comments);
    if (bead.comments.length === 0) comments.append(el('p', 'bd-next', t.noComments));
    for (const comment of bead.comments.slice(0, MAX_COMMENTS)) {
      const item = el('div', 'bd-comment');
      const at = new Date(comment.createdAt);
      const when = Number.isNaN(at.getTime()) ? comment.createdAt : at.toLocaleString(options.locale, { dateStyle: 'medium', timeStyle: 'short' });
      item.append(el('div', 'bd-comment-head', `${comment.author} · ${when}`), el('p', 'bd-text', comment.text));
      comments.append(item);
    }
    body.append(comments);
  };

  draw(summary);
  options
    .load()
    .then((bead) => backdrop.isConnected && draw(bead))
    .catch((e: unknown) => backdrop.isConnected && fail(e));
  return close;
};
