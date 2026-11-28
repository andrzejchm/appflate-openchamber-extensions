import { connectHost, HostRequestError, type GuestProject, type GuestSessionRecord, type HostReadyContext } from '@openchamber/sdk';
import { applyHostReady, mountBanner, mountEmpty, mountSearchField, mountSelect, mountSpinner, mountSwitch, mountTabs } from '@openchamber/sdk/ui';
import { COLUMNS, type BeadDetail, type CommentResponse, type DelegateResponse, type BeadSummary, type BoardResponse, type ChangedEvent, type Column, type Store } from '../shared.ts';
import { openDetail, sessionLine } from './detail.ts';
import { age, el, staleDays, TONES, type Tone } from './dom.ts';
import { stringsFor, type Strings } from './i18n.ts';
import { indexSessions, stateOf, type SessionIndex } from './sessions.ts';
import { injectStyles } from './styles.ts';

const ALL = 'all';
const VERSION_CHECK_MS = 4 * 60_000;
const ALWAYS_SHOWN: Column[] = ['ready', 'waiting', 'in_progress', 'blocked', 'done'];
const FOCUS_KEY = 'beads.focus';
const PROJECT_KEY = 'beads.project';
const VISIT_KEY = 'beads.visit';
const OPENED_KEY = 'beads.opened';
// Away for longer than this and the next look counts as a new visit; frames reload on every session switch.
const VISIT_GAP_MS = 15 * 60_000;
const HEARTBEAT_MS = 60_000;

type Visit = { baseline: string | null; seen: string };

type Lane = { id: string; label: string; tone: Tone; items: Item[] };

const host = connectHost();

type Item = { store: Store; bead: BeadSummary };

const state = {
  t: stringsFor('en') as Strings,
  locale: 'en',
  phone: false,
  directory: null as string | null,
  projects: [] as GuestProject[],
  stores: null as Store[] | null,
  fatal: null as string | null,
  labels: new Map<string, string>(),
  selection: null as string | null,
  boards: new Map<string, BoardResponse>(),
  loading: new Set<string>(),
  errors: new Map<string, string>(),
  sessionLists: new Map<string, GuestSessionRecord[]>(),
  sessionUnsubs: new Map<string, () => void>(),
  sessionIndex: indexSessions([]) as SessionIndex,
  query: '',
  doneOpen: false,
  tab: 'in_progress' as string,
  focus: true,
  tabChosen: false,
  updatedAt: null as Date | null,
  visit: null as Visit | null,
  opened: {} as Record<string, string>,
  onlyChanged: false,
  badge: -1,
};

const beadKey = (store: Store, bead: BeadSummary): string => `${store.store}|${bead.id}`;

const isChanged = (store: Store, bead: BeadSummary): boolean => {
  const baseline = state.visit?.baseline ?? null;
  if (baseline === null || bead.activityAt === null || bead.activityAt <= baseline) return false;
  const opened = state.opened[beadKey(store, bead)];
  return opened === undefined || opened < bead.activityAt;
};

const sessionsLoaded = (): boolean => state.sessionUnsubs.size > 0 && state.sessionLists.size >= state.sessionUnsubs.size;

// In progress with its session archived or gone: nobody is working it, so it needs the user's eye.
const orphaned = (bead: BeadSummary): boolean => {
  if (bead.column !== 'in_progress' || bead.sessionId === null || !sessionsLoaded()) return false;
  const s = stateOf(state.sessionIndex, bead.sessionId);
  return s === 'archived' || s === 'unknown';
};

const waitsOnYou = (bead: BeadSummary): boolean =>
  bead.column !== 'done' &&
  (bead.human || (bead.sessionId !== null && stateOf(state.sessionIndex, bead.sessionId) === 'waiting') || orphaned(bead));

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const call = async <T>(method: 'GET' | 'POST', path: string, extra: { query?: Record<string, string>; body?: unknown } = {}): Promise<T> => {
  const res = await host.serviceRequest({
    method,
    path,
    ...(extra.query !== undefined ? { query: extra.query } : {}),
    ...(extra.body !== undefined ? { body: JSON.stringify(extra.body) } : {}),
  });
  let json: unknown = null;
  try {
    json = JSON.parse(res.body);
  } catch {
    json = null;
  }
  if (res.status !== 200) {
    const text = (json as { message?: unknown } | null)?.message;
    throw new Error(typeof text === 'string' ? text : `Service answered ${res.status}`);
  }
  return json as T;
};

