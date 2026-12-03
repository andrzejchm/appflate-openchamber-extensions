// src/service/main.ts
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join as join3 } from "node:path";

// ../../node_modules/@openchamber/sdk/dist/scrollbar-style.js
var GUEST_SCROLLING_ATTRIBUTE = "data-oc-scrolling";
var GUEST_SCROLLBAR_CSS = `
:root {
  /* Quiet at rest like the app's own thumbs; hover gives a clear grab target. */
  --oc-scrollbar-thumb: color-mix(in srgb, var(--oc-muted, currentColor) 18%, transparent);
  --oc-scrollbar-thumb-hover: color-mix(in srgb, var(--oc-muted, currentColor) 36%, transparent);
  scrollbar-gutter: stable;
}
* {
  scrollbar-width: thin;
  scrollbar-color: transparent transparent;
}
:hover, [${GUEST_SCROLLING_ATTRIBUTE}] {
  scrollbar-color: var(--oc-scrollbar-thumb) transparent;
}
/* Chromium's standard scrollbar properties otherwise override its pseudo-elements. */
@supports selector(::-webkit-scrollbar) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-width: auto; scrollbar-color: auto; }
  ::-webkit-scrollbar { width: 6px; height: 6px; background: transparent; }
  ::-webkit-scrollbar-track { background: transparent; }
  ::-webkit-scrollbar-thumb {
    background: transparent;
    border-radius: 999px;
    min-width: 24px;
    min-height: 24px;
  }
  :hover::-webkit-scrollbar-thumb, [${GUEST_SCROLLING_ATTRIBUTE}]::-webkit-scrollbar-thumb { background: var(--oc-scrollbar-thumb); }
  ::-webkit-scrollbar-thumb:hover { background: var(--oc-scrollbar-thumb-hover); }
  ::-webkit-scrollbar-corner { background: transparent; }
  ::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
}
@media (forced-colors: active) {
  *, :hover, [${GUEST_SCROLLING_ATTRIBUTE}] { scrollbar-color: auto; }
  ::-webkit-scrollbar-thumb, ::-webkit-scrollbar-thumb:hover { background: CanvasText; }
}
`;
function installGuestScrollbarActivity(doc) {
  const root = doc.documentElement;
  if (root.hasAttribute("data-oc-scrollbar-activity"))
    return;
  root.setAttribute("data-oc-scrollbar-activity", "");
  const timers = /* @__PURE__ */ new WeakMap();
  doc.addEventListener("scroll", (event) => {
    const target = event.target === doc ? root : event.target;
    if (!(target instanceof Element))
      return;
    if (!target.hasAttribute("data-oc-scrolling"))
      target.setAttribute("data-oc-scrolling", "");
    const pending = timers.get(target);
    if (pending !== void 0)
      clearTimeout(pending);
    timers.set(target, setTimeout(() => {
      timers.delete(target);
      target.removeAttribute("data-oc-scrolling");
    }, 1e3));
  }, { capture: true, passive: true });
}
var GUEST_SCROLLBAR_SCRIPT = `(${installGuestScrollbarActivity.toString()})(document);`;

// ../../node_modules/@openchamber/sdk/dist/manifest.js
var GUEST_PROVIDER_LOGO_BYTES_MAX = 1024 * 1024;
var TRACKER_URL_TOKENS = ["{id}", "{segment}", "{segments+}"];
var TRACKER_URL_TOKEN_SET = new Set(TRACKER_URL_TOKENS);

// ../../node_modules/@openchamber/sdk/dist/session-events.js
var GUEST_SESSION_EVENT_TYPES = [
  "turn-finished",
  "turn-failed",
  "permission-asked",
  "question-asked",
  "turn-started",
  "session-created",
  "session-archived",
  "session-deleted"
];
var SESSION_EVENTS_IDLE_MS = 10 * 6e4;
var EVENT_TYPES = new Set(GUEST_SESSION_EVENT_TYPES);

// ../../node_modules/@openchamber/sdk/dist/service-host.js
var SERVICE_SCHEDULE_IDLE_MS = 10 * 6e4;
var MENTIONS_IDLE_MS = 10 * 6e4;

