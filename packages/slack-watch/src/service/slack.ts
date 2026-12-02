import { replyPermalink } from './thread.ts';
import type { Conversation, Found, SlackUser, ThreadRef } from './types.ts';

const API = 'https://slack.com/api/';
const CONVERSATIONS_TTL_MS = 3_600_000;
const USERS_TTL_MS = 24 * 3_600_000;
const SEARCH_PAGE_SIZE = 100;
const AUTH_ERRORS = new Set(['invalid_auth', 'not_authed', 'token_revoked', 'token_expired', 'account_inactive']);

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export class SlackError extends Error {
  readonly code: string;
  readonly retryAfterMs: number | null;

  constructor(code: string, message: string, retryAfterMs: number | null = null) {
    super(message);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }

  get isAuth(): boolean {
    return AUTH_ERRORS.has(this.code);
  }
}

type Json = Record<string, unknown>;

const record = (value: unknown): Json => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {});
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

export const userName = (raw: unknown): SlackUser | null => {
  const user = record(raw);
  const id = str(user.id);
  if (id === null) return null;
  const profile = record(user.profile);
  return {
    id,
    name: str(profile.display_name) ?? str(user.real_name) ?? str(profile.real_name) ?? str(user.name) ?? id,
    bot: user.is_bot === true || user.is_app_user === true || id === 'USLACKBOT',
  };
};

export const mapConversation = (raw: unknown): Conversation | null => {
  const channel = record(raw);
  const id = str(channel.id);
  if (id === null) return null;
  const mpim = channel.is_mpim === true;
  const name = str(channel.name) ?? id;
  return {
    id,
    name: mpim ? mpimLabel(name) : name,
    dm: channel.is_im === true,
    mpim,
    userId: str(channel.user),
  };
};

// Alert bots often post only attachments, which leave `text` empty.
const attachmentText = (attachments: unknown): string => (Array.isArray(attachments) ? attachments : [])
  .map((raw) => {
    const attachment = record(raw);
    return str(attachment.fallback) ?? str(attachment.text) ?? str(attachment.title) ?? '';
  })
  .filter((line) => line !== '')
  .join('\n');

export const mapMatch = (raw: unknown): Found | null => {
  const match = record(raw);
  const ts = str(match.ts);
  const channel = record(match.channel);
  const channelId = str(channel.id);
  if (ts === null || channelId === null) return null;
  const userId = str(match.user);
  return {
    ts,
    channelId,
    channelName: str(channel.name) ?? channelId,
    userId,
    username: str(match.username),
    bot: str(match.bot_id) !== null || match.subtype === 'bot_message' || userId === null,
    permalink: str(match.permalink) ?? '',
    text: typeof match.text === 'string' && match.text !== '' ? match.text : attachmentText(match.attachments),
  };
};

// Slack names a group DM mpdm-ann--bob--cy-1.
export const mpimLabel = (name: string): string => name.replace(/^mpdm-/, '').replace(/-\d+$/, '').split('--').join(', ');

export type Slack = ReturnType<typeof createSlack>;

