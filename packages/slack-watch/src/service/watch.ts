import { freshMessages, fitState, OVERLAP_SECONDS, pruneSeen, searchAfterDay, startCursor } from './dedupe.ts';
import { matchesChannels, conversationLabel } from './filter.ts';
import { parseConfig } from './config.ts';
import { intervalElapsed, isActive } from './schedule.ts';
import { SlackError, type Slack } from './slack.ts';
import type { Store } from './store.ts';
import { buildSummary, cleanText, mentionedUserIds } from './summary.ts';
import type { Config, Conversation, Found, Message, WaitArgs, WaitState } from './types.ts';

export const MAX_SEARCH_PAGES = 10;
const MENTION_LOOKUPS_MAX = 25;

export type Deps = {
  slack: () => Promise<Slack>;
  store: Store;
  now: () => number;
  timezone: string;
  log: (line: string) => void;
};

export type StartResult = { ok: true; state: WaitState; label: string } | { ok: false; error: string };
export type CheckOutcome = { id: string; fired: false; state?: WaitState } | { id: string; fired: true; summary: string };

const checkpointKey = (identity: { teamId: string; userId: string }): string => `${identity.teamId}:${identity.userId}`;

export const readState = (raw: unknown): WaitState | null => {
  const state = raw as Partial<WaitState> | null;
  if (state === null || typeof state !== 'object' || state.v !== 1) return null;
  if (typeof state.lastPolledAt !== 'number' || typeof state.cursor !== 'number' || typeof state.since !== 'number' || !Array.isArray(state.seen)) return null;
  return { v: 1, lastPolledAt: state.lastPolledAt, cursor: state.cursor, since: state.since, seen: state.seen.filter((ts): ts is string => typeof ts === 'string') };
};

export const startWait = async (deps: Deps, args: WaitArgs): Promise<StartResult> => {
  const parsed = parseConfig(args, deps.timezone);
  if (!parsed.ok) return parsed;
  let slack: Slack;
  let identity;
  try {
    slack = await deps.slack();
    identity = await slack.authTest(AbortSignal.timeout(8000));
  } catch (e) {
    return { ok: false, error: e instanceof SlackError && e.isAuth ? `Slack refused the token (${e.code}). Replace it in Settings → Extensions → Slack watch.` : (e instanceof Error ? e.message : String(e)) };
  }
  const nowSeconds = deps.now() / 1000;
  const saved = deps.store.readCheckpoint(checkpointKey(identity));
  const cursor = startCursor(saved?.cursor ?? null, nowSeconds);
  const since = saved === null ? nowSeconds : 0;
  const state: WaitState = { v: 1, lastPolledAt: 0, cursor, since, seen: pruneSeen(saved?.seen ?? [], cursor - OVERLAP_SECONDS) };
  return { ok: true, state, label: identity.team.slice(0, 80) };
};

const searchSince = async (slack: Slack, floor: number): Promise<{ found: Found[]; capped: boolean }> => {
  const afterDay = searchAfterDay(floor);
  const found: Found[] = [];
  for (let page = 1; page <= MAX_SEARCH_PAGES; page += 1) {
    const result = await slack.searchPage(afterDay, page);
    found.push(...result.matches);
    if (result.matches.length === 0 || page >= result.pages) return { found, capped: false };
    const oldest = Math.min(...result.matches.map((match) => Number(match.ts)));
    if (oldest <= floor) return { found, capped: false };
  }
  return { found, capped: true };
};

const describe = async (slack: Slack, config: Config, userId: string, members: Map<string, Conversation>, fresh: Found[]): Promise<Message[]> => {
  const messages: Message[] = [];
  const mentionNames = new Map<string, string>();
  let lookups = 0;
  for (const found of fresh) {
    const conversation = members.get(found.channelId);
    if (conversation === undefined) continue;
    const partner = conversation.dm && conversation.userId !== null ? (await slack.user(conversation.userId)).name : null;
    if (!matchesChannels(config.channels, conversation, partner)) continue;
    if (config.ignoreOwn && found.userId === userId) continue;
    if (config.ignoreBots && found.bot) continue;
    const author = found.userId === null ? null : await slack.user(found.userId);
    if (config.ignoreBots && author?.bot === true) continue;
    for (const id of mentionedUserIds(found.text)) {
      if (mentionNames.has(id) || lookups >= MENTION_LOOKUPS_MAX) continue;
      lookups += 1;
      mentionNames.set(id, (await slack.user(id)).name);
    }
    messages.push({
      ts: found.ts,
      at: new Date(Number(found.ts) * 1000).toISOString(),
      conversationId: conversation.id,
      conversation: conversationLabel(conversation, partner),
      dm: conversation.dm || conversation.mpim,
      authorId: found.userId,
      author: author?.name ?? found.username ?? 'bot',
      permalink: found.permalink,
      text: cleanText(found.text, mentionNames),
    });
  }
  return messages;
};

export const checkWait = async (deps: Deps, wait: { id: string; args: WaitArgs; state: unknown }): Promise<CheckOutcome> => {
  const parsed = parseConfig(wait.args, deps.timezone);
  if (!parsed.ok) return { id: wait.id, fired: false };
  const { config } = parsed;
  const now = deps.now();
  const nowSeconds = now / 1000;
  const state = readState(wait.state) ?? { v: 1 as const, lastPolledAt: 0, cursor: nowSeconds, since: nowSeconds, seen: [] };

  if (!isActive(now, config) || !intervalElapsed(now, state.lastPolledAt, config.minIntervalMs)) return { id: wait.id, fired: false };

  const slack = await deps.slack();
  const identity = await slack.authTest();
  const members = await slack.memberConversations();
  const floor = Math.max(state.cursor - OVERLAP_SECONDS, state.since);
  const { found, capped } = await searchSince(slack, floor);
  const seen = new Set(state.seen);
  const fresh = freshMessages(found.filter((match) => members.has(match.channelId)), floor, seen);
  const messages = await describe(slack, config, identity.userId, members, fresh);

  if (messages.length === 0) {
    const next: WaitState = { v: 1, lastPolledAt: now, cursor: nowSeconds, since: state.since, seen: pruneSeen(state.seen, nowSeconds - OVERLAP_SECONDS) };
    return { id: wait.id, fired: false, state: fitState(next) };
  }

  const file = deps.store.writeDelivery({ generatedAt: new Date(now).toISOString(), workspace: identity.team, userId: identity.userId, capped, count: messages.length, messages }, now, wait.id);
  deps.store.writeCheckpoint(checkpointKey(identity), { cursor: nowSeconds, seen: pruneSeen([...state.seen, ...messages.map((message) => message.ts)], nowSeconds - OVERLAP_SECONDS), updatedAt: now });
  return { id: wait.id, fired: true, summary: buildSummary(messages, file, capped) };
};