// ../../node_modules/@openchamber/sdk/dist/waits.js
var WAITS_WIRE_VERSION = 1;
var parseBody = (body) => {
  try {
    const parsed = JSON.parse(body);
    return Object(parsed) === parsed && parsed !== null && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
};
var argsOf = (wire) => {
  if (Object(wire) !== wire || wire === void 0 || Array.isArray(wire))
    return null;
  const args = {};
  for (const [name, entry] of Object.entries(wire)) {
    if (String(entry) !== entry && !Number.isFinite(entry) && entry !== true && entry !== false)
      return null;
    args[name] = entry;
  }
  return args;
};
var readWaitStartRequest = (body) => {
  const wire = parseBody(body);
  if (!wire || wire.v !== WAITS_WIRE_VERSION)
    return null;
  const { requestId, wait } = wire;
  if (String(requestId) !== requestId || requestId.length === 0)
    return null;
  if (Object(wait) !== wait || wait === void 0)
    return null;
  const { id, type, session } = wait;
  if (String(id) !== id || id.length === 0 || String(type) !== type || type.length === 0)
    return null;
  const args = argsOf(wait.args);
  if (!args)
    return null;
  if (Object(session) !== session || session === void 0)
    return null;
  const sessionId = session.id;
  if (String(sessionId) !== sessionId || sessionId.length === 0)
    return null;
  const directory = session.directory;
  if (directory !== null && (String(directory) !== directory || directory.length === 0))
    return null;
  return { v: WAITS_WIRE_VERSION, requestId, wait: { id, type, args, session: { id: sessionId, directory } } };
};
var readWaitCheckRequest = (body) => {
  const wire = parseBody(body);
  if (!wire || wire.v !== WAITS_WIRE_VERSION)
    return null;
  const { requestId } = wire;
  if (String(requestId) !== requestId || requestId.length === 0 || !Array.isArray(wire.waits))
    return null;
  const waits = [];
  for (const entry of wire.waits) {
    if (Object(entry) !== entry || entry.state === void 0)
      return null;
    const { id, type, state } = entry;
    if (String(id) !== id || id.length === 0 || String(type) !== type || type.length === 0)
      return null;
    const args = argsOf(entry.args);
    if (!args)
      return null;
    waits.push({ id, type, args, state });
  }
  return { v: WAITS_WIRE_VERSION, requestId, waits };
};

// ../../node_modules/@openchamber/sdk/dist/contract.js
var GUEST_FILE_STAT_KINDS = ["file", "directory", "other", "missing"];
var GUEST_GENERATE_LATE_KEEP_MS = 60 * 6e4;
var HOST_REQUEST_ERROR_CODES = [
  "HOST_UNAVAILABLE",
  "HOST_TIMEOUT",
  "HOST_REJECTED",
  "DISCONNECTED",
  "DISABLED",
  "BAD_PATH",
  "NO_INTEGRATION",
  "NO_SERVICE",
  "SERVICE_FAILED",
  "REQUEST_FAILED",
  "RESPONSE_TOO_LARGE",
  "NO_SESSION",
  "SESSION_BUSY",
  "NOT_GRANTED",
  "NO_DIRECTORY",
  "NOT_FOUND",
  "FILE_TOO_LARGE",
  "DENIED",
  "NO_MODEL",
  "MODEL_FAILED",
  "UNSUPPORTED"
];
var SERVICE_STATUS_VALUES = ["stopped", "starting", "ready", "failed"];
var hostRequestErrorCodeSet = new Set(HOST_REQUEST_ERROR_CODES);
var serviceStatusSet = new Set(SERVICE_STATUS_VALUES);
var fileStatKindSet = new Set(GUEST_FILE_STAT_KINDS);

// ../../node_modules/@openchamber/sdk/dist/service-providers.js
var BROWSER_CONTROL_ACTIONS = [
  "browser.open",
  "browser.snapshot",
  "browser.click",
  "browser.type",
  "browser.select",
  "browser.scroll",
  "browser.back",
  "browser.forward",
  "browser.inspect",
  "browser.capture",
  "browser.resize",
  "browser.close"
];
var BROWSER_PROVIDER_IDLE_MS = 10 * 6e4;
var CONTROL_ACTIONS = new Set(BROWSER_CONTROL_ACTIONS);
var SOURCE_CONTROL_PROVIDER_IDLE_MS = 10 * 6e4;
var NOTIFICATIONS_PROVIDER_IDLE_MS = 10 * 6e4;
var TRACKER_PROVIDER_IDLE_MS = 10 * 6e4;
var QUOTA_PROVIDER_IDLE_MS = 10 * 6e4;

// ../../node_modules/@openchamber/sdk/dist/service-surface.js
var SURFACE_CONTROLLERS = ["none", "agent", "user"];
var CONTROLLERS = new Set(SURFACE_CONTROLLERS);

// src/service/thread.ts
var SHORT = /^([CGD][A-Z0-9]+):(\d+\.\d+)$/;
var ARCHIVE_PATH = /^\/archives\/([A-Z0-9]+)\/p(\d{7,})\/?$/;
var TS = /^\d+\.\d+$/;
var permalinkTs = (digits) => `${digits.slice(0, -6)}.${digits.slice(-6)}`;
var parseThreadRef = (value) => {
  if (typeof value !== "string") return null;
  const text2 = value.trim().replace(/^<(.*)>$/, "$1").replace(/\|.*$/, "");
  const short = SHORT.exec(text2);
  if (short !== null) return { channelId: short[1] ?? "", threadTs: short[2] ?? "", origin: null };
  let url;
  try {
    url = new URL(text2);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || !url.hostname.endsWith(".slack.com")) return null;
  const path = ARCHIVE_PATH.exec(url.pathname);
  if (path === null) return null;
  const rootParam = url.searchParams.get("thread_ts");
  if (rootParam !== null && !TS.test(rootParam)) return null;
  return { channelId: path[1] ?? "", threadTs: rootParam ?? permalinkTs(path[2] ?? ""), origin: url.origin };
};
var permalinkThreadTs = (permalink) => {
  const match = /[?&]thread_ts=(\d+\.\d+)/.exec(permalink);
  return match === null ? null : match[1] ?? null;
};
var replyPermalink = (origin, ref, ts) => `${origin}/archives/${ref.channelId}/p${ts.replace(".", "")}?thread_ts=${ref.threadTs}&cid=${ref.channelId}`;

// src/service/slack.ts
var API = "https://slack.com/api/";
var CONVERSATIONS_TTL_MS = 36e5;
var USERS_TTL_MS = 24 * 36e5;
var SEARCH_PAGE_SIZE = 100;
var AUTH_ERRORS = /* @__PURE__ */ new Set(["invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"]);
var SlackError = class extends Error {
  code;
  retryAfterMs;
  constructor(code, message, retryAfterMs = null) {
    super(message);
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
  get isAuth() {
    return AUTH_ERRORS.has(this.code);
  }
};
var record = (value) => value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
var str = (value) => typeof value === "string" && value !== "" ? value : null;
var userName = (raw) => {
  const user = record(raw);
  const id = str(user.id);
  if (id === null) return null;
  const profile = record(user.profile);
  return {
    id,
    name: str(profile.display_name) ?? str(user.real_name) ?? str(profile.real_name) ?? str(user.name) ?? id,
    bot: user.is_bot === true || user.is_app_user === true || id === "USLACKBOT"
  };
};
var mapConversation = (raw) => {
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
    userId: str(channel.user)
  };
};
var attachmentText = (attachments) => (Array.isArray(attachments) ? attachments : []).map((raw) => {
  const attachment = record(raw);
  return str(attachment.fallback) ?? str(attachment.text) ?? str(attachment.title) ?? "";
}).filter((line) => line !== "").join("\n");
var mapMatch = (raw) => {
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
    bot: str(match.bot_id) !== null || match.subtype === "bot_message" || userId === null,
    permalink: str(match.permalink) ?? "",
    text: typeof match.text === "string" && match.text !== "" ? match.text : attachmentText(match.attachments)
  };
};
var mpimLabel = (name) => name.replace(/^mpdm-/, "").replace(/-\d+$/, "").split("--").join(", ");
var createSlack = ({ token, fetch: fetch2, now = Date.now }) => {
  let blockedUntil = 0;
  let identity = null;
  let historyBlocked = false;
  let conversations = null;
  const users = /* @__PURE__ */ new Map();
  const call = async (method, params, signal) => {
    if (now() < blockedUntil) throw new SlackError("ratelimited", `Slack asked us to wait; ${Math.ceil((blockedUntil - now()) / 1e3)}s left`, blockedUntil - now());
    let response;
    try {
      response = await fetch2(`${API}${method}`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
        body: new URLSearchParams(Object.entries(params).map(([key, value]) => [key, String(value)])).toString(),
        signal
      });
    } catch (e) {
      throw new SlackError("network", `Slack ${method} failed: ${e instanceof Error ? e.message : String(e)}`);
    }
    if (response.status === 429) {
      const wait = (Number(response.headers.get("retry-after")) || 30) * 1e3;
      blockedUntil = now() + wait;
      throw new SlackError("ratelimited", `Slack rate limited ${method}; retry after ${Math.ceil(wait / 1e3)}s`, wait);
    }
    let body;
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
  const authTest = async (signal) => {
    if (identity !== null) return identity;
    const body = await call("auth.test", {}, signal);
    const userId = str(body.user_id);
    const teamId = str(body.team_id);
    if (userId === null || teamId === null) throw new SlackError("bad_response", "Slack auth.test did not name the user");
    identity = { userId, teamId, team: str(body.team) ?? teamId, url: (str(body.url) ?? "").replace(/\/+$/, "") };
    return identity;
  };
  const memberConversations = async (signal) => {
    if (conversations !== null && now() - conversations.at < CONVERSATIONS_TTL_MS) return conversations.byId;
    const byId = /* @__PURE__ */ new Map();
    let cursor = "";
    for (let page = 0; page < 20; page += 1) {
      const body = await call("users.conversations", { types: "public_channel,private_channel,mpim,im", exclude_archived: "true", limit: 1e3, ...cursor === "" ? {} : { cursor } }, signal);
      for (const raw of Array.isArray(body.channels) ? body.channels : []) {
        const conversation = mapConversation(raw);
        if (conversation !== null) byId.set(conversation.id, conversation);
      }
      cursor = str(record(body.response_metadata).next_cursor) ?? "";
      if (cursor === "") break;
    }
    conversations = { at: now(), byId };
    return byId;
  };
  const user = async (id, signal) => {
    const cached = users.get(id);
    if (cached !== void 0 && now() - cached.at < USERS_TTL_MS) return cached.user;
    let found;
    try {
      found = userName(record(await call("users.info", { user: id }, signal)).user) ?? { id, name: id, bot: false };
    } catch (e) {
      if (e instanceof SlackError && (e.code === "user_not_found" || e.code === "missing_scope")) found = { id, name: id, bot: false };
      else throw e;
    }
    users.set(id, { at: now(), user: found });
    return found;
  };
  const searchPage = async (afterDay, page, inChannel, signal) => {
    const query = `${inChannel === void 0 ? "" : `in:<#${inChannel}> `}after:${afterDay}`;
    const body = await call("search.messages", { query, sort: "timestamp", sort_dir: "desc", count: SEARCH_PAGE_SIZE, page }, signal);
    const messages = record(body.messages);
    const matches = (Array.isArray(messages.matches) ? messages.matches : []).flatMap((raw) => {
      const found = mapMatch(raw);
      return found === null ? [] : [found];
    });
    return { matches, pages: Number(record(messages.paging).pages) || 1 };
  };
  const repliesPage = async (ref, options, signal) => {
    const base = ref.origin ?? (await authTest(signal)).url;
    let body;
    try {
      body = await call("conversations.replies", {
        channel: ref.channelId,
        ts: ref.threadTs,
        limit: options.limit,
        ...options.oldest === void 0 ? {} : { oldest: options.oldest.toFixed(6) },
        ...options.cursor === void 0 || options.cursor === "" ? {} : { cursor: options.cursor }
      }, signal);
    } catch (e) {
      if (e instanceof SlackError && e.code === "missing_scope") historyBlocked = true;
      throw e;
    }
    const messages = (Array.isArray(body.messages) ? body.messages : []).flatMap((raw) => {
      const ts = str(record(raw).ts);
      const found = ts === null ? null : mapMatch({ ...record(raw), channel: { id: ref.channelId }, permalink: replyPermalink(base, ref, ts) });
      return found === null ? [] : [found];
    });
    return { messages, next: str(record(body.response_metadata).next_cursor) ?? "" };
  };
  return { authTest, memberConversations, user, searchPage, repliesPage, repliesBlocked: () => historyBlocked };
};

