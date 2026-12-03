import { freshMessages, fitState, OVERLAP_SECONDS, pruneSeen, searchAfterDay, startCursor } from './dedupe.ts';
import { matchesChannels, conversationLabel } from './filter.ts';
import { parseConfig } from './config.ts';
import { intervalElapsed, isActive } from './schedule.ts';
import { SlackError, type Slack } from './slack.ts';
import type { Store } from './store.ts';
import { buildSummary, channelHeader, cleanText, mentionedUserIds } from './summary.ts';
import type { TokenLookup } from './token-file.ts';
import type { Config, Found, Message, TokenRef, WaitArgs, WaitState } from './types.ts';

export const MAX_SEARCH_PAGES = 10;
const MENTION_LOOKUPS_MAX = 25;

export type Deps = {
  findToken: (directory: string | null, tokenFile: string) => Promise<TokenLookup>;
  slack: (tokenFile: string) => Promise<Slack>;
  store: Store;
  now: () => number;
  timezone: string;
  log: (line: string) => void;
};

export type StartResult = { ok: true; state: WaitState; label: string } | { ok: false; error: string };
export type CheckOutcome = { id: string; fired: false; state?: WaitState } | { id: string; fired: true; summary: string };
export type Identity = Awaited<ReturnType<Slack['authTest']>>;

const checkpointKey = (identity: { teamId: string; userId: string }): string => `${identity.teamId}:${identity.userId}`;

export const readState = (raw: unknown): WaitState | null => {
  const state = raw as Partial<WaitState> | null;
  if (state === null || typeof state !== 'object' || state.v !== 1) return null;
  if (typeof state.lastPolledAt !== 'number' || typeof state.cursor !== 'number' || typeof state.since !== 'number' || !Array.isArray(state.seen)) return null;
  const token = readTokenRef(state.token);
  return { v: 1, lastPolledAt: state.lastPolledAt, cursor: state.cursor, since: state.since, seen: state.seen.filter((ts): ts is string => typeof ts === 'string'), ...(token === null ? {} : { token }) };
};

const readTokenRef = (raw: unknown): TokenRef | null => {
  const ref = raw as Partial<TokenRef> | null;
  if (ref === null || typeof ref !== 'object') return null;
  const { file, teamId, userId, team } = ref;
  return typeof file === 'string' && typeof teamId === 'string' && typeof userId === 'string' && typeof team === 'string' ? { file, teamId, userId, team } : null;
};

// Finds the token file from the session's own folders and checks the token with auth.test. The state keeps the file's
// path and whose token it is, never the token.
export const connect = async (deps: Deps, directory: string | null, tokenFile: string): Promise<{ ok: true; slack: Slack; identity: Identity; token: TokenRef } | { ok: false; error: string }> => {
  const found = await deps.findToken(directory, tokenFile);
  if (!found.ok) return found;
  try {
    const slack = await deps.slack(found.file);
    const identity = await slack.authTest(AbortSignal.timeout(8000));
    return { ok: true, slack, identity, token: { file: found.file, teamId: identity.teamId, userId: identity.userId, team: identity.team.slice(0, 80) } };
  } catch (e) {
    return { ok: false, error: e instanceof SlackError && e.isAuth ? `Slack refused the token in ${found.file} (${e.code}). Replace it with a valid Slack user token (xoxp-…).` : (e instanceof Error ? e.message : String(e)) };
  }
};

export type Gate = { ok: true; slack: Slack; identity: Identity; token: TokenRef } | { ok: false; outcome: CheckOutcome };

// A due check reads the token file saved at start. A wait without one, or whose file now holds another user's token,
// wakes once to say so instead of failing for hours.
export const reconnect = async (deps: Deps, waitId: string, state: WaitState): Promise<Gate> => {
  const { token } = state;
  if (token === undefined) return { ok: false, outcome: { id: waitId, fired: true, summary: 'This Slack wait was started by an older version of Slack watch and has no token file. Start it again.' } };
  const slack = await deps.slack(token.file);
  const identity = await slack.authTest();
  if (identity.teamId !== token.teamId || identity.userId !== token.userId) {
    return { ok: false, outcome: { id: waitId, fired: true, summary: `The Slack token file ${token.file} now holds the token of another Slack user or workspace than when this wait started. Nothing was checked. Start the wait again.` } };
  }
  return { ok: true, slack, identity, token };
};

// A new wait resumes from the last delivery saved under `key`. That delivery's time is also the last wake, so the
// first check waits out minIntervalMinutes instead of firing again at once.
export const resumeState = (deps: Deps, key: string): WaitState => {
  const nowSeconds = deps.now() / 1000;
  const saved = deps.store.readCheckpoint(key);
  const cursor = startCursor(saved?.cursor ?? null, nowSeconds);
  return {
    v: 1,
    lastPolledAt: saved === null ? 0 : Math.min(saved.updatedAt ?? 0, deps.now()),
    cursor,
    since: saved === null ? nowSeconds : 0,
    seen: pruneSeen(saved?.seen ?? [], cursor - OVERLAP_SECONDS),
  };
};

export const idleState = (state: WaitState, now: number): WaitState => {
  const nowSeconds = now / 1000;
  return fitState({ v: 1, lastPolledAt: now, cursor: nowSeconds, since: state.since, seen: pruneSeen(state.seen, nowSeconds - OVERLAP_SECONDS), ...(state.token === undefined ? {} : { token: state.token }) });
};

