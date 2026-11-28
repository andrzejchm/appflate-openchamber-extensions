# AGENTS.md

Build and maintain this OpenChamber extension with `@openchamber/sdk`. It has two parts: a sandboxed panel/page and a Node service that the host runs. Before you use a host API that this code doesn't use yet, read the SDK docs in `node_modules/@openchamber/sdk/` (`API.md`, `GUEST_SERVICES.md`, `DOCUMENTATION.md`).

## Route by path

| When touching | Rules |
|---|---|
| `package.json` → `openchamber` | Manifest. A new capability or permission makes every user approve the extension again, so name the change in the commit message. |
| `src/shared.ts` | Wire types shared by the panel and the service. Change both sides in the same commit. |
| `src/service/main.ts` | Store discovery, watching, the `bd export` cache, `POST /comment`, `POST /delegate`, `host.sessions.send` and `host.sessions.start`. Follow the `bd` rules below. |
| `src/service/beads.ts` | Pure parser from `bd export` JSONL to columns and details. MUST stay free of I/O. Cover every change with `test/beads.test.ts`. |
| `src/panel/main.ts` | Board, project picker, Focus mode, live updates. |
| `src/panel/detail.ts` | Bead detail sheet and comment composer. |
| `src/panel/markdown.ts` | Safe Markdown renderer. Cover every change with `test/markdown.test.ts`. |
| `src/panel/sessions.ts` | Session state from `onSessions`, rolled up over subagents. |
| `src/panel/i18n.ts` | Polish and English strings. |
| `src/panel/styles.ts` | CSS built only on the host's `--oc-*` tokens. |
| `panel/`, `service/` | Build output. Never hand-edit. Regenerate it with `npm run build`. |
| `dev/` | Fake host for local previews. It runs the real service. |

## Rules

- **MUST commit the built `panel/main.js` and `service/main.js` along with every source change.** OpenChamber installs from git and never compiles, so stale bundles ship stale code.
- **MUST pass `npm run check`** (typecheck, tests, build) before you commit.
- **MUST NOT run any `bd` command except `where`, `export` and `comments add`.** The extension is read-only apart from user comments. Add another write only when the owner asks for it.
- **`POST /delegate` MUST NOT write to `bd`.** It only starts a session; the agent claims the bead. Keep it to ready beads with no session, and keep the 10-minute duplicate guard.
- **MUST NOT test writes against real stores.** Use a throwaway store in a temp directory instead (see below).
- **MUST NOT poll `bd`.** One export costs about a second of CPU. To detect changes, watch the content of `.beads/embeddeddolt/<db>/.dolt/noms/manifest`: reads change only its mtime, writes change its content. `.beads/last-touched` stays the same when a comment is added.
- **MUST keep at most 3 `bd` processes running at once.** The page loads stores 3 at a time because host requests time out after 20 s.
- **MUST NOT use `innerHTML`.** Build DOM through `el()` and `markdown.ts`, because bead text comes from agents.
- **MUST add every UI string to both languages** in `i18n.ts`.
- **MUST store preferences in `host.storage`.** The frame has no origin, so `localStorage` doesn't persist.
- Resolve a project's store this way: if `<dir>/.beads/embeddeddolt` exists, use it as is; otherwise run `bd where --json`. Skip worktrees, because a repository has a single store.
- Read a bead's session from its assignee `opencode:<ses_…>`. Read worker sessions from the `ses_…` ids in its comments and notes.

## Preview locally

1. Run `npm install` once.
2. Run `node dev/harness.mjs [--dir <project>] [--running <session id>]`.
3. Open `http://127.0.0.1:47900/?dir=<project>`. Add `&phone=1`, `&theme=light` or `&locale=en` to check other layouts.

## Test a write

1. Create a store: `mkdir -p "$TMPDIR/beads-test" && cd "$TMPDIR/beads-test" && git init -q && bd init -q --prefix tb`.
2. Add beads with `bd create`, then claim one with `bd update <id> --status in_progress --assignee opencode:<ses_…>`.
3. Start the harness with `--dir "$TMPDIR/beads-test"`. The harness logs `sessions.send` calls to stdout.
4. Delete the directory when you're done.

## Release

1. Bump `version` in `package.json`. Installed copies offer an update only when this version is newer.
2. Run `npm run check`.
3. Commit the source and the built files, then push to `main`.