// src/service/dedupe.ts
var OVERLAP_SECONDS = 600;
var MAX_CATCHUP_SECONDS = 48 * 3600;
var SEEN_MAX = 100;
var STATE_MAX_CHARS = 3800;
var startCursor = (saved, nowSeconds) => saved === null ? nowSeconds : Math.max(saved, nowSeconds - MAX_CATCHUP_SECONDS);
var pruneSeen = (seen, cursor) => [...new Set(seen)].filter((ts) => Number(ts) > cursor).sort((a, b) => Number(b) - Number(a)).slice(0, SEEN_MAX);
var freshMessages = (found, cursor, seen) => {
  const byTs = /* @__PURE__ */ new Map();
  for (const message of found) {
    if (Number(message.ts) > cursor && !seen.has(message.ts)) byTs.set(message.ts, message);
  }
  return [...byTs.values()].sort((a, b) => Number(a.ts) - Number(b.ts));
};
var fitState = (state) => {
  let next = state;
  while (next.seen.length > 0 && JSON.stringify(next).length > STATE_MAX_CHARS) next = { ...next, seen: next.seen.slice(0, Math.floor(next.seen.length / 2)) };
  return next;
};
var searchAfterDay = (cursor) => new Date((cursor - 2 * 86400) * 1e3).toISOString().slice(0, 10);

// src/service/filter.ts
var conversationLabel = (conversation, partnerName) => {
  if (conversation.dm) return `DM @${partnerName ?? conversation.userId ?? conversation.id}`;
  return conversation.mpim ? `group DM ${conversation.name}` : `#${conversation.name}`;
};
var matchesChannels = (entries, conversation, partnerName) => {
  if (entries.length === 0) return true;
  const names = [conversation.id, conversation.name, partnerName ?? ""].map((name) => name.toLowerCase());
  return entries.some((entry) => names.includes(entry));
};