export const startWait = async (deps: Deps, args: WaitArgs, directory: string | null): Promise<StartResult> => {
  const parsed = parseConfig(args, deps.timezone);
  if (!parsed.ok) return parsed;
  const connected = await connect(deps, directory, parsed.config.tokenFile);
  if (!connected.ok) return connected;
  const { identity, token } = connected;
  return { ok: true, state: { ...resumeState(deps, checkpointKey(identity)), token }, label: token.team };
};

export const searchSince = async (slack: Slack, floor: number, inChannel?: string): Promise<{ found: Found[]; capped: boolean }> => {
  const afterDay = searchAfterDay(floor);
  const found: Found[] = [];
  for (let page = 1; page <= MAX_SEARCH_PAGES; page += 1) {
    const result = await slack.searchPage(afterDay, page, inChannel);
    found.push(...result.matches);
    if (result.matches.length === 0 || page >= result.pages) return { found, capped: false };
    const oldest = Math.min(...result.matches.map((match) => Number(match.ts)));
    if (oldest <= floor) return { found, capped: false };
  }
  return { found, capped: true };
};

export type Located = { id: string; label: string; dm: boolean };

// `locate` names the conversation of a message, or returns null to drop it.
export const describe = async (
  slack: Slack,
  filter: Pick<Config, 'ignoreOwn' | 'ignoreBots'>,
  userId: string,
  locate: (found: Found) => Promise<Located | null>,
  fresh: Found[],
): Promise<Message[]> => {
  const messages: Message[] = [];
  const mentionNames = new Map<string, string>();
  let lookups = 0;
  for (const found of fresh) {
    const where = await locate(found);
    if (where === null) continue;
    if (filter.ignoreOwn && found.userId === userId) continue;
    if (filter.ignoreBots && found.bot) continue;
    const author = found.userId === null ? null : await slack.user(found.userId);
    if (filter.ignoreBots && author?.bot === true) continue;
    for (const id of mentionedUserIds(found.text)) {
      if (mentionNames.has(id) || lookups >= MENTION_LOOKUPS_MAX) continue;
      lookups += 1;
      mentionNames.set(id, (await slack.user(id)).name);
    }
    messages.push({
      ts: found.ts,
      at: new Date(Number(found.ts) * 1000).toISOString(),
      conversationId: where.id,
      conversation: where.label,
      dm: where.dm,
      authorId: found.userId,
      author: author?.name ?? found.username ?? 'bot',
      permalink: found.permalink,
      text: cleanText(found.text, mentionNames),
    });
  }
  return messages;
};

// Saves the full list and moves the checkpoint before the caller reports the wake: delivery is at most once.
export const deliver = (deps: Deps, delivery: { waitId: string; key: string; identity: Identity; state: WaitState; messages: Message[]; capped: boolean; now: number; extra?: Record<string, unknown> }): string => {
  const { identity, messages, now } = delivery;
  const nowSeconds = now / 1000;
  const file = deps.store.writeDelivery({ generatedAt: new Date(now).toISOString(), workspace: identity.team, userId: identity.userId, ...delivery.extra, capped: delivery.capped, count: messages.length, messages }, now, delivery.waitId);
  deps.store.writeCheckpoint(delivery.key, { cursor: nowSeconds, seen: pruneSeen([...delivery.state.seen, ...messages.filter((message) => message.parent !== true).map((message) => message.ts)], nowSeconds - OVERLAP_SECONDS), updatedAt: now });
  return file;
};

export const checkWait = async (deps: Deps, wait: { id: string; args: WaitArgs; state: unknown }): Promise<CheckOutcome> => {
  const parsed = parseConfig(wait.args, deps.timezone);
  if (!parsed.ok) return { id: wait.id, fired: false };
  const { config } = parsed;
  const now = deps.now();
  const nowSeconds = now / 1000;
  const state = readState(wait.state) ?? { v: 1 as const, lastPolledAt: 0, cursor: nowSeconds, since: nowSeconds, seen: [] };

  if (!isActive(now, config) || !intervalElapsed(now, state.lastPolledAt, config.minIntervalMs)) return { id: wait.id, fired: false };

  const gate = await reconnect(deps, wait.id, state);
  if (!gate.ok) return gate.outcome;
  const { slack, identity, token } = gate;
  const members = await slack.memberConversations();
  const floor = Math.max(state.cursor - OVERLAP_SECONDS, state.since);
  const { found, capped } = await searchSince(slack, floor);
  const seen = new Set(state.seen);
  const fresh = freshMessages(found.filter((match) => members.has(match.channelId)), floor, seen);
  const locate = async (match: Found): Promise<Located | null> => {
    const conversation = members.get(match.channelId);
    if (conversation === undefined) return null;
    const partner = conversation.dm && conversation.userId !== null ? (await slack.user(conversation.userId)).name : null;
    if (!matchesChannels(config.channels, conversation, partner)) return null;
    return { id: conversation.id, label: conversationLabel(conversation, partner), dm: conversation.dm || conversation.mpim };
  };
  const messages = await describe(slack, config, identity.userId, locate, fresh);

  if (messages.length === 0) return { id: wait.id, fired: false, state: idleState(state, now) };

  const file = deliver(deps, { waitId: wait.id, key: checkpointKey(identity), identity, state, messages, capped, now });
  return { id: wait.id, fired: true, summary: buildSummary(messages, file, channelHeader(messages, capped, token.team)) };
};
