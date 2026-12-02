// src/service/main.ts
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, watch } from "node:fs";
import { createServer } from "node:http";
import { dirname, join } from "node:path";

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
var SERVICE_HOST_PATH = "/service/call";
var OPENCHAMBER_HOST_CALLBACK_URL_ENV = "OPENCHAMBER_HOST_CALLBACK_URL";
var SERVICE_HOST_TIMEOUT_MS = 3e4;
var SERVICE_SCHEDULE_IDLE_MS = 10 * 6e4;
var MENTIONS_IDLE_MS = 10 * 6e4;
var ServiceHostError = class extends Error {
  code;
  status;
  constructor(message, code, status) {
    super(message);
    this.name = "ServiceHostError";
    this.code = code;
    this.status = status;
  }
};
var createServiceHost = ({ env }) => {
  const call = async (method, input) => {
    const base = env[OPENCHAMBER_HOST_CALLBACK_URL_ENV];
    const token = env.OPENCHAMBER_SERVICE_TOKEN;
    if (!base || !token)
      throw new ServiceHostError("This service was not started by OpenChamber.", "HOST_UNAVAILABLE", 0);
    let response;
    try {
      response = await fetch(`${base.replace(/\/+$/, "")}${SERVICE_HOST_PATH}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ method, input }),
        signal: AbortSignal.timeout(SERVICE_HOST_TIMEOUT_MS)
      });
    } catch {
      throw new ServiceHostError("OpenChamber did not answer.", "HOST_UNAVAILABLE", 0);
    }
    const body = await response.json().catch(() => null);
    if (response.ok && body?.result !== void 0)
      return body.result;
    throw new ServiceHostError(body?.error?.message ?? `OpenChamber answered HTTP ${response.status}.`, body?.error?.code ?? "HOST_UNAVAILABLE", response.status);
  };
  return {
    sessions: {
      start: (input) => call("sessions.start", input),
      send: (sessionId, prompt) => call("sessions.send", { sessionId, prompt }),
      retry: (sessionId) => call("sessions.retry", { sessionId }),
      status: (sessionId) => call("sessions.status", { sessionId }),
      lastReply: (sessionId) => call("sessions.lastReply", { sessionId }),
      stop: (sessionId) => call("sessions.stop", { sessionId }),
      answerPermission: (sessionId, requestId, answer) => call("sessions.answerPermission", { sessionId, requestId, ...answer }),
      answerForm: (sessionId, formId, values, message) => call("sessions.answerForm", { sessionId, formId, values, ...message === void 0 ? {} : { message } })
    },
    setInstructions: (directory, text) => call("instructions.set", { directory, text }),
    emit: (topic, data) => call("panels.emit", { topic, data }),
    readSettings: () => call("settings.read", {}).then(({ settings }) => settings),
    needsConfiguration: (message) => call("status.set", { needsConfiguration: message }),
    setMark: (target, mark) => call("marks.set", { target, mark })
  };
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

// src/service/beads.ts
var DONE_DAYS = 14;
var DAY_MS = 24 * 60 * 60 * 1e3;
var NEXT_MAX = 240;
var WORKERS_MAX = 5;
var SESSION_ID = /ses_[A-Za-z0-9]{16,}/g;
var ASSIGNEE_SESSION = /^opencode:(ses_[A-Za-z0-9]{16,})$/;
var NEXT = /Next:\s*([^\n]+)/g;
var str = (value) => typeof value === "string" && value !== "" ? value : null;
var lastNext = (text) => {
  let found = null;
  for (const match of text.matchAll(NEXT)) found = match[1].trim();
  if (found === null || found === "") return null;
  return found.length > NEXT_MAX ? `${found.slice(0, NEXT_MAX - 1)}\u2026` : found;
};
var columnOf = (status, waiting) => {
  if (status === "closed") return "done";
  if (status === "in_progress" || status === "hooked") return "in_progress";
  if (status === "blocked") return "blocked";
  if (status === "deferred") return "deferred";
  if (status === "open") return waiting ? "waiting" : "ready";
  return "other";
};
var byPriority = (a, b) => (a.priority ?? 9) - (b.priority ?? 9) || b.blocks.length - a.blocks.length || (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
var parseExport = (jsonl, now = Date.now()) => {
  const rows = [];
  for (const line of jsonl.split("\n")) {
    if (line.trim() === "") continue;
    const row = JSON.parse(line);
    if (row._type !== void 0 && row._type !== "issue") continue;
    if (row.status === "tombstone") continue;
    rows.push(row);
  }
  const status = /* @__PURE__ */ new Map();
  const title = /* @__PURE__ */ new Map();
  for (const row of rows) {
    status.set(String(row.id), String(row.status ?? ""));
    title.set(String(row.id), String(row.title ?? ""));
  }
  const dependents = /* @__PURE__ */ new Map();
  const depsOf = (row) => Array.isArray(row.dependencies) ? row.dependencies : [];
  for (const row of rows) {
    for (const dep of depsOf(row)) {
      const target = String(dep.depends_on_id ?? "");
      const list = dependents.get(target) ?? [];
      const id = String(row.id);
      list.push({ id, type: String(dep.type ?? ""), title: title.get(id) ?? null, status: status.get(id) ?? null });
      dependents.set(target, list);
    }
  }
  const details = /* @__PURE__ */ new Map();
  const board = [];
  let olderDone = 0;
  for (const row of rows) {
    const id = String(row.id);
    const rowStatus = String(row.status ?? "");
    const closedAt = str(row.closed_at);
    if (rowStatus === "closed") {
      const at = Date.parse(closedAt ?? str(row.updated_at) ?? "");
      if (!Number.isFinite(at) || now - at > DONE_DAYS * DAY_MS) {
        olderDone += 1;
        continue;
      }
    }
    const dependsOn = depsOf(row).map((dep) => {
      const target = String(dep.depends_on_id ?? "");
      return { id: target, type: String(dep.type ?? ""), title: title.get(target) ?? null, status: status.get(target) ?? null };
    });
    const waitingOn = dependsOn.filter((d) => d.type === "blocks" && d.status !== null && d.status !== "closed").map((d) => d.id);
    const rawComments = Array.isArray(row.comments) ? row.comments : [];
    const comments = rawComments.map((c) => ({ author: String(c.author ?? ""), text: String(c.text ?? ""), createdAt: String(c.created_at ?? "") })).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const notes = String(row.notes ?? "");
    let next = null;
    for (const comment of comments) {
      next = lastNext(comment.text);
      if (next !== null) break;
    }
    next ??= lastNext(notes);
    const assignee = str(row.assignee);
    const sessionId = assignee?.match(ASSIGNEE_SESSION)?.[1] ?? null;
    const workers = [];
    for (const text of [...comments.map((c) => c.text), notes]) {
      for (const match of text.matchAll(SESSION_ID)) {
        if (match[0] !== sessionId && !workers.includes(match[0])) workers.push(match[0]);
      }
    }
    const blocks = rowStatus === "closed" ? [] : (dependents.get(id) ?? []).filter((d) => d.type === "blocks" && d.status !== null && d.status !== "closed").map((d) => d.id);
    const updatedAt = str(row.updated_at);
    const activityAt = [updatedAt, comments[0]?.createdAt ?? null].reduce((a, b) => b !== null && b !== "" && (a === null || b > a) ? b : a, null);
    const kids = (dependents.get(id) ?? []).filter((d) => d.type === "parent-child");
    const children = kids.length === 0 ? null : { done: kids.filter((d) => d.status === "closed").length, total: kids.length };
    const labels = Array.isArray(row.labels) ? row.labels.map(String) : [];
    const summary = {
      id,
      title: String(row.title ?? ""),
      status: rowStatus,
      column: columnOf(rowStatus, waitingOn.length > 0),
      priority: typeof row.priority === "number" ? row.priority : null,
      type: String(row.issue_type ?? ""),
      labels,
      human: labels.includes("human"),
      assignee,
      sessionId,
      workers: workers.slice(0, WORKERS_MAX),
      waitingOn,
      blocks,
      next,
      commentCount: comments.length,
      children,
      updatedAt,
      activityAt,
      closedAt
    };
    board.push(summary);
    details.set(id, {
      ...summary,
      description: String(row.description ?? ""),
      notes,
      closeReason: str(row.close_reason),
      dependsOn,
      dependents: dependents.get(id) ?? [],
      comments
    });
  }
  board.sort(
    (a, b) => a.column === "done" && b.column === "done" ? (b.closedAt ?? "").localeCompare(a.closedAt ?? "") : byPriority(a, b)
  );
  return { details, board, olderDone };
};

// src/service/main.ts
var PORT = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var TOKEN = process.env.OPENCHAMBER_SERVICE_TOKEN ?? "";
var FALLBACK_MS = 6e4;
var DEBOUNCE_MS = 300;
var WHERE_TTL_MS = 5 * 6e4;
var COMMENT_MAX = 16e3;
var DELEGATE_WINDOW_MS = 10 * 6e4;
var delegated = /* @__PURE__ */ new Map();
var BD_CANDIDATES = [process.env.BD_BIN, "bd", "/opt/homebrew/bin/bd", "/usr/local/bin/bd"].filter((v) => !!v);
var host = createServiceHost({ env: process.env });
var whereCache = /* @__PURE__ */ new Map();
var boards = /* @__PURE__ */ new Map();
var loading = /* @__PURE__ */ new Map();
var watched = /* @__PURE__ */ new Map();
var bdBin = null;
var BD_PARALLEL = 3;
var active = 0;
var queue = [];
var run = async (bin, args, cwd) => {
  if (active >= BD_PARALLEL) await new Promise((resolve) => queue.push(resolve));
  active += 1;
  try {
    return await new Promise((resolve, reject) => {
      execFile(bin, args, { cwd, maxBuffer: 256 * 1024 * 1024, timeout: 6e4 }, (error, stdout, stderr) => {
        if (error) reject(new Error(String(stderr).trim() || error.message));
        else resolve(String(stdout));
      });
    });
  } finally {
    active -= 1;
    queue.shift()?.();
  }
};
var bd = async (args, cwd) => {
  if (bdBin !== null) return run(bdBin, args, cwd);
  let last = null;
  for (const bin of BD_CANDIDATES) {
    try {
      const out = await run(bin, args, cwd);
      bdBin = bin;
      return out;
    } catch (e) {
      last = e;
      if (!(e instanceof Error) || !/ENOENT/.test(e.message)) {
        bdBin = bin;
        throw e;
      }
    }
  }
  throw last instanceof Error ? last : new Error("bd not found");
};
var where = async (directory) => {
  const cached = whereCache.get(directory);
  if (cached !== void 0 && Date.now() - cached.at < WHERE_TTL_MS) return cached.where;
  let result = null;
  const local = join(directory, ".beads");
  if (existsSync(join(local, "embeddeddolt"))) {
    result = { store: local, prefix: "", database: join(local, "embeddeddolt") };
  } else if (existsSync(local)) {
    try {
      const raw = JSON.parse(await bd(["where", "--json"], directory));
      if (raw.path) result = { store: raw.path, prefix: raw.prefix ?? "", database: raw.database_path ?? join(raw.path, "embeddeddolt") };
    } catch {
      result = null;
    }
  }
  whereCache.set(directory, { at: Date.now(), where: result });
  return result;
};
var versionOf = (database) => {
  const hash = createHash("sha1");
  let found = false;
  try {
    for (const name of readdirSync(database).sort()) {
      const manifest = join(database, name, ".dolt", "noms", "manifest");
      if (!existsSync(manifest)) continue;
      hash.update(name).update(readFileSync(manifest));
      found = true;
    }
  } catch {
    found = false;
  }
  return found ? hash.digest("hex").slice(0, 16) : `t${Math.floor(Date.now() / FALLBACK_MS)}`;
};
var check = (entry) => {
  const version = versionOf(entry.database);
  if (version === entry.version) return;
  entry.version = version;
  host.emit("changed", { store: entry.store, version }).catch((e) => console.error("emit failed", e));
};
var ensureWatch = (store, database) => {
  const existing = watched.get(store);
  if (existing !== void 0) return existing;
  const entry = { store, database, version: versionOf(database), watcher: null, timer: null };
  try {
    entry.watcher = watch(database, { recursive: true }, (_event, file) => {
      if (file !== null && !String(file).endsWith("manifest")) return;
      if (entry.timer !== null) clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        entry.timer = null;
        check(entry);
      }, DEBOUNCE_MS);
    });
  } catch (e) {
    console.error("watch failed", database, e);
  }
  watched.set(store, entry);
  return entry;
};
setInterval(() => {
  for (const entry of watched.values()) check(entry);
}, FALLBACK_MS).unref();
var load = (store, database) => {
  const version = versionOf(database);
  const cached = boards.get(store);
  if (cached !== void 0 && cached.version === version) return Promise.resolve(cached);
  const pending = loading.get(store);
  if (pending !== void 0) return pending;
  const promise = bd(["export"], dirname(store)).then((out) => {
    const fresh = { version, parsed: parseExport(out) };
    boards.set(store, fresh);
    return fresh;
  }).finally(() => loading.delete(store));
  loading.set(store, promise);
  return promise;
};
var known = (store) => {
  const entry = watched.get(store);
  if (entry === void 0) throw Object.assign(new Error("Unknown store, list stores first"), { status: 404 });
  return entry;
};
var readBody = (req) => new Promise((resolve, reject) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    const text = Buffer.concat(chunks).toString("utf8");
    try {
      resolve(text === "" ? null : JSON.parse(text));
    } catch (e) {
      reject(e);
    }
  });
  req.on("error", reject);
});
var send = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};
var route = async (req, url) => {
  const path = `${req.method} ${url.pathname}`;
  if (path === "GET /health") return [200, { ok: true }];
  if (path === "POST /stores") {
    const body = await readBody(req);
    const directories = Array.isArray(body?.directories) ? body.directories.filter((d) => typeof d === "string") : [];
    const stores = /* @__PURE__ */ new Map();
    const found = await Promise.all(directories.map(async (d) => [d, await where(d)]));
    for (const [directory, w] of found) {
      if (w === null) continue;
      ensureWatch(w.store, w.database);
      const store = stores.get(w.store) ?? { store: w.store, prefix: w.prefix, directories: [] };
      store.directories.push(directory);
      stores.set(w.store, store);
    }
    return [200, { stores: [...stores.values()] }];
  }
  if (path === "GET /versions") {
    const versions = {};
    for (const entry of watched.values()) {
      entry.version = versionOf(entry.database);
      versions[entry.store] = entry.version;
    }
    return [200, { versions }];
  }
  if (path === "GET /board") {
    const entry = known(url.searchParams.get("store") ?? "");
    const { version, parsed } = await load(entry.store, entry.database);
    const body = { store: entry.store, version, beads: parsed.board, olderDone: parsed.olderDone };
    return [200, body];
  }
  if (path === "GET /bead") {
    const entry = known(url.searchParams.get("store") ?? "");
    const { parsed } = await load(entry.store, entry.database);
    const bead = parsed.details.get(url.searchParams.get("id") ?? "");
    return bead === void 0 ? [404, { message: "No such bead" }] : [200, { bead }];
  }
  if (path === "POST /comment") {
    const body = await readBody(req);
    const entry = known(typeof body?.store === "string" ? body.store : "");
    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (text === "" || text.length > COMMENT_MAX) return [400, { message: "Comment is empty or too long" }];
    const { parsed } = await load(entry.store, entry.database);
    const bead = parsed.details.get(typeof body?.id === "string" ? body.id : "");
    if (bead === void 0) return [404, { message: "No such bead" }];
    const cwd = dirname(entry.store);
    await bd(["comments", "add", bead.id, "--", text], cwd);
    check(watched.get(entry.store) ?? entry);
    const result = { added: true, notified: false, notifyError: null };
    if (body?.notify === true && bead.sessionId !== null) {
      const prompt = [
        `The user added a comment to bead ${bead.id} ("${bead.title}") from the Beads board in OpenChamber:`,
        "",
        text,
        "",
        `Read it in context with \`bd comments ${bead.id}\` (in ${cwd}) and take it into account in your work on this bead.`
      ].join("\n");
      try {
        await host.sessions.send(bead.sessionId, prompt);
        result.notified = true;
      } catch (e) {
        result.notifyError = e instanceof Error ? e.message : String(e);
      }
    }
    return [200, result];
  }
  if (path === "POST /delegate") {
    const body = await readBody(req);
    const entry = known(typeof body?.store === "string" ? body.store : "");
    const { parsed } = await load(entry.store, entry.database);
    const bead = parsed.details.get(typeof body?.id === "string" ? body.id : "");
    if (bead === void 0) return [404, { message: "No such bead" }];
    if (bead.column !== "ready" || bead.sessionId !== null) return [409, { message: "This bead is not ready or is already taken" }];
    const key = `${entry.store}|${bead.id}`;
    const earlier = delegated.get(key);
    if (earlier !== void 0 && Date.now() - earlier.at < DELEGATE_WINDOW_MS) {
      const already = { sessionId: earlier.sessionId, already: true };
      return [200, already];
    }
    const cwd = dirname(entry.store);
    const prompt = [
      `Take bead ${bead.id} ("${bead.title}") from the beads backlog in ${cwd}. The user started this session from the Beads board in OpenChamber.`,
      "",
      "Follow the working-beads-backlog skill if this project has it. Otherwise:",
      `1. Read it with \`bd show ${bead.id}\` and \`bd comments ${bead.id}\`.`,
      `2. Claim it before any work: \`bd update ${bead.id} --status in_progress --assignee opencode:<your session id>\`. If someone else already holds it, stop and say so.`,
      "3. Do the work, leave a comment with what you did and a `Next:` line, and close it when it is done."
    ].join("\n");
    const started = await host.sessions.start({ prompt, directory: cwd, title: `${bead.id} ${bead.title}`.slice(0, 120) });
    delegated.set(key, { sessionId: started.sessionId, at: Date.now() });
    const result = { sessionId: started.sessionId, already: false };
    return [200, result];
  }
  return [404, { message: "Not found" }];
};
createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    send(res, 401, { message: "Unauthorized" });
    return;
  }
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  route(req, url).then(([status, body]) => send(res, status, body)).catch((e) => {
    const status = typeof e.status === "number" ? e.status : 500;
    send(res, status, { message: e instanceof Error ? e.message : String(e) });
  });
}).listen(PORT, "127.0.0.1");
