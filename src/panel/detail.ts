import { mountBanner, mountButton, mountSpinner, mountSwitch } from '@openchamber/sdk/ui';
import type { BeadDetail, BeadSummary, Comment, CommentResponse, DelegateResponse, Dependency } from '../shared.ts';
import { age, el, staleDays, TONES } from './dom.ts';
import type { Strings } from './i18n.ts';
import { renderMarkdown, type RenderOptions } from './markdown.ts';
import { stateOf, tone, type SessionIndex } from './sessions.ts';

const MAX_COMMENTS = 40;
const LONG_COMMENT = 700;
const AGENT_AUTHOR = /^opencode:(ses_[A-Za-z0-9]{16,})$/;

export type DetailOptions = {
  t: Strings;
  locale: string;
  sessions: () => SessionIndex;
  load: () => Promise<BeadDetail>;
  openSession: (id: string) => Promise<void>;
  openBead: (id: string) => void;
  openUrl: (href: string) => Promise<void>;
  beadTitle: (id: string) => string | null;
  copy: (text: string) => Promise<void>;
  addComment: (text: string, notify: boolean) => Promise<CommentResponse>;
  delegate: () => Promise<DelegateResponse>;
};

const section = (title: string, count?: number): HTMLElement => {
  const node = el('section', 'bd-section');
  const head = el('h3', undefined, title);
  if (count !== undefined) head.append(el('span', 'bd-count', String(count)));
  node.append(head);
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

  const notice = el('div');
  const body = el('div', 'bd-sheet-body');
  sheet.append(notice, body);
  document.body.append(backdrop);
  sheet.focus();

  const fail = (e: unknown): void => {
    notice.replaceChildren();
    mountBanner(notice, { tone: 'error', title: t.loadFailed, body: e instanceof Error ? e.message : String(e) });
  };
  const open = (id: string): void => {
    options.openSession(id).catch(fail);
  };
  const goBead = (id: string): void => {
    if (options.beadTitle(id) === null) return;
    close();
    options.openBead(id);
  };

  const md = (): RenderOptions => {
    const index = options.sessions();
    return {
      isBead: (id) => options.beadTitle(id) !== null,
      beadTitle: options.beadTitle,
      openBead: goBead,
      openSession: open,
      sessionTitle: (id) => index.byId.get(id)?.title ?? null,
      openUrl: (href) => void options.openUrl(href).catch(fail),
    };
  };

  const depList = (title: string, deps: Dependency[]): HTMLElement | null => {
    if (deps.length === 0) return null;
    const part = section(title, deps.length);
    const list = el('div', 'bd-deps');
    for (const dep of deps) {
      const row = el('button', `bd-dep${dep.status === 'closed' ? ' is-closed' : ''}`);
      row.type = 'button';
      row.addEventListener('click', () => goBead(dep.id));
      row.append(el('span', `bd-status is-${dep.status ?? 'open'}`, dep.status ?? dep.type), el('span', 'bd-id', dep.id), el('span', 'bd-dep-title', dep.title ?? ''));
      list.append(row);
    }
    part.append(list);
    return part;
  };

  const comment = (c: Comment, expanded: boolean): HTMLElement => {
    const item = el('article', 'bd-comment');
    const head = el('div', 'bd-comment-head');
    const agent = c.author.match(AGENT_AUTHOR)?.[1];
    const avatar = el('span', `bd-avatar${agent !== undefined ? ' is-agent' : ''}`, agent !== undefined ? '◆' : (c.author.trim()[0] ?? '?').toUpperCase());
    head.append(avatar);
    if (agent !== undefined) {
      const who = el('button', 'bd-link bd-author', options.sessions().byId.get(agent)?.title ?? t.agent);
      who.type = 'button';
      who.title = agent;
      who.addEventListener('click', () => open(agent));
      head.append(who);
    } else head.append(el('span', 'bd-author', c.author || '—'));
    const at = new Date(c.createdAt);
    const when = el('span', 'bd-when', Number.isNaN(at.getTime()) ? c.createdAt : age(c.createdAt));
    if (!Number.isNaN(at.getTime())) when.title = at.toLocaleString(options.locale, { dateStyle: 'medium', timeStyle: 'short' });
    head.append(when);
    const text = renderMarkdown(c.text, md());
    item.append(head, text);
    if (!expanded && c.text.length > LONG_COMMENT) {
      text.classList.add('is-clamped');
      const more = el('button', 'bd-more-toggle', t.showAll);
      more.type = 'button';
      more.addEventListener('click', () => {
        const clamped = text.classList.toggle('is-clamped');
        more.textContent = clamped ? t.showAll : t.showLess;
      });
      item.append(more);
    }
    return item;
  };

  // Kept across redraws, so a board refresh never eats what the user is typing.
  const draft = { text: '', notify: true, status: '', busy: false };
  const handoff = { busy: false, sessionId: null as string | null, status: '' };

  const delegateBox = (bead: BeadSummary): HTMLElement | null => {
    if (bead.column !== 'ready' || bead.sessionId !== null || bead.human) return null;
    const box = el('div', 'bd-status-box');
    const row = el('div', 'bd-row bd-status-row');
    if (handoff.sessionId !== null) {
      const id = handoff.sessionId;
      row.append(el('span', 'bd-delegate-text', handoff.status));
      mountButton(row, { label: t.openSession, size: 'sm', onClick: () => open(id) });
    } else {
      const text = el('span', 'bd-delegate-text', handoff.status || t.nobodyOnIt);
      row.title = t.delegateHint;
      row.append(text);
      mountButton(row, {
        label: t.delegate,
        size: 'sm',
        disabled: handoff.busy,
        onClick: () => {
          if (handoff.busy) return;
          handoff.busy = true;
          draw(bead);
          options
            .delegate()
            .then((r) => {
              handoff.sessionId = r.sessionId;
              handoff.status = r.already ? t.delegatedAlready : t.delegated;
            })
            .catch((e: unknown) => {
              handoff.status = `${t.delegateFailed}: ${e instanceof Error ? e.message : String(e)}`;
            })
            .finally(() => {
              handoff.busy = false;
              if (backdrop.isConnected) draw(bead);
            });
        },
      });
    }
    box.append(row);
    return box;
  };
  const composer = (bead: BeadDetail): HTMLElement => {
    const box = el('div', 'bd-composer');
    const input = el('textarea', 'bd-input');
    input.rows = 3;
    input.placeholder = t.addComment;
    input.value = draft.text;
    input.disabled = draft.busy;
    const foot = el('div', 'bd-composer-foot');
    const live = bead.sessionId !== null && !['unknown', 'archived'].includes(stateOf(options.sessions(), bead.sessionId));
    if (live) {
      const slot = el('div');
      mountSwitch(slot, { label: t.notifySession, checked: draft.notify, onChange: (checked) => (draft.notify = checked) });
      foot.append(slot);
    }
    const status = el('span', 'bd-composer-status', draft.status);
    foot.append(status);
    const sendSlot = el('div');
    const submit = (): void => {
      const text = input.value.trim();
      if (text === '' || draft.busy) return;
      draft.busy = true;
      input.disabled = true;
      options
        .addComment(text, live && draft.notify)
        .then((r) => {
          draft.text = '';
          draft.status = r.notified ? t.commentNotified : r.notifyError !== null ? t.commentNotNotified(r.notifyError) : t.commentAdded;
          return options.load();
        })
        .then((fresh) => {
          draft.busy = false;
          if (backdrop.isConnected) draw(fresh);
        })
        .catch((e: unknown) => {
          draft.busy = false;
          input.disabled = false;
          status.textContent = `${t.commentFailed}: ${e instanceof Error ? e.message : String(e)}`;
        });
    };
    input.addEventListener('input', () => (draft.text = input.value));
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit();
    });
    mountButton(sendSlot, { label: t.send, size: 'sm', onClick: submit });
    foot.append(sendSlot);
    box.append(input, foot);
    return box;
  };

  const draw = (bead: BeadSummary | BeadDetail): void => {
    const index = options.sessions();
    body.replaceChildren();

    const head = el('header', `bd-sheet-head tone-${bead.human && bead.column !== 'done' ? 'warning' : TONES[bead.column]}`);
    const meta = el('div', 'bd-meta');
    const copy = el('button', 'bd-id bd-copy', bead.id);
    copy.type = 'button';
    copy.title = t.copyId;
    copy.addEventListener('click', () => {
      options
        .copy(bead.id)
        .then(() => {
          copy.textContent = t.copied;
          setTimeout(() => (copy.textContent = bead.id), 1200);
        })
        .catch(fail);
    });
    meta.append(el('span', 'bd-status-pill', t.columns[bead.column]), copy);
    if (bead.priority !== null) meta.append(el('span', bead.priority <= 1 ? `bd-prio is-p${bead.priority}` : undefined, `P${bead.priority}`));
    if (bead.type !== '') meta.append(el('span', undefined, bead.type));
    if (bead.children !== null) meta.append(el('span', `bd-chip${bead.children.done === bead.children.total ? ' is-complete' : ''}`, t.children(bead.children.done, bead.children.total)));
    const stale = staleDays(bead.column, bead.updatedAt);
    if (stale !== null) meta.append(el('span', 'bd-chip is-stale', t.stale(stale)));
    const closeButton = el('button', 'bd-close', '×');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', t.close);
    closeButton.addEventListener('click', close);
    const top = el('div', 'bd-sheet-top');
    top.append(meta, closeButton);
    head.append(top, el('h2', 'bd-sheet-title', bead.title));
    const chips = el('div', 'bd-row');
    if (bead.human && bead.column !== 'done') chips.append(el('span', 'bd-chip is-decision', t.decision));
    for (const label of bead.labels.filter((l) => l !== 'human')) chips.append(el('span', 'bd-chip', label));
    if (chips.childElementCount > 0) head.append(chips);
    body.append(head);

    const handoffBox = delegateBox(bead);
    if (handoffBox !== null) body.append(handoffBox);

    const session = sessionLine(t, index, bead);
    if (session !== null || bead.next !== null || bead.workers.length > 0) {
      const box = el('div', 'bd-status-box');
      if (session !== null || bead.sessionId !== null) {
        const row = el('div', 'bd-row bd-status-row');
        if (session !== null) row.append(session);
        const sessionId = bead.sessionId;
        if (sessionId !== null) mountButton(row, { label: t.openSession, size: 'sm', onClick: () => open(sessionId) });
        box.append(row);
      }
      if (bead.next !== null) {
        const next = el('div', 'bd-next-box');
        next.append(el('span', 'md-label', t.next), renderMarkdown(bead.next, md()));
        box.append(next);
      }
      if (bead.workers.length > 0) {
        const workers = el('div', 'bd-workers');
        for (const worker of bead.workers) {
          const state = stateOf(index, worker);
          const row = el('button', 'bd-worker');
          row.type = 'button';
          row.title = t.session[state];
          row.addEventListener('click', () => open(worker));
          row.append(el('span', `bd-dot is-${tone(state)}${state === 'running' ? ' is-pulse' : ''}`), el('span', 'bd-worker-title', index.byId.get(worker)?.title ?? worker));
          workers.append(row);
        }
        box.append(workers);
      }
      body.append(box);
    }

    if (!('description' in bead)) {
      const wait = el('div', 'bd-center');
      mountSpinner(wait, { size: 'sm' });
      body.append(wait);
      return;
    }

    const openFirst = (deps: Dependency[]): Dependency[] => [...deps].sort((a, b) => Number(a.status === 'closed') - Number(b.status === 'closed'));
    const of = (deps: Dependency[], type: string | null): Dependency[] =>
      openFirst(deps.filter((d) => (type === null ? d.type !== 'blocks' && d.type !== 'parent-child' : d.type === type)));
    const groups = [
      depList(t.deps.waitsOn, of(bead.dependsOn, 'blocks')),
      depList(t.deps.blocks, of(bead.dependents, 'blocks')),
      depList(t.deps.parent, of(bead.dependsOn, 'parent-child')),
    ];
    for (const part of groups) if (part !== null) body.append(part);

    if (bead.closeReason !== null) {
      const part = section(t.closeReason);
      part.append(renderMarkdown(bead.closeReason, md()));
      body.append(part);
    }
    if (bead.description !== '') {
      const part = section(t.description);
      part.append(renderMarkdown(bead.description, md()));
      body.append(part);
    }
    if (bead.notes !== '') {
      const part = section(t.notes);
      part.append(renderMarkdown(bead.notes, md()));
      body.append(part);
    }
    // Long lists such as an epic's subtasks go below the text, so the description stays near the top.
    for (const part of [
      depList(t.deps.children, of(bead.dependents, 'parent-child')),
      depList(t.deps.related, [...of(bead.dependsOn, null), ...of(bead.dependents, null)]),
    ]) {
      if (part !== null) body.append(part);
    }

    const comments = section(t.comments, bead.comments.length);
    comments.append(composer(bead));
    if (bead.comments.length === 0) comments.append(el('p', 'bd-none', t.noComments));
    const thread = el('div', 'bd-thread');
    bead.comments.slice(0, MAX_COMMENTS).forEach((c, i) => thread.append(comment(c, i === 0)));
    comments.append(thread);
    body.append(comments);
  };

  draw(summary);
  options
    .load()
    .then((bead) => backdrop.isConnected && draw(bead))
    .catch((e: unknown) => backdrop.isConnected && fail(e));
  return close;
};