// src/service/config.ts
var MIN_INTERVAL_MINUTES = 0.5;
var MAX_INTERVAL_MINUTES = 1440;
var DEFAULT_INTERVAL_MINUTES = 2;
var CLOCK = /^([01]?\d|2[0-3]):([0-5]\d)$/;
var systemTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
var text = (args, name) => {
  const value = args[name];
  return typeof value === "string" ? value.trim() : "";
};
var clock = (value) => {
  const match = CLOCK.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
var parseDays = (value) => {
  if (value === "") return null;
  const days = /* @__PURE__ */ new Set();
  for (const part of value.split(",")) {
    const range = /^\s*([1-7])\s*(?:-\s*([1-7])\s*)?$/.exec(part);
    if (range === null) return null;
    const first = Number(range[1]);
    const last = range[2] === void 0 ? first : Number(range[2]);
    if (last < first) return null;
    for (let day = first; day <= last; day += 1) days.add(day);
  }
  return [...days].sort((a, b) => a - b);
};
var validTimezone = (zone) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
};
var flag = (args, name) => typeof args[name] === "boolean" ? args[name] : true;
var parseConfig = (args, fallbackTimezone) => {
  const interval = args.minIntervalMinutes === void 0 ? DEFAULT_INTERVAL_MINUTES : Number(args.minIntervalMinutes);
  if (!Number.isFinite(interval) || interval < MIN_INTERVAL_MINUTES || interval > MAX_INTERVAL_MINUTES) {
    return { ok: false, error: `minIntervalMinutes must be between ${MIN_INTERVAL_MINUTES} and ${MAX_INTERVAL_MINUTES}.` };
  }
  const windowText = text(args, "window");
  let window2 = null;
  if (windowText !== "") {
    const parts = /^(\S+?)\s*-\s*(\S+)$/.exec(windowText);
    const fromMin = parts === null ? null : clock(parts[1] ?? "");
    const toMin = parts === null ? null : clock(parts[2] ?? "");
    if (fromMin === null || toMin === null) return { ok: false, error: "window must be HH:mm-HH:mm, for example 08:30-16:30." };
    if (fromMin === toMin) return { ok: false, error: "window must start and end at different times. Leave it out to watch around the clock." };
    window2 = { fromMin, toMin };
  }
  const daysText = text(args, "days");
  const days = parseDays(daysText);
  if (daysText !== "" && days === null) return { ok: false, error: "days must be ISO weekdays 1 to 7, like 1-5 or 1,3,5." };
  const timezone = text(args, "timezone") || fallbackTimezone;
  if (!validTimezone(timezone)) return { ok: false, error: `timezone "${timezone}" is not an IANA timezone, for example Europe/Warsaw.` };
  const channels = text(args, "channels").split(",").map((entry) => entry.trim().replace(/^#/, "").toLowerCase()).filter((entry) => entry !== "");
  return {
    ok: true,
    config: {
      minIntervalMs: interval * 6e4,
      window: window2,
      days,
      timezone,
      ignoreOwn: flag(args, "ignoreOwn"),
      ignoreBots: flag(args, "ignoreBots"),
      channels,
      tokenFile: text(args, "tokenFile")
    }
  };
};
var parseThreadConfig = (args, fallbackTimezone) => {
  const parsed = parseConfig(args, fallbackTimezone);
  if (!parsed.ok) return parsed;
  const thread = parseThreadRef(args.thread);
  if (thread === null) {
    return { ok: false, error: "thread must be a Slack message permalink (https://<team>.slack.com/archives/C0123ABCD/p1796253686367809) or <channelId>:<thread_ts> such as C0123ABCD:1796253686.367809." };
  }
  return { ok: true, config: { ...parsed.config, thread, includeParent: typeof args.includeParent === "boolean" ? args.includeParent : false } };
};

// src/service/schedule.ts
var WEEKDAYS = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
var localTime = (ms, timezone) => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return { weekday: WEEKDAYS[get("weekday")] ?? 1, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
};
var isActive = (ms, config) => {
  const { weekday, minutes } = localTime(ms, config.timezone);
  let day = weekday;
  if (config.window !== null) {
    const { fromMin, toMin } = config.window;
    if (fromMin < toMin) {
      if (minutes < fromMin || minutes >= toMin) return false;
    } else if (minutes >= toMin && minutes < fromMin) {
      return false;
    } else if (minutes < toMin) {
      day = weekday === 1 ? 7 : weekday - 1;
    }
  }
  return config.days === null || config.days.includes(day);
};
var intervalElapsed = (now, lastPolledAt, minIntervalMs) => now - lastPolledAt >= minIntervalMs;

// src/service/summary.ts
var SUMMARY_MAX = 2e3;
var LINE_TEXT_MAX = 120;
var HEADER_CONVERSATIONS = 5;
var mentionedUserIds = (text2) => [...new Set([...text2.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((match) => match[1] ?? ""))];
var cleanText = (raw, names = /* @__PURE__ */ new Map()) => raw.replace(/<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g, (_all, id, label) => `@${names.get(id) ?? (label || id)}`).replace(/<#[A-Z0-9]+\|([^>]+)>/g, "#$1").replace(/<#([A-Z0-9]+)>/g, "#$1").replace(/<!subteam\^[A-Z0-9]+\|([^>]+)>/g, "$1").replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, "@$1").replace(/<!date\^[^|>]*\|([^>]+)>/g, "$1").replace(/<(?:mailto:|https?:\/\/|tel:)[^|>]*\|([^>]+)>/g, "$1").replace(/<((?:mailto:|https?:\/\/|tel:)[^>]+)>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
var oneLine = (text2, max) => {
  const flat = text2.replace(/[<>]/g, "").replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}\u2026`;
};
var plural = (count, word) => `${count} ${word}${count === 1 ? "" : "s"}`;
var channelHeader = (messages, capped, workspace) => {
  const counts = /* @__PURE__ */ new Map();
  for (const message of messages) counts.set(message.conversation, (counts.get(message.conversation) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = ranked.slice(0, HEADER_CONVERSATIONS).map(([name, count]) => `${name} ${count}`);
  const rest = ranked.length - shown.length;
  const where = `${shown.join(", ")}${rest > 0 ? `, +${rest} more` : ""}`;
  const limit = capped ? " The search limit was reached, so the oldest new messages may be missing." : "";
  return `${plural(messages.length, "new Slack message")} in ${plural(counts.size, "conversation")} (${where}) in the ${workspace} Slack workspace.${limit}`;
};
var threadHeader = (messages, threadTs, capped, workspace) => {
  const replies = messages.filter((message) => message.parent !== true);
  const where = messages[0]?.conversation ?? "a conversation";
  const limit = capped ? " The reply limit was reached, so the oldest new replies may be missing." : "";
  const root = messages.some((message) => message.parent === true) ? " The thread root is listed first." : "";
  return `${replies.length} new ${replies.length === 1 ? "reply" : "replies"} in the Slack thread ${threadTs} in ${where} in the ${workspace} Slack workspace.${root}${limit}`;
};
var messageLine = (message) => `- ${oneLine(message.conversation, 60)} | ${oneLine(message.author, 40)} | ${message.permalink} | ${oneLine(`${message.parent === true ? "[thread root] " : ""}${message.text}`, LINE_TEXT_MAX) || "(no text)"}`;
var buildSummary = (messages, filePath, headline) => {
  const head = [headline, `Full list as JSON (ts, conversation, author, permalink, full text): ${filePath}`];
  let used = head.join("\n").length;
  const lines = [];
  for (const [index, message] of messages.entries()) {
    const line = messageLine(message);
    const reserve = index < messages.length - 1 ? `
+${messages.length} more in the file`.length : 0;
    if (used + 1 + line.length + reserve > SUMMARY_MAX) break;
    lines.push(line);
    used += 1 + line.length;
  }
  const hidden = messages.length - lines.length;
  const out = [...head, ...lines, ...hidden > 0 ? [`+${hidden} more in the file`] : []].join("\n");
  return out.length <= SUMMARY_MAX ? out : out.slice(0, SUMMARY_MAX);
};

// src/service/watch.ts
var MAX_SEARCH_PAGES = 10;
var MENTION_LOOKUPS_MAX = 25;
var checkpointKey = (identity) => `${identity.teamId}:${identity.userId}`;
var readState = (raw) => {
  const state = raw;
  if (state === null || typeof state !== "object" || state.v !== 1) return null;
  if (typeof state.lastPolledAt !== "number" || typeof state.cursor !== "number" || typeof state.since !== "number" || !Array.isArray(state.seen)) return null;
  const token = readTokenRef(state.token);
  return { v: 1, lastPolledAt: state.lastPolledAt, cursor: state.cursor, since: state.since, seen: state.seen.filter((ts) => typeof ts === "string"), ...token === null ? {} : { token } };
};
var readTokenRef = (raw) => {
  const ref = raw;
  if (ref === null || typeof ref !== "object") return null;
  const { file, teamId, userId, team } = ref;
  return typeof file === "string" && typeof teamId === "string" && typeof userId === "string" && typeof team === "string" ? { file, teamId, userId, team } : null;
};
var connect = async (deps, directory, tokenFile) => {
  const found = await deps.findToken(directory, tokenFile);
  if (!found.ok) return found;
  try {
    const slack = await deps.slack(found.file);
    const identity = await slack.authTest(AbortSignal.timeout(8e3));
    return { ok: true, slack, identity, token: { file: found.file, teamId: identity.teamId, userId: identity.userId, team: identity.team.slice(0, 80) } };
  } catch (e) {
    return { ok: false, error: e instanceof SlackError && e.isAuth ? `Slack refused the token in ${found.file} (${e.code}). Replace it with a valid Slack user token (xoxp-\u2026).` : e instanceof Error ? e.message : String(e) };
  }
};
var reconnect = async (deps, waitId, state) => {
  const { token } = state;
  if (token === void 0) return { ok: false, outcome: { id: waitId, fired: true, summary: "This Slack wait was started by an older version of Slack watch and has no token file. Start it again." } };
  const slack = await deps.slack(token.file);
  const identity = await slack.authTest();
  if (identity.teamId !== token.teamId || identity.userId !== token.userId) {
    return { ok: false, outcome: { id: waitId, fired: true, summary: `The Slack token file ${token.file} now holds the token of another Slack user or workspace than when this wait started. Nothing was checked. Start the wait again.` } };
  }
  return { ok: true, slack, identity, token };
};
var resumeState = (deps, key) => {
  const nowSeconds = deps.now() / 1e3;
  const saved = deps.store.readCheckpoint(key);
  const cursor = startCursor(saved?.cursor ?? null, nowSeconds);
  return {
    v: 1,
    lastPolledAt: saved === null ? 0 : Math.min(saved.updatedAt ?? 0, deps.now()),
    cursor,
    since: saved === null ? nowSeconds : 0,
    seen: pruneSeen(saved?.seen ?? [], cursor - OVERLAP_SECONDS)
  };
};
var idleState = (state, now) => {
  const nowSeconds = now / 1e3;
  return fitState({ v: 1, lastPolledAt: now, cursor: nowSeconds, since: state.since, seen: pruneSeen(state.seen, nowSeconds - OVERLAP_SECONDS), ...state.token === void 0 ? {} : { token: state.token } });
};
var startWait = async (deps, args, directory) => {
  const parsed = parseConfig(args, deps.timezone);
  if (!parsed.ok) return parsed;
  const connected = await connect(deps, directory, parsed.config.tokenFile);
  if (!connected.ok) return connected;
  const { identity, token } = connected;
  return { ok: true, state: { ...resumeState(deps, checkpointKey(identity)), token }, label: token.team };
};
var searchSince = async (slack, floor, inChannel) => {
  const afterDay = searchAfterDay(floor);
  const found = [];
  for (let page = 1; page <= MAX_SEARCH_PAGES; page += 1) {
    const result = await slack.searchPage(afterDay, page, inChannel);
    found.push(...result.matches);
    if (result.matches.length === 0 || page >= result.pages) return { found, capped: false };
    const oldest = Math.min(...result.matches.map((match) => Number(match.ts)));
    if (oldest <= floor) return { found, capped: false };
  }
  return { found, capped: true };
};
var describe = async (slack, filter, userId, locate, fresh) => {
  const messages = [];
  const mentionNames = /* @__PURE__ */ new Map();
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
      at: new Date(Number(found.ts) * 1e3).toISOString(),
      conversationId: where.id,
      conversation: where.label,
      dm: where.dm,
      authorId: found.userId,
      author: author?.name ?? found.username ?? "bot",
      permalink: found.permalink,
      text: cleanText(found.text, mentionNames)
    });
  }
  return messages;
};
var deliver = (deps, delivery) => {
  const { identity, messages, now } = delivery;
  const nowSeconds = now / 1e3;
  const file = deps.store.writeDelivery({ generatedAt: new Date(now).toISOString(), workspace: identity.team, userId: identity.userId, ...delivery.extra, capped: delivery.capped, count: messages.length, messages }, now, delivery.waitId);
  deps.store.writeCheckpoint(delivery.key, { cursor: nowSeconds, seen: pruneSeen([...delivery.state.seen, ...messages.filter((message) => message.parent !== true).map((message) => message.ts)], nowSeconds - OVERLAP_SECONDS), updatedAt: now });
  return file;
};
var checkWait = async (deps, wait) => {
  const parsed = parseConfig(wait.args, deps.timezone);
  if (!parsed.ok) return { id: wait.id, fired: false };
  const { config } = parsed;
  const now = deps.now();
  const nowSeconds = now / 1e3;
  const state = readState(wait.state) ?? { v: 1, lastPolledAt: 0, cursor: nowSeconds, since: nowSeconds, seen: [] };
  if (!isActive(now, config) || !intervalElapsed(now, state.lastPolledAt, config.minIntervalMs)) return { id: wait.id, fired: false };
  const gate = await reconnect(deps, wait.id, state);
  if (!gate.ok) return gate.outcome;
  const { slack, identity, token } = gate;
  const members = await slack.memberConversations();
  const floor = Math.max(state.cursor - OVERLAP_SECONDS, state.since);
  const { found, capped } = await searchSince(slack, floor);
  const seen = new Set(state.seen);
  const fresh = freshMessages(found.filter((match) => members.has(match.channelId)), floor, seen);
  const locate = async (match) => {
    const conversation = members.get(match.channelId);
    if (conversation === void 0) return null;
    const partner = conversation.dm && conversation.userId !== null ? (await slack.user(conversation.userId)).name : null;
    if (!matchesChannels(config.channels, conversation, partner)) return null;
    return { id: conversation.id, label: conversationLabel(conversation, partner), dm: conversation.dm || conversation.mpim };
  };
  const messages = await describe(slack, config, identity.userId, locate, fresh);
  if (messages.length === 0) return { id: wait.id, fired: false, state: idleState(state, now) };
  const file = deliver(deps, { waitId: wait.id, key: checkpointKey(identity), identity, state, messages, capped, now });
  return { id: wait.id, fired: true, summary: buildSummary(messages, file, channelHeader(messages, capped, token.team)) };
};

// src/service/thread-watch.ts
var MAX_REPLY_PAGES = 10;
var REPLY_PAGE_SIZE = 200;
var threadKey = (identity, ref) => `thread:${identity.teamId}:${identity.userId}:${ref.channelId}:${ref.threadTs}`;
var repliesSince = async (slack, ref, floor) => {
  const found = [];
  let cursor = "";
  for (let page = 1; page <= MAX_REPLY_PAGES; page += 1) {
    const result = await slack.repliesPage(ref, { oldest: floor, limit: REPLY_PAGE_SIZE, cursor });
    found.push(...result.messages.filter((message) => message.ts !== ref.threadTs));
    if (result.next === "") return { found, capped: false };
    cursor = result.next;
  }
  return { found, capped: true };
};
var searchThread = async (slack, ref, floor) => {
  const { found, capped } = await searchSince(slack, floor, ref.channelId);
  return { found: found.filter((message) => message.ts !== ref.threadTs && permalinkThreadTs(message.permalink) === ref.threadTs), capped };
};
var threadSince = async (slack, ref, floor) => {
  if (!slack.repliesBlocked()) {
    try {
      return await repliesSince(slack, ref, floor);
    } catch (e) {
      if (!(e instanceof SlackError && e.code === "missing_scope")) throw e;
    }
  }
  return searchThread(slack, ref, floor);
};
var startThread = async (deps, args, directory) => {
  const parsed = parseThreadConfig(args, deps.timezone);
  if (!parsed.ok) return parsed;
  const { thread } = parsed.config;
  const connected = await connect(deps, directory, parsed.config.tokenFile);
  if (!connected.ok) return connected;
  const { slack, identity, token } = connected;
  try {
    await slack.repliesPage(thread, { limit: 1 }, AbortSignal.timeout(8e3));
  } catch (e) {
    if (!(e instanceof SlackError)) return { ok: false, error: e instanceof Error ? e.message : String(e) };
    if (e.code !== "missing_scope") return { ok: false, error: `Slack could not read that thread (${e.code}). Check the permalink and that the token's owner can see the conversation.` };
  }
  return { ok: true, state: { ...resumeState(deps, threadKey(identity, thread)), token }, label: `Thread ${thread.channelId} ${thread.threadTs}` };
};
var checkThread = async (deps, wait) => {
  const parsed = parseThreadConfig(wait.args, deps.timezone);
  if (!parsed.ok) return { id: wait.id, fired: false };
  const { config } = parsed;
  const ref = config.thread;
  const now = deps.now();
  const nowSeconds = now / 1e3;
  const state = readState(wait.state) ?? { v: 1, lastPolledAt: 0, cursor: nowSeconds, since: nowSeconds, seen: [] };
  if (!isActive(now, config) || !intervalElapsed(now, state.lastPolledAt, config.minIntervalMs)) return { id: wait.id, fired: false };
  const gate = await reconnect(deps, wait.id, state);
  if (!gate.ok) return gate.outcome;
  const { slack, identity, token } = gate;
  const floor = Math.max(state.cursor - OVERLAP_SECONDS, state.since);
  const { found, capped } = await threadSince(slack, ref, floor);
  const fresh = freshMessages(found, floor, new Set(state.seen));
  let members = null;
  const locate = async (match) => {
    members ??= await slack.memberConversations();
    const conversation = members.get(match.channelId);
    if (conversation === void 0) return { id: match.channelId, label: `#${match.channelName}`, dm: false };
    const partner = conversation.dm && conversation.userId !== null ? (await slack.user(conversation.userId)).name : null;
    return { id: conversation.id, label: conversationLabel(conversation, partner), dm: conversation.dm || conversation.mpim };
  };
  const replies = await describe(slack, config, identity.userId, locate, fresh);
  if (replies.length === 0) return { id: wait.id, fired: false, state: idleState(state, now) };
  const messages = [...replies];
  if (config.includeParent && !slack.repliesBlocked()) {
    const root = await rootMessage(deps, slack, ref);
    const [parent] = root === null ? [] : await describe(slack, { ignoreOwn: false, ignoreBots: false }, identity.userId, locate, [root]);
    if (parent !== void 0) messages.unshift({ ...parent, parent: true });
  }
  const file = deliver(deps, { waitId: wait.id, key: threadKey(identity, ref), identity, state, messages, capped, now, extra: { thread: { channelId: ref.channelId, threadTs: ref.threadTs } } });
  return { id: wait.id, fired: true, summary: buildSummary(messages, file, threadHeader(messages, ref.threadTs, capped, token.team)) };
};
var rootMessage = async (deps, slack, ref) => {
  try {
    const { messages } = await slack.repliesPage(ref, { limit: 1 });
    return messages.find((message) => message.ts === ref.threadTs) ?? null;
  } catch (e) {
    deps.log(`slack-watch: cannot read the thread root: ${e instanceof Error ? e.message : String(e)}`);
    return null;
  }
};

// src/service/app.ts
var ROUTES = {
  "new-messages": "channel",
  thread: "thread"
};
var routeOf = (type) => Object.hasOwn(ROUTES, type) ? ROUTES[type] : void 0;
var failure = (e) => {
  const message = e instanceof Error ? e.message : String(e);
  return [e instanceof SlackError && e.code === "ratelimited" ? 429 : 502, { message }];
};
var createApp = (deps) => ({
  handle: async (method, path, body) => {
    if (method === "GET" && path === "/health") return [200, { ok: true }];
    if (method === "POST" && path === "/waits/start") {
      const request = readWaitStartRequest(body);
      if (request === null) return [400, { message: "Not a wait start request" }];
      const route = routeOf(request.wait.type);
      if (route === void 0) return [200, { ok: false, error: `Unknown wait type ${request.wait.type}` }];
      const { args, session } = request.wait;
      const directory = session?.directory ?? null;
      return [200, route === "channel" ? await startWait(deps, args, directory) : await startThread(deps, args, directory)];
    }
    if (method === "POST" && path === "/waits/check") {
      const request = readWaitCheckRequest(body);
      if (request === null) return [400, { message: "Not a wait check request" }];
      const results = [];
      try {
        for (const wait of request.waits) {
          const route = routeOf(wait.type);
          if (route === void 0) continue;
          results.push(route === "channel" ? await checkWait(deps, wait) : await checkThread(deps, wait));
        }
      } catch (e) {
        deps.log(`slack-watch: check failed: ${e instanceof Error ? e.message : String(e)}`);
        return failure(e);
      }
      return [200, { results }];
    }
    return [404, { message: "Not found" }];
  }
});

// src/service/store.ts
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
var DELIVERIES_KEPT = 20;
var THREAD_PREFIX = "thread:";
var THREAD_KEPT_MS = 30 * 864e5;
var isCheckpoint = (value) => {
  const entry = value;
  return entry !== null && typeof entry === "object" && typeof entry.cursor === "number" && Array.isArray(entry.seen) && entry.seen.every((ts) => typeof ts === "string");
};
var createStore = (dir, log2 = () => {
}) => {
  const checkpointFile = join(dir, "checkpoints.json");
  const deliveries = join(dir, "deliveries");
  const readAll = () => {
    if (!existsSync(checkpointFile)) return {};
    try {
      const parsed = JSON.parse(readFileSync(checkpointFile, "utf8"));
      return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (e) {
      log2(`slack-watch: checkpoints.json is unreadable and is being started over: ${e instanceof Error ? e.message : String(e)}`);
      return {};
    }
  };
  return {
    readCheckpoint: (key) => {
      const entry = readAll()[key];
      return isCheckpoint(entry) ? entry : null;
    },
    writeCheckpoint: (key, checkpoint) => {
      mkdirSync(dir, { recursive: true });
      const temp = `${checkpointFile}.tmp`;
      const all = { ...readAll(), [key]: checkpoint };
      for (const [name, entry] of Object.entries(all)) {
        if (name.startsWith(THREAD_PREFIX) && isCheckpoint(entry) && entry.updatedAt < checkpoint.updatedAt - THREAD_KEPT_MS) delete all[name];
      }
      writeFileSync(temp, JSON.stringify(all, null, 2), { mode: 384 });
      renameSync(temp, checkpointFile);
    },
    writeDelivery: (payload, at, waitId) => {
      mkdirSync(deliveries, { recursive: true });
      const stamp = new Date(at).toISOString().replace(/[:.]/g, "-");
      const file = join(deliveries, `${stamp}-${waitId.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 12)}.json`);
      writeFileSync(file, JSON.stringify(payload, null, 2), { mode: 384 });
      chmodSync(file, 384);
      for (const old of readdirSync(deliveries).filter((name) => name.endsWith(".json")).sort().slice(0, -DELIVERIES_KEPT)) rmSync(join(deliveries, old), { force: true });
      return file;
    }
  };
};

// src/service/token-file.ts
import { execFile } from "node:child_process";
import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { basename, dirname, isAbsolute, join as join2, relative, resolve, sep } from "node:path";
var DEFAULT_TOKEN_FILE = ".openchamber/slack-token";
var GIT_TIMEOUT_MS = 3e3;
var TOKEN_FILE_MAX_BYTES = 4096;
var gitInfo = (directory) => new Promise((done) => {
  execFile("git", ["-C", directory, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { timeout: GIT_TIMEOUT_MS, encoding: "utf8" }, (error, stdout) => {
    const [toplevel = "", commonDir = ""] = error === null ? stdout.trim().split("\n") : [];
    done(toplevel !== "" && commonDir !== "" ? { toplevel, commonDir } : null);
  });
});
var isInside = (path, root) => {
  const rel = relative(root, path);
  return rel === "" || !rel.startsWith(`..${sep}`) && rel !== ".." && !isAbsolute(rel);
};
var realOrNull = async (path) => {
  try {
    return await realpath(path);
  } catch {
    return null;
  }
};
var ancestry = (directory, home, toplevel = null) => {
  const stop = isInside(directory, home) ? home : toplevel !== null && isInside(directory, toplevel) ? dirname(toplevel) : dirname(directory);
  const chain = [];
  for (let dir = directory; dir !== stop && isInside(dir, stop) && dir !== dirname(dir); dir = dirname(dir)) chain.push(dir);
  return chain.filter((dir) => !isInside(home, dir));
};
var allowedRoots = async (directory, home, git) => {
  const realDir = await realOrNull(directory);
  if (realDir === null) return [];
  const realHome = await realOrNull(home) ?? resolve(home);
  const info = await git(realDir);
  const toplevel = info === null ? null : await realOrNull(info.toplevel);
  const main = info === null || basename(info.commonDir) !== ".git" ? null : await realOrNull(dirname(info.commonDir));
  const projects = [realDir, main].filter((dir) => dir !== null && !isInside(realHome, dir));
  const dirs = ancestry(realDir, realHome, toplevel);
  if (main !== null) {
    for (const dir of ancestry(main, realHome, main)) if (!dirs.includes(dir)) dirs.push(dir);
  }
  return dirs.map((dir) => ({ dir, project: projects.includes(dir) }));
};
var isFile = async (path) => {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
};
var confinement = (root, name) => {
  if (root.project) return root.dir;
  const [first = ""] = name.split(/[\\/]/);
  return first.startsWith(".") && first !== "." && first !== ".." && name.includes("/") ? join2(root.dir, first) : null;
};
var outside = (roots) => `Give a path inside ${roots.filter((root) => root.project).map((root) => root.dir).join(" or ")}.`;
var findTokenFile = async (directory, tokenFile, home, git = gitInfo) => {
  if (directory === null || directory === "") return { ok: false, error: "This session has no project folder, so there is no Slack token file to read. Start the wait from a session that works in a project." };
  const roots = await allowedRoots(directory, home, git);
  if (roots.length === 0) return { ok: false, error: "The session folder is your home folder or cannot be read, so no Slack token file is looked up there. Start the wait from a session in a project folder." };
  const name = tokenFile.trim() || DEFAULT_TOKEN_FILE;
  if (isAbsolute(name)) {
    const real = await realOrNull(name) ?? join2(await realOrNull(dirname(name)) ?? dirname(resolve(name)), basename(name));
    if (!roots.some((root) => root.project && isInside(real, root.dir))) return { ok: false, error: `tokenFile ${name} is outside this session's project. ${outside(roots)}` };
    if (!await isFile(real)) return { ok: false, error: `No Slack token file found at ${name}.` };
    return { ok: true, file: real };
  }
  if (name.split(/[\\/]/).includes("..")) return { ok: false, error: `tokenFile ${name} must not contain .. segments. ${outside(roots)}` };
  const tried = [];
  for (const root of roots) {
    const area = confinement(root, name);
    if (area === null) continue;
    const candidate = resolve(root.dir, name);
    if (!isInside(candidate, area) || tried.includes(candidate)) continue;
    tried.push(candidate);
    if (!await isFile(candidate)) continue;
    const real = await realOrNull(candidate);
    if (real === null || !isInside(real, area)) {
      return { ok: false, error: `The Slack token file ${candidate} points outside ${area}. Put the token in a plain file there instead of a link.` };
    }
    return { ok: true, file: real };
  }
  return { ok: false, error: `No Slack token file found. Looked for: ${tried.join(", ")}. Put the Slack user token (xoxp-\u2026) alone in ${resolve(roots[0]?.dir ?? "", name)} (chmod 600, gitignored).` };
};
var readTokenFile = async (file, known) => {
  const info = await lstat(file).catch(() => null);
  if (info === null) throw new Error(`The Slack token file ${file} is gone. Put the token back or start a new wait.`);
  if (!info.isFile()) throw new Error(`The Slack token file ${file} is no longer a plain file.`);
  if (info.size > TOKEN_FILE_MAX_BYTES) throw new Error(`The Slack token file ${file} is too big to hold only a token.`);
  if (known !== void 0 && known.mtimeMs === info.mtimeMs) return known;
  const token = (await readFile(file, "utf8")).trim();
  if (token === "" || /\s/.test(token)) throw new Error(`The Slack token file ${file} must hold only the Slack user token.`);
  return { token, mtimeMs: info.mtimeMs };
};

// src/service/main.ts
var PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
var DATA_DIR = process.env.OPENCHAMBER_SERVICE_DATA_DIR ?? join3(tmpdir(), "openchamber-slack-watch");
var BODY_MAX = 512 * 1024;
var log = (line) => console.error(line);
var store = createStore(DATA_DIR, log);
var clients = /* @__PURE__ */ new Map();
var slackFor = async (file) => {
  const cached = clients.get(file);
  const { token, mtimeMs } = await readTokenFile(file, cached);
  if (cached !== void 0 && cached.token === token) {
    cached.mtimeMs = mtimeMs;
    return cached.slack;
  }
  const slack = createSlack({ token, fetch });
  clients.set(file, { mtimeMs, token, slack });
  return slack;
};
var app = createApp({
  findToken: (directory, tokenFile) => findTokenFile(directory, tokenFile, homedir()),
  slack: slackFor,
  store,
  now: Date.now,
  timezone: systemTimezone(),
  log
});
var readBody = (req) => new Promise((resolve2, reject) => {
  const chunks = [];
  let size = 0;
  req.on("data", (chunk) => {
    size += chunk.length;
    if (size > BODY_MAX) reject(new Error("Body too large"));
    else chunks.push(chunk);
  });
  req.on("end", () => resolve2(Buffer.concat(chunks).toString("utf8")));
  req.on("error", reject);
});
var send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    send(res, 401, { message: "Unauthorized" });
    return;
  }
  const path = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
  readBody(req).then((body) => app.handle(req.method ?? "GET", path, body)).then(([status, body]) => send(res, status, body)).catch((e) => send(res, 500, { message: e instanceof Error ? e.message : String(e) }));
}).listen(PORT, "127.0.0.1");
