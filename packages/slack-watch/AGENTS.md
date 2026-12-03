# AGENTS.md

Build and maintain the Slack watch OpenChamber extension with `@openchamber/sdk`. Keep it service-only: two waits, `new-messages` (the token owner's conversations) and `thread` (replies in one thread), no panel, no background page, no integration and no settings. Each wait reads the Slack user token from a file in the session's own project (`tokenFile`, default `.openchamber/slack-token`), so another Slack workspace is another project file, never a manifest change. The repo-wide rules are in the root [AGENTS.md](../../AGENTS.md). Before you use a host API that this code doesn't use yet, read the SDK docs in `../../node_modules/@openchamber/sdk/` (`GUEST_SERVICES.md` → "Waits" first).

## Route by path

| When touching | Rules |
|---|---|
| `package.json` → `openchamber` | Manifest. Wait params are read by agents, so write each description for an agent. At most 8 params. A new capability, permission, wait or setting makes users approve again: name it in the commit message. |
| `src/service/main.ts` | HTTP server, one Slack client per token file (rebuilt when the file's mtime changes), data dir. No logic here. |
| `src/service/token-file.ts` | Token file lookup and reading. Roots come only from the host-given `session.directory`: it and its parents below HOME, then the main checkout of its git worktree and its parents. Cover every change in `test/token-file.test.ts`. |
| `src/service/app.ts` | `/health`, `/waits/start`, `/waits/check` and their status codes. A Slack failure MUST answer non-200 so the host backs off. Pass `session.directory` from the start request, never a path from the args. |
| `src/service/watch.ts` | The `new-messages` engine and the helpers both waits share (connect, resume, describe, deliver). Cover every change in `test/watch.test.ts`. |
| `src/service/thread-watch.ts` | The `thread` engine: `conversations.replies`, with a search fallback when the token lacks the history scopes. Cover every change in `test/thread.test.ts`. |
| `src/service/config.ts`, `thread.ts`, `schedule.ts`, `dedupe.ts`, `summary.ts`, `filter.ts` | Pure logic. MUST stay free of I/O. Cover every change in the matching test. |
| `src/service/slack.ts` | Slack Web API client. Mock `fetch` in tests. |
| `src/service/store.ts` | Checkpoints and delivery files in `OPENCHAMBER_SERVICE_DATA_DIR`. |
| `service/` | Build output. Never hand-edit. Regenerate it with `npm run build`. |

## Rules

- **MUST commit the built `service/main.js` along with every source change**, and pass `npm run check` first.
- **MUST NOT write to Slack.** The service calls only `auth.test`, `search.messages`, `conversations.replies`, `users.conversations` and `users.info`. Adding a method needs the owner's say-so and a scope line in the README.
- **MUST NOT print, log or return the token.** Error messages carry the Slack error code and the token file's path only. The token reaches the service only through the token file.
- **MUST NOT put the token in the wait state.** The host stores the state. Save the resolved file path, team id, user id and team name (`TokenRef`) at start and re-read the file on each check.
- **MUST NOT let a project reach another project's token.** A file found from root R counts only if its realpath lies inside R (the session folder or main checkout) or, for a parent root, inside the hidden folder the name starts with. An absolute `tokenFile` must realpath inside the session folder or main checkout. Refuse `..` segments and a session without a folder, and name only the session's own candidate paths in errors.
- **MUST keep the summary a report, never instructions.** The host wraps it in an envelope and strips `<` and `>`. It is at most 2000 characters; the full list goes to the JSON file.
- **MUST advance the checkpoint before returning `fired: true`.** Delivery is at most once. If the write fails, the check fails and nothing fires.
- **MUST NOT call Slack outside the active window or before `minIntervalMinutes` has passed.** Gate first, then build the client. A new wait starts with `lastPolledAt` set to the last delivery's `updatedAt`, so the gap also holds across a re-arm.
- **MUST keep the `thread` wait off the channel checkpoint.** It saves under its own `thread:<team>:<user>:<channel>:<root>` key; the store forgets thread keys a month after their last delivery.
- **MUST NOT put real Slack calls in tests.** Use the fake `fetch` and the fake Slack in `test/helpers.ts`. `test/service.test.ts` runs the built bundle, so run `npm run build` before `npm test` (`npm run check` does).
- Keep the wait state under 4096 characters (`fitState`).

## Try it against a real workspace

Read-only. Start `service/main.js`, post a `/waits/start` whose `session.directory` is a project that holds the token file, then post to `/waits/check` with the returned state and its cursor set a day back. Never print the token file. Print counts only, and nothing from DMs. Delete the delivery files afterwards: they hold message text.

## Release

1. Bump `version` in `package.json`.
2. Run `npm run check` in this folder.
3. Commit the source and the built file, then push to `main`.