export const createSlack = ({ token, fetch, now = Date.now }: { token: string; fetch: FetchLike; now?: () => number }) => {
  let blockedUntil = 0;
  let identity: { userId: string; teamId: string; team: string; url: string } | null = null;
  let historyBlocked = false;
  let conversations: { at: number; byId: Map<string, Conversation> } | null = null;
  const users = new Map<string, { at: number; user: SlackUser }>();

  const call = async (method: string, params: Record<string, string | number>, signal?: AbortSignal): Promise<Json> => {
    if (now() < blockedUntil) throw new SlackError('ratelimited', `Slack asked us to wait; ${Math.ceil((blockedUntil - now()) / 1000)}s left`, blockedUntil - now());
    let response;
    try {
      response = await fetch(`${API}${method}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/x-www-form-urlencoded; charset=utf-8' },
        body: new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString(),
        signal,
      });
    } catch (e) {
      throw new SlackError('network', `Slack ${method} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (response.status === 429) {
      const wait = (Number(response.headers.get('retry-after')) || 30) * 1000;
      blockedUntil = now() + wait;
      throw new SlackError('ratelimited', `Slack rate limited ${method}; retry after ${Math.ceil(wait / 1000)}s`, wait);
    }
    let body: Json;
    try {
      body = record(await response.json());
    } catch {
      throw new SlackError(`http_${response.status}`, `Slack ${method} answered HTTP ${response.status} without JSON`);
    }
    if (body.ok !== true) {
      const code = str(body.error) ?? `http_${response.status}`;
      throw new SlackError(code, `Slack ${method} failed: ${code}`);
    }
    return body;
  };

  const authTest = async (signal?: AbortSignal) => {
    if (identity !== null) return identity;
    const body = await call('auth.test', {}, signal);
    const userId = str(body.user_id);
    const teamId = str(body.team_id);
    if (userId === null || teamId === null) throw new SlackError('bad_response', 'Slack auth.test did not name the user');
    identity = { userId, teamId, team: str(body.team) ?? teamId, url: (str(body.url) ?? '').replace(/\/+$/, '') };
    return identity;
  };

  const memberConversations = async (signal?: AbortSignal): Promise<Map<string, Conversation>> => {
    if (conversations !== null && now() - conversations.at < CONVERSATIONS_TTL_MS) return conversations.byId;
    const byId = new Map<string, Conversation>();
    let cursor = '';
    for (let page = 0; page < 20; page += 1) {
      const body = await call('users.conversations', { types: 'public_channel,private_channel,mpim,im', exclude_archived: 'true', limit: 1000, ...(cursor === '' ? {} : { cursor }) }, signal);
      for (const raw of Array.isArray(body.channels) ? body.channels : []) {
        const conversation = mapConversation(raw);
        if (conversation !== null) byId.set(conversation.id, conversation);
      }
      cursor = str(record(body.response_metadata).next_cursor) ?? '';
      if (cursor === '') break;
    }
    conversations = { at: now(), byId };
    return byId;
  };

  const user = async (id: string, signal?: AbortSignal): Promise<SlackUser> => {
    const cached = users.get(id);
    if (cached !== undefined && now() - cached.at < USERS_TTL_MS) return cached.user;
    let found: SlackUser;
    try {
      found = userName(record(await call('users.info', { user: id }, signal)).user) ?? { id, name: id, bot: false };
    } catch (e) {
      if (e instanceof SlackError && (e.code === 'user_not_found' || e.code === 'missing_scope')) found = { id, name: id, bot: false };
      else throw e;
    }
    users.set(id, { at: now(), user: found });
    return found;
  };

  // Newest first, so a poll reads only the pages newer than its cursor.
  const searchPage = async (afterDay: string, page: number, inChannel?: string, signal?: AbortSignal): Promise<{ matches: Found[]; pages: number }> => {
    const query = `${inChannel === undefined ? '' : `in:<#${inChannel}> `}after:${afterDay}`;
    const body = await call('search.messages', { query, sort: 'timestamp', sort_dir: 'desc', count: SEARCH_PAGE_SIZE, page }, signal);
    const messages = record(body.messages);
    const matches = (Array.isArray(messages.matches) ? messages.matches : []).flatMap((raw) => {
      const found = mapMatch(raw);
      return found === null ? [] : [found];
    });
    return { matches, pages: Number(record(messages.paging).pages) || 1 };
  };

  // conversations.replies needs the *:history scopes. The first missing_scope is remembered so later checks go straight to search.
  const repliesPage = async (ref: ThreadRef, options: { oldest?: number; limit: number; cursor?: string }, signal?: AbortSignal): Promise<{ messages: Found[]; next: string }> => {
    const base = ref.origin ?? (await authTest(signal)).url;
    let body: Json;
    try {
      body = await call('conversations.replies', {
        channel: ref.channelId,
        ts: ref.threadTs,
        limit: options.limit,
        ...(options.oldest === undefined ? {} : { oldest: options.oldest.toFixed(6) }),
        ...(options.cursor === undefined || options.cursor === '' ? {} : { cursor: options.cursor }),
      }, signal);
    } catch (e) {
      if (e instanceof SlackError && e.code === 'missing_scope') historyBlocked = true;
      throw e;
    }
    const messages = (Array.isArray(body.messages) ? body.messages : []).flatMap((raw) => {
      const ts = str(record(raw).ts);
      const found = ts === null ? null : mapMatch({ ...record(raw), channel: { id: ref.channelId }, permalink: replyPermalink(base, ref, ts) });
      return found === null ? [] : [found];
    });
    return { messages, next: str(record(body.response_metadata).next_cursor) ?? '' };
  };

  return { authTest, memberConversations, user, searchPage, repliesPage, repliesBlocked: () => historyBlocked };
};
