# AGENTS.md

Build and maintain the Slack watch OpenChamber extension with `@openchamber/sdk`. It is service-only: two waits per workspace, `new-messages` (a workspace's conversations) and `thread` (replies in one thread), for Stikky (`new-messages`, `thread`) and Aurora (`aurora-new-messages`, `aurora-thread`), and an integration card that holds both Slack tokens. The workspace of each wait id is in `src/service/app.ts` (`ROUTES`) and the workspaces are in `src/service/workspace.ts`. The repo-wide rules are in the root [AGENTS.md](../../AGENTS.md). Before you use a host API that this code doesn't use yet, read the SDK docs in `../../node_modules/@openchamber/sdk/` (`GUEST_SERVICES.md` → "Waits" first).

## Route by path

| When touching | Rules |
|---|---|
| `package.json` → `openchamber` | Manifest. Wait params are read by agents, so write each description for an agent. At most 8 params. A new capability, permission, wait or setting makes users approve again: name it in the commit message. |
| `src/service/main.ts` | HTTP server, token lookup through `readSettings()`, data dir. No logic here. |
| `src/service/app.ts` | `/health`, `/waits/start`, `/waits/check` and their status codes. A Slack failure MUST answer non-200 so the host backs off. |
| `src/service/watch.ts` | The `new-messages` engine and the helpers both waits share (connect, resume, describe, deliver). Cover every change in `test/watch.test.ts`. |
| `src/service/thread-watch.ts` | The `thread` engine: `conversations.replies`, with a search fallback when the token lacks the history scopes. Cover every change in `test/thread.test.ts`. |
| `src/service/config.ts`, `thread.ts`, `schedule.ts`, `dedupe.ts`, `summary.ts`, `filter.ts` | Pure logic. MUST stay free of I/O. Cover every change in the matching test. |
| `src/service/slack.ts` | Slack Web API client. Mock `fetch` in tests. |
| `src/service/store.ts` | Checkpoints and delivery files in `OPENCHAMBER_SERVICE_DATA_DIR`. |
| `background/index.html` | Empty page that satisfies the host's rule that an integration needs a frame. Never add UI here. |
| `service/` | Build output. Never hand-edit. Regenerate it with `npm run build`. |

## Rules

- **MUST commit the built `service/main.js` along with every source change**, and pass `npm run check` first.
- **MUST NOT write to Slack.** The service calls only `auth.test`, `search.messages`, `conversations.replies`, `users.conversations` and `users.info`. Adding a method needs the owner's say-so and a scope line in the README.
- **MUST NOT print, log or return the token.** Error messages carry the Slack error code only. The token reaches the service only through `readSettings()`.
- **MUST keep the summary a report, never instructions.** The host wraps it in an envelope and strips `<` and `>`. It is at most 2000 characters; the full list goes to the JSON file.
- **MUST advance the checkpoint before returning `fired: true`.** Delivery is at most once. If the write fails, the check fails and nothing fires.
- **MUST NOT call Slack outside the active window or before `minIntervalMinutes` has passed.** Gate first, then build the client. A new wait starts with `lastPolledAt` set to the last delivery's `updatedAt`, so the gap also holds across a re-arm.
- **MUST keep the `thread` wait off the channel checkpoint.** It saves under its own `thread:<team>:<user>:<channel>:<root>` key; the store forgets thread keys a month after their last delivery.
- **MUST NOT put real Slack calls in tests.** Use the fake `fetch` and the fake Slack in `test/helpers.ts`. `test/service.test.ts` runs the built bundle, so run `npm run build` before `npm test` (`npm run check` does).
- Keep the wait state under 4096 characters (`fitState`).

## Try it against a real workspace

Read-only. Load the user token into the environment without echoing it (`set -a && source <file> && set +a`), start `service/main.js` with a fake host that answers `settings.read`, and post to `/waits/check` with a state whose cursor is a day back. Print counts only, and nothing from DMs. Delete the delivery files afterwards: they hold message text.

## Release

1. Bump `version` in `package.json`.
2. Run `npm run check` in this folder.
3. Commit the source and the built file, then push to `main`.