const displayed = (): Store[] => {
  const stores = state.stores ?? [];
  return state.selection === ALL ? stores : stores.filter((s) => s.store === state.selection);
};

const labelFor = (store: Store): string => {
  const parent = store.store.replace(/\/\.beads\/?$/, '');
  const project = state.projects.find((p) => p.directory === parent) ?? state.projects.find((p) => store.directories.includes(p.directory));
  return project?.name ?? parent.split('/').pop() ?? store.prefix;
};

const mount = (root: Element): void => {
  injectStyles();
  const app = el('div', 'bd');
  const toolbar = el('div', 'bd-toolbar');
  const projectSlot = el('div', 'bd-project');
  const searchSlot = el('div', 'bd-search');
  const focusSlot = el('div', 'bd-focus');
  const updated = el('span', 'bd-updated');
  toolbar.append(projectSlot, searchSlot, focusSlot, updated);
  const tabsSlot = el('div', 'bd-tabs');
  const notice = el('div');
  const changedBar = el('div', 'bd-changed');
  const changedText = el('span');
  const changedToggle = el('button', 'bd-toggle');
  changedToggle.type = 'button';
  changedToggle.addEventListener('click', () => {
    state.onlyChanged = !state.onlyChanged;
    state.tabChosen = false;
    render();
  });
  changedBar.append(el('span', 'bd-new-dot'), changedText, changedToggle);
  changedBar.hidden = true;
  const board = el('div', 'bd-board');
  app.append(toolbar, tabsSlot, notice, changedBar, board);
  root.append(app);

  const projectSelect = mountSelect(projectSlot, {
    value: ALL,
    options: [],
    searchable: true,
    onChange: (id) => {
      state.selection = id;
      projectSelect.update({ value: id });
      void host.storage.set(PROJECT_KEY, id).catch(() => undefined);
      void ensureBoards();
      render();
    },
  });
  const search = mountSearchField(searchSlot, {
    value: '',
    placeholder: state.t.search,
    onChange: (value) => {
      state.query = value;
      search.update({ value });
      render();
    },
  });
  const tabs = mountTabs(tabsSlot, {
    items: [],
    activeId: state.tab,
    onChange: (id) => {
      state.tab = id;
      state.tabChosen = true;
      render();
    },
  });

  const focusSwitch = mountSwitch(focusSlot, {
    label: state.t.focus,
    checked: state.focus,
    onChange: (checked) => {
      state.focus = checked;
      state.tabChosen = false;
      focusSwitch.update({ checked });
      // The frame has no origin of its own, so localStorage is off; host storage keeps the choice.
      void host.storage.set(FOCUS_KEY, checked).catch(() => undefined);
      render();
    },
  });

  void host.storage
    .get(FOCUS_KEY)
    .then((stored) => {
      if (typeof stored !== 'boolean' || stored === state.focus) return;
      state.focus = stored;
      focusSwitch.update({ checked: stored });
      render();
    })
    .catch(() => undefined);

  const storedProject: Promise<string | null> = host.storage
    .get(PROJECT_KEY)
    .then((v) => (typeof v === 'string' ? v : null))
    .catch(() => null);

  const saveOpened = (): void => {
    const baseline = state.visit?.baseline ?? null;
    // Only beads changed after the baseline need remembering; older entries can never matter again.
    if (baseline !== null) for (const [key, at] of Object.entries(state.opened)) if (at <= baseline) delete state.opened[key];
    void host.storage.set(OPENED_KEY, state.opened).catch(() => undefined);
  };

  let visitReady = false;
  const touchVisit = (): void => {
    if (!visitReady) return;
    const now = new Date().toISOString();
    const last = state.visit;
    const fresh = last === null || Date.now() - Date.parse(last.seen) > VISIT_GAP_MS;
    state.visit = { baseline: fresh ? (last?.seen ?? null) : last.baseline, seen: now };
    void host.storage.set(VISIT_KEY, state.visit).catch(() => undefined);
    if (fresh) {
      saveOpened();
      render();
    }
  };
  void Promise.all([host.storage.get(VISIT_KEY).catch(() => undefined), host.storage.get(OPENED_KEY).catch(() => undefined)]).then(([visit, opened]) => {
    const v = visit as Partial<Visit> | undefined;
    if (v !== undefined && v !== null && typeof v.seen === 'string') state.visit = { baseline: typeof v.baseline === 'string' ? v.baseline : null, seen: v.seen };
    if (opened !== null && typeof opened === 'object') state.opened = opened as Record<string, string>;
    visitReady = true;
    touchVisit();
    render();
  });

  const updateBadge = (): void => {
    let count = 0;
    for (const loaded of state.boards.values()) for (const bead of loaded.beads) if (waitsOnYou(bead)) count += 1;
    if (count === state.badge) return;
    state.badge = count;
    void host.setBadge(count === 0 ? null : count).catch(() => undefined);
  };

  let closeDetail: (() => void) | null = null;
  const showBead = (item: Item): void => {
    closeDetail?.();
    if (item.bead.activityAt !== null && isChanged(item.store, item.bead)) {
      state.opened[beadKey(item.store, item.bead)] = item.bead.activityAt;
      saveOpened();
      render();
    }
    closeDetail = openDetail(item.bead, {
      t: state.t,
      locale: state.locale,
      sessions: () => state.sessionIndex,
      load: () => call<{ bead: BeadDetail }>('GET', '/bead', { query: { store: item.store.store, id: item.bead.id } }).then((r) => r.bead),
      openSession: (id) => host.openSession(id),
      copy: (text) => host.writeClipboard(text),
      addComment: (text, notify) =>
        call<CommentResponse>('POST', '/comment', { body: { store: item.store.store, id: item.bead.id, text, notify } }),
      delegate: () => call<DelegateResponse>('POST', '/delegate', { body: { store: item.store.store, id: item.bead.id } }),
      openUrl: (href) => host.openUrl(href),
      beadTitle: (id) => items().find((i) => i.bead.id === id)?.bead.title ?? null,
      openBead: (id) => {
        const found = items().find((i) => i.bead.id === id);
        if (found !== undefined) showBead(found);
      },
    });
  };

  const items = (): Item[] => {
    const out: Item[] = [];
    for (const store of displayed()) for (const bead of state.boards.get(store.store)?.beads ?? []) out.push({ store, bead });
    return out;
  };

  const visible = (): Item[] => {
    const query = state.query.trim().toLowerCase();
    const base = state.onlyChanged ? items().filter((i) => isChanged(i.store, i.bead)) : items();
    if (query === '') return base;
    return base.filter(({ bead }) =>
      [bead.id, bead.title, bead.next ?? '', bead.assignee ?? '', ...bead.labels].some((field) => field.toLowerCase().includes(query)),
    );
  };

  const card = (item: Item, showStore: boolean): HTMLElement => {
    const { bead } = item;
    const changed = isChanged(item.store, bead);
    const node = el('button', `bd-card tone-${waitsOnYou(bead) ? 'warning' : TONES[bead.column]}${changed ? ' is-changed' : ''}`);
    node.type = 'button';
    node.addEventListener('click', () => showBead(item));
    const meta = el('div', 'bd-meta');
    if (changed) meta.append(el('span', 'bd-new-dot'));
    meta.append(el('span', 'bd-id', bead.id));
    if (bead.priority !== null) meta.append(el('span', bead.priority <= 1 ? `bd-prio is-p${bead.priority}` : undefined, `P${bead.priority}`));
    if (bead.type !== '') meta.append(el('span', undefined, bead.type));
    if (showStore) meta.append(el('span', 'bd-chip', state.labels.get(item.store.store) ?? item.store.prefix));
    if (bead.human && bead.column !== 'done') meta.append(el('span', 'bd-chip is-decision', state.t.decision));
    if (bead.blocks.length > 0) meta.append(el('span', 'bd-chip is-blocking', state.t.blocksCount(bead.blocks.length)));
    if (bead.children !== null) meta.append(el('span', `bd-chip${bead.children.done === bead.children.total ? ' is-complete' : ''}`, state.t.children(bead.children.done, bead.children.total)));
    const stale = staleDays(bead.column, bead.updatedAt);
    if (stale !== null) meta.append(el('span', 'bd-chip is-stale', state.t.stale(stale)));
    meta.append(el('span', undefined, age(bead.column === 'done' ? bead.closedAt : bead.updatedAt)));
    node.append(meta, el('div', 'bd-title', bead.title));
    if (bead.column !== 'done') {
      const session = sessionLine(state.t, state.sessionIndex, bead);
      if (session !== null) node.append(session);
      if (bead.waitingOn.length > 0) node.append(el('div', 'bd-waits', state.t.waitsOnLine(bead.waitingOn.join(', '))));
      if (bead.next !== null) node.append(el('div', 'bd-next', `${state.t.next}: ${bead.next}`));
    }
    return node;
  };

  // Session snapshots arrive on every tool call; redraw only when a state shown on a card changed.
  let sessionKey = '';
  const renderIfSessionsChanged = (): void => {
    const parts: string[] = [];
    for (const { bead } of items()) {
      if (bead.column === 'done') continue;
      for (const id of bead.sessionId === null ? bead.workers : [bead.sessionId, ...bead.workers]) parts.push(`${id}:${stateOf(state.sessionIndex, id)}`);
    }
    const key = parts.join(',');
    if (key === sessionKey) return;
    sessionKey = key;
    render();
  };

  const olderDone = (): number => displayed().reduce((sum, s) => sum + (state.boards.get(s.store)?.olderDone ?? 0), 0);

  const draw = (): void => {
    const t = state.t;
    const stores = state.stores;
    projectSelect.update({
      value: state.selection ?? ALL,
      options: [{ id: ALL, label: t.allProjects }, ...(stores ?? []).map((s) => ({ id: s.store, label: state.labels.get(s.store) ?? s.prefix, ...(s.prefix !== '' ? { hint: s.prefix } : {}) }))],
    });
    updated.textContent = state.updatedAt === null ? '' : `${t.updated} ${state.updatedAt.toLocaleTimeString(state.locale, { hour: '2-digit', minute: '2-digit' })}`;

    notice.replaceChildren();
    if (state.fatal !== null) {
      mountBanner(notice, { tone: 'error', title: t.loadFailed, body: state.fatal, action: { label: t.retry, onClick: () => void refreshStores() } });
    }
    const errors = displayed().filter((s) => state.errors.has(s.store));
    for (const store of errors) {
      mountBanner(notice, {
        tone: 'error',
        title: `${t.loadFailed}: ${state.labels.get(store.store) ?? store.prefix}`,
        body: state.errors.get(store.store),
        action: { label: t.retry, onClick: () => void loadBoard(store.store) },
      });
    }

    const changedCount = items().filter((i) => isChanged(i.store, i.bead)).length;
    if (changedCount === 0 && state.onlyChanged) state.onlyChanged = false;
    changedBar.hidden = changedCount === 0;
    changedText.textContent = t.changedCount(changedCount);
    changedToggle.textContent = state.onlyChanged ? t.showEverything : t.onlyChanged;
    updateBadge();

    const scroll = { left: board.scrollLeft, top: board.scrollTop, lists: new Map<string, number>() };
    for (const list of board.querySelectorAll<HTMLElement>('[data-column] .bd-cards')) {
      scroll.lists.set(list.closest<HTMLElement>('[data-column]')?.dataset.column ?? '', list.scrollTop);
    }
    const restore = (): void => {
      board.scrollLeft = scroll.left;
      board.scrollTop = scroll.top;
      for (const list of board.querySelectorAll<HTMLElement>('[data-column] .bd-cards')) {
        list.scrollTop = scroll.lists.get(list.closest<HTMLElement>('[data-column]')?.dataset.column ?? '') ?? 0;
      }
    };

    board.replaceChildren();
    if (stores === null) {
      const center = el('div', 'bd-center');
      mountSpinner(center, { label: t.loading });
      board.append(center);
      tabsSlot.hidden = true;
      return;
    }
    if (stores.length === 0) {
      mountEmpty(board, { title: t.noStores, body: t.noStoresBody });
      tabsSlot.hidden = true;
      return;
    }
    const pending = displayed().some((s) => !state.boards.has(s.store) && !state.errors.has(s.store));
    if (pending && items().length === 0) {
      const center = el('div', 'bd-center');
      mountSpinner(center, { label: t.loading });
      board.append(center);
      tabsSlot.hidden = true;
      return;
    }

    const groups = new Map<Column, Item[]>(COLUMNS.map((c) => [c, []]));
    const forYou: Item[] = [];
    for (const item of visible()) {
      const { bead } = item;
      if (state.focus && waitsOnYou(bead)) forYou.push(item);
      else groups.get(bead.column)?.push(item);
    }
    // Each store arrives sorted; across stores the order has to be made again.
    if (state.selection === ALL) {
      const order = (x: Item, y: Item): number =>
        x.bead.column === 'done' && y.bead.column === 'done'
          ? (y.bead.closedAt ?? '').localeCompare(x.bead.closedAt ?? '')
          : (x.bead.priority ?? 9) - (y.bead.priority ?? 9) ||
            y.bead.blocks.length - x.bead.blocks.length ||
            (y.bead.updatedAt ?? '').localeCompare(x.bead.updatedAt ?? '');
      forYou.sort(order);
      for (const list of groups.values()) list.sort(order);
    }
    const lanes: Lane[] = state.focus
      ? [
          { id: 'you', label: t.focusYou, tone: 'warning', items: forYou },
          { id: 'blocked', label: t.columns.blocked, tone: 'error', items: groups.get('blocked') ?? [] },
          { id: 'ready', label: t.focusReady, tone: 'success', items: groups.get('ready') ?? [] },
        ]
      : COLUMNS.filter((c) => ALWAYS_SHOWN.includes(c) || (groups.get(c)?.length ?? 0) > 0).map((c) => ({ id: c, label: t.columns[c], tone: TONES[c], items: groups.get(c) ?? [] }));
    const showStore = state.selection === ALL;

    if (state.phone) {
      tabsSlot.hidden = false;
      if (!state.tabChosen || !lanes.some((l) => l.id === state.tab)) {
        const order = state.focus ? ['you', 'blocked', 'ready'] : ['in_progress', 'blocked', 'ready', 'waiting'];
        state.tab = order.find((id) => (lanes.find((l) => l.id === id)?.items.length ?? 0) > 0) ?? order[0];
      }
      tabs.update({ activeId: state.tab, items: lanes.map((l) => ({ id: l.id, label: l.label, count: l.items.length })) });
      const lane = lanes.find((l) => l.id === state.tab);
      const list = el('div', `bd-single tone-${lane?.tone ?? 'muted'}`);
      const chosen = lane?.items ?? [];
      if (chosen.length === 0) list.append(el('div', 'bd-none', t.empty));
      for (const item of chosen) list.append(card(item, showStore));
      if (state.tab === 'done' && olderDone() > 0) list.append(el('div', 'bd-more', t.olderDone(olderDone())));
      board.append(list);
      restore();
      return;
    }

    tabsSlot.hidden = true;
    const row = el('div', state.focus ? 'bd-columns is-focus' : 'bd-columns');
    for (const lane of lanes) {
      const list = lane.items;
      const collapsed = lane.id === 'done' && !state.doneOpen;
      const section = el('section', `bd-column tone-${lane.tone}${collapsed ? ' is-collapsed' : ''}`);
      section.dataset.column = lane.id;
      const head = el('div', 'bd-column-head');
      const name = el('span', 'bd-column-name');
      name.append(el('span', 'bd-swatch'), el('span', undefined, lane.label), el('span', 'bd-count', String(list.length)));
      head.append(name);
      if (lane.id === 'done') {
        const toggle = el('button', 'bd-toggle', collapsed ? t.show : t.hide);
        toggle.type = 'button';
        toggle.addEventListener('click', () => {
          state.doneOpen = !state.doneOpen;
          render();
        });
        head.append(toggle);
      }
      section.append(head);
      if (!collapsed) {
        const cards = el('div', 'bd-cards');
        if (list.length === 0) cards.append(el('div', 'bd-none', t.empty));
        for (const item of list) cards.append(card(item, showStore));
        if (lane.id === 'done' && olderDone() > 0) cards.append(el('div', 'bd-more', t.olderDone(olderDone())));
        section.append(cards);
      }
      row.append(section);
    }
    board.append(row);
    restore();
  };

  // A failure while drawing must show up, not leave the previous spinner in place.
  const render = (): void => {
    try {
      draw();
    } catch (e) {
      board.replaceChildren();
      mountBanner(board, { tone: 'error', title: state.t.loadFailed, body: message(e) });
    }
  };

  const loadBoard = async (store: string): Promise<void> => {
    if (state.loading.has(store)) return;
    state.loading.add(store);
    try {
      let next: BoardResponse;
      try {
        next = await call<BoardResponse>('GET', '/board', { query: { store } });
      } catch (e) {
        // A slow first export keeps running in the service, so a second ask usually gets the cached result.
        if (!(e instanceof HostRequestError && e.code === 'HOST_TIMEOUT')) throw e;
        next = await call<BoardResponse>('GET', '/board', { query: { store } });
      }
      state.boards.set(store, next);
      state.errors.delete(store);
      state.updatedAt = new Date();
    } catch (e) {
      state.errors.set(store, message(e));
    } finally {
      state.loading.delete(store);
      render();
    }
  };

  // The service runs at most three bd processes, so asking for more at once only queues them toward the host's 20 s timeout.
  const ensureBoards = async (): Promise<void> => {
    const todo = displayed().filter((s) => !state.boards.has(s.store)).map((s) => s.store);
    const worker = async (): Promise<void> => {
      for (let store = todo.shift(); store !== undefined; store = todo.shift()) await loadBoard(store);
    };
    await Promise.all([worker(), worker(), worker()]);
  };

  const checkVersions = async (): Promise<void> => {
    if (state.stores === null) return;
    try {
      const { versions } = await call<{ versions: Record<string, string> }>('GET', '/versions');
      for (const store of displayed()) {
        const loaded = state.boards.get(store.store);
        if (loaded === undefined || versions[store.store] === undefined || versions[store.store] !== loaded.version) void loadBoard(store.store);
      }
    } catch {
      // The service may have restarted and lost its store list; listing again re-registers the watchers.
      await refreshStores();
    }
  };

  const syncSessions = (): void => {
    const wanted = new Set<string>();
    for (const store of state.stores ?? []) {
      for (const project of state.projects) if (store.directories.includes(project.directory)) wanted.add(project.id);
    }
    for (const [id, stop] of state.sessionUnsubs) {
      if (wanted.has(id)) continue;
      stop();
      state.sessionUnsubs.delete(id);
      state.sessionLists.delete(id);
    }
    for (const id of wanted) {
      if (state.sessionUnsubs.has(id)) continue;
      state.sessionUnsubs.set(id, () => undefined);
      host
        .onSessions(id, (snapshot) => {
          state.sessionLists.set(id, snapshot.sessions);
          state.sessionIndex = indexSessions(state.sessionLists.values());
          renderIfSessionsChanged();
        })
        .then((stop) => {
          if (state.sessionUnsubs.has(id)) state.sessionUnsubs.set(id, stop);
          else stop();
        })
        .catch(() => state.sessionUnsubs.delete(id));
    }
  };

  const refreshStores = async (): Promise<void> => {
    try {
      state.fatal = null;
      const { stores } = await call<{ stores: Store[] }>('POST', '/stores', { body: { directories: state.projects.map((p) => p.directory) } });
      state.stores = stores;
      state.labels = new Map(stores.map((s) => [s.store, labelFor(s)]));
      if (state.selection === null || (state.selection !== ALL && !stores.some((s) => s.store === state.selection))) {
        const remembered = await storedProject;
        if (remembered !== null && (remembered === ALL || stores.some((s) => s.store === remembered))) state.selection = remembered;
      }
      if (state.selection === null || (state.selection !== ALL && !stores.some((s) => s.store === state.selection))) {
        const current = stores.find((s) => state.directory !== null && s.directories.includes(state.directory));
        state.selection = current?.store ?? ALL;
      }
      syncSessions();
      render();
      await ensureBoards();
    } catch (e) {
      state.stores = [];
      state.fatal = message(e);
      render();
    }
  };

  host.onServiceEvent(({ topic, data }) => {
    if (topic !== 'changed') return;
    const { store, version } = data as ChangedEvent;
    const loaded = state.boards.get(store);
    if (loaded !== undefined && loaded.version === version) return;
    if (displayed().some((s) => s.store === store)) void loadBoard(store);
    else state.boards.delete(store);
  });

  let projectKey = '';
  void host
    .onProjects((snapshot) => {
      if (snapshot.state === 'loading' && snapshot.projects.length === 0) return;
      state.projects = snapshot.projects;
      const key = snapshot.projects.map((p) => p.directory).sort().join('\n');
      if (key === projectKey) return;
      projectKey = key;
      void refreshStores();
    })
    .catch((e: unknown) => {
      state.stores = [];
      state.fatal = message(e);
      render();
    });

  setInterval(() => {
    if (document.visibilityState === 'visible') void checkVersions();
  }, VERSION_CHECK_MS);
  setInterval(() => {
    if (document.visibilityState === 'visible') touchVisit();
  }, HEARTBEAT_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    touchVisit();
    void checkVersions();
  });

  rerender = () => {
    search.update({ placeholder: state.t.search });
    focusSwitch.update({ label: state.t.focus });
    render();
  };
  render();
};

let rerender: (() => void) | null = null;

host.onReady((ctx: HostReadyContext) => {
  applyHostReady(ctx, document.documentElement);
  const phone = ctx.device?.formFactor === 'phone';
  const locale = ctx.locale || 'en';
  const changed = phone !== state.phone || locale !== state.locale;
  state.phone = phone;
  state.locale = locale;
  state.t = stringsFor(locale);
  state.directory = ctx.directory;
  if (rerender === null) {
    const root = document.querySelector('#root');
    if (root !== null) mount(root);
  } else if (changed) rerender();
});
