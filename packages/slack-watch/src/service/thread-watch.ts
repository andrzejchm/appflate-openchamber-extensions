import { freshMessages, OVERLAP_SECONDS } from './dedupe.ts';
import { conversationLabel } from './filter.ts';
import { parseThreadConfig } from './config.ts';
import { intervalElapsed, isActive } from './schedule.ts';
import { SlackError, type Slack } from './slack.ts';
import { buildSummary, threadHeader } from './summary.ts';
import { permalinkThreadTs } from './thread.ts';
import { connect, deliver, describe, idleState, readState, reconnect, resumeState, searchSince, type CheckOutcome, type Deps, type Identity, type Located, type StartResult } from './watch.ts';
import type { Conversation, Found, Message, ThreadRef, WaitArgs } from './types.ts';

export const MAX_REPLY_PAGES = 10;
const REPLY_PAGE_SIZE = 200;

const threadKey = (identity: Identity, ref: ThreadRef): string => `thread:${identity.teamId}:${identity.userId}:${ref.channelId}:${ref.threadTs}`;

const repliesSince = async (slack: Slack, ref: ThreadRef, floor: number): Promise<{ found: Found[]; capped: boolean }> => {
  const found: Found[] = [];
  let cursor = '';
  for (let page = 1; page <= MAX_REPLY_PAGES; page += 1) {
    const result = await slack.repliesPage(ref, { oldest: floor, limit: REPLY_PAGE_SIZE, cursor });
    found.push(...result.messages.filter((message) => message.ts !== ref.threadTs));
    if (result.next === '') return { found, capped: false };
    cursor = result.next;
  }
  return { found, capped: true };
};

// Search is the fallback for a token without the *:history scopes. It finds a reply by the thread_ts in its permalink.
const searchThread = async (slack: Slack, ref: ThreadRef, floor: number): Promise<{ found: Found[]; capped: boolean }> => {
  const { found, capped } = await searchSince(slack, floor, ref.channelId);
  return { found: found.filter((message) => message.ts !== ref.threadTs && permalinkThreadTs(message.permalink) === ref.threadTs), capped };
};

export const threadSince = async (slack: Slack, ref: ThreadRef, floor: number): Promise<{ found: Found[]; capped: boolean }> => {
  if (!slack.repliesBlocked()) {
    try {
      return await repliesSince(slack, ref, floor);
    } catch (e) {
      if (!(e instanceof SlackError && e.code === 'missing_scope')) throw e;
    }
  }
  return searchThread(slack, ref, floor);
};

export const startThread = async (deps: Deps, args: WaitArgs, directory: string | null): Promise<StartResult> => {
  const parsed = parseThreadConfig(args, deps.timezone);
  if (!parsed.ok) return parsed;
  const { thread } = parsed.config;
  const connected = await connect(deps, directory, parsed.config.tokenFile);
  if (!connected.ok) return connected;
  const { slack, identity, token } = connected;
  try {
    await slack.repliesPage(thread, { limit: 1 }, AbortSignal.timeout(8000));
  } catch (e) {
    if (!(e instanceof SlackError)) return { ok: false, error: e instanceof Error ? e.message : String(e) };
    if (e.code !== 'missing_scope') return { ok: false, error: `Slack could not read that thread (${e.code}). Check the permalink and that the token's owner can see the conversation.` };
  }
  return { ok: true, state: { ...resumeState(deps, threadKey(identity, thread)), token }, label: `Thread ${thread.channelId} ${thread.threadTs}` };
};

export const checkThread = async (deps: Deps, wait: { id: string; args: WaitArgs; state: unknown }): Promise<CheckOutcome> => {
  const parsed = parseThreadConfig(wait.args, deps.timezone);
  if (!parsed.ok) return { id: wait.id, fired: false };
  const { config } = parsed;
  const ref = config.thread;
  const now = deps.now();
  const nowSeconds = now / 1000;
  const state = readState(wait.state) ?? { v: 1 as const, lastPolledAt: 0, cursor: nowSeconds, since: nowSeconds, seen: [] };

  if (!isActive(now, config) || !intervalElapsed(now, state.lastPolledAt, config.minIntervalMs)) return { id: wait.id, fired: false };

  const gate = await reconnect(deps, wait.id, state);
  if (!gate.ok) return gate.outcome;
  const { slack, identity, token } = gate;
  const floor = Math.max(state.cursor - OVERLAP_SECONDS, state.since);
  const { found, capped } = await threadSince(slack, ref, floor);
  const fresh = freshMessages(found, floor, new Set(state.seen));

  let members: Map<string, Conversation> | null = null;
  const locate = async (match: Found): Promise<Located | null> => {
    members ??= await slack.memberConversations();
    const conversation = members.get(match.channelId);
    if (conversation === undefined) return { id: match.channelId, label: `#${match.channelName}`, dm: false };
    const partner = conversation.dm && conversation.userId !== null ? (await slack.user(conversation.userId)).name : null;
    return { id: conversation.id, label: conversationLabel(conversation, partner), dm: conversation.dm || conversation.mpim };
  };
  const replies = await describe(slack, config, identity.userId, locate, fresh);

  if (replies.length === 0) return { id: wait.id, fired: false, state: idleState(state, now) };

  const messages: Message[] = [...replies];
  if (config.includeParent && !slack.repliesBlocked()) {
    const root = await rootMessage(deps, slack, ref);
    const [parent] = root === null ? [] : await describe(slack, { ignoreOwn: false, ignoreBots: false }, identity.userId, locate, [root]);
    if (parent !== undefined) messages.unshift({ ...parent, parent: true });
  }

  const file = deliver(deps, { waitId: wait.id, key: threadKey(identity, ref), identity, state, messages, capped, now, extra: { thread: { channelId: ref.channelId, threadTs: ref.threadTs } } });
  return { id: wait.id, fired: true, summary: buildSummary(messages, file, threadHeader(messages, ref.threadTs, capped, token.team)) };
};

// The root is context only, so a failure to read it must not stop the replies from being delivered.
const rootMessage = async (deps: Deps, slack: Slack, ref: ThreadRef): Promise<Found | null> => {
  try {
    const { messages } = await slack.repliesPage(ref, { limit: 1 });
    return messages.find((message) => message.ts === ref.threadTs) ?? null;
  } catch (e) {
    deps.log(`slack-watch: cannot read the thread root: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
};
