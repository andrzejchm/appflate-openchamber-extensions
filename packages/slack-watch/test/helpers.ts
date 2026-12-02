import type { Deps } from '../src/service/watch.ts';
import type { Slack } from '../src/service/slack.ts';
import type { Store } from '../src/service/store.ts';
import type { Checkpoint, Conversation, Found, SlackUser } from '../src/service/types.ts';

export const NOW = Date.parse('2026-12-02T10:00:00Z');
export const nowSeconds = NOW / 1000;
export const ts = (secondsAgo: number): string => (nowSeconds - secondsAgo).toFixed(6);

export const conversations: Conversation[] = [
  { id: 'C1', name: 'dev', dm: false, mpim: false, userId: null },
  { id: 'D1', name: 'D1', dm: true, mpim: false, userId: 'U2' },
  { id: 'G1', name: 'ann, bob', dm: false, mpim: true, userId: null },
];

export const people: Record<string, SlackUser> = {
  U1: { id: 'U1', name: 'Me', bot: false },
  U2: { id: 'U2', name: 'Ann', bot: false },
  U3: { id: 'U3', name: 'Bob', bot: false },
  B1: { id: 'B1', name: 'Deploy bot', bot: true },
};

export const match = (secondsAgo: number, over: Partial<Found> = {}): Found => ({
  ts: ts(secondsAgo),
  channelId: 'C1',
  channelName: 'dev',
  userId: 'U2',
  username: null,
  bot: false,
  permalink: `https://acme.slack.com/archives/C1/p${Math.round(secondsAgo)}`,
  text: `hello ${secondsAgo}`,
  ...over,
});

export type FakeSlack = Slack & { calls: string[]; pages: Found[][] };

export const fakeSlack = (pages: Found[][], members: Conversation[] = conversations): FakeSlack => {
  const calls: string[] = [];
  const slack = {
    calls,
    pages,
    authTest: async () => { calls.push('auth'); return { userId: 'U1', teamId: 'T1', team: 'Acme' }; },
    memberConversations: async () => { calls.push('members'); return new Map(members.map((c) => [c.id, c])); },
    user: async (id: string) => people[id] ?? { id, name: id, bot: false },
    searchPage: async (_day: string, page: number) => { calls.push(`search:${page}`); return { matches: pages[page - 1] ?? [], pages: pages.length || 1 }; },
  };
  return slack as unknown as FakeSlack;
};

export const memoryStore = (): Store & { checkpoints: Map<string, Checkpoint>; deliveries: Array<{ file: string; payload: any }> } => {
  const checkpoints = new Map<string, Checkpoint>();
  const deliveries: Array<{ file: string; payload: any }> = [];
  return {
    checkpoints,
    deliveries,
    readCheckpoint: (key) => checkpoints.get(key) ?? null,
    writeCheckpoint: (key, checkpoint) => { checkpoints.set(key, checkpoint); },
    writeDelivery: (payload) => {
      const file = `/data/deliveries/d${deliveries.length}.json`;
      deliveries.push({ file, payload });
      return file;
    },
  };
};

export const deps = (slack: FakeSlack, store = memoryStore(), clock: { now: number } = { now: NOW }): Deps & { store: ReturnType<typeof memoryStore>; clock: { now: number } } => ({
  slack: async () => slack,
  store,
  now: () => clock.now,
  timezone: 'UTC',
  log: () => {},
  clock,
});
