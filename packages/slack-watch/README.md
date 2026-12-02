# Slack watch for OpenChamber

An [OpenChamber](https://github.com/openchamber/openchamber) extension that lets an agent session sleep until new Slack messages arrive. While it sleeps, no model tokens are used. When messages show up, the session wakes once with the list of all of them, so the agent can act on them.

It offers one wait, `slack-watch/new-messages`. It reads Slack with a user token and never writes to Slack.

## What a wake looks like

The wake message names the count and the conversations, lists one line per message (conversation, author, permalink, first 120 characters), and gives the path of a JSON file with the full list. OpenChamber caps the message at 2000 characters, so a long list ends with `+K more in the file`. The agent reads the file for the rest:

```
7 new Slack messages in 3 conversations (#dev 4, DM @Ann 2, #ops 1).
Full list as JSON (ts, conversation, author, permalink, full text): <data dir>/deliveries/2026-12-02T10-00-00-000Z-wait_ab12.json
- #dev | Ann Example | https://acme.slack.com/archives/C0123/p1764… | Can someone look at the failing deploy?
…
+3 more in the file
```

The file holds `{ generatedAt, workspace, userId, capped, count, messages: [{ ts, at, conversationId, conversation, dm, authorId, author, permalink, text }] }`, oldest first. The extension keeps the last 20 files in its own data folder and deletes older ones.

## Install

OpenChamber cannot install one package from this monorepo's git URL (see the [root README](../../README.md#install)). Clone the repo, then **Settings → Extensions → Add** and enter the absolute path of `packages/slack-watch`. Approve what it asks for:

- **local service:** a small Node process that polls Slack. It needs no `exec` and declares no other permission. It calls `https://slack.com/api/` with `fetch`.
- **network:** this comes with the Slack settings card.
- **wake:** lets a wait end by sending one message to the session that started it.

## Set the token

1. Create a Slack app at <https://api.slack.com/apps> for your workspace.
2. Under **OAuth & Permissions → User Token Scopes**, add: `search:read`, `channels:read`, `groups:read`, `im:read`, `mpim:read`, `users:read`. These are all read-only.
3. Install the app to the workspace and copy the **User OAuth Token** (it starts with `xoxp-`).
4. Paste it into the **Slack user token** field of the Slack watch card in OpenChamber's Settings. The field is secret: it never reaches a page, and only the extension's service reads it. Ignore the separate "Connect" token box on that card; the extension does not use it.

Until a token is set, the card says so and starting a wait fails with the same hint.

## Start a wait

The agent starts it with the `openchamber` tool, ends its turn, and is woken once:

```json
{ "action": "wait.start", "parameters": { "source": "slack-watch/new-messages", "args": { "from": "08:30", "to": "16:30", "days": "1-5", "timezone": "Europe/Warsaw" } } }
```

A wake ends the wait. The agent starts a new one after it has handled the messages. `wait.list` shows the params.

| Param | Type | Default | Meaning |
|---|---|---|---|
| `minIntervalMinutes` | number | 2 | Fewest minutes between two Slack calls for this wait. Between 0.5 and 1440. |
| `from`, `to` | string | all day | Active window as `HH:mm`. Give both. `to` earlier than `from` runs past midnight. Outside the window nothing is checked; the messages wait for the window to open. |
| `days` | string | every day | ISO weekdays (1 Monday to 7 Sunday): `1-5` or `1,3,5`. For a window past midnight, the day is the one the window opened on. |
| `timezone` | string | system timezone | IANA name for `from`, `to` and `days`. |
| `ignoreOwn` | boolean | true | Skip messages the token's owner wrote. |
| `ignoreBots` | boolean | true | Skip bots, apps and webhooks. |
| `channels` | string | every conversation you are in | Comma separated channel names or ids. A DM matches the other person's name or its id. |

There is no `lookbackMinutes` param. OpenChamber allows at most 8 params per wait, and this was the least useful one: a wait with no saved checkpoint simply starts from now, so old backlog is never delivered.

## Which messages count

Slack's search finds messages in every conversation you can read. The extension keeps only conversations you are a member of (channels, private channels, DMs, group DMs), taken from `users.conversations` and cached for an hour. Author and conversation names are looked up with `users.info` and cached.

## Delivery and checkpoints

- **At most once.** When a wait fires, the extension saves a checkpoint (`checkpoints.json` in its data folder, one entry per Slack workspace and user) before it answers. If OpenChamber loses the wake after that, the messages are not sent again; the JSON file is the recovery path.
- **Between waits nothing is lost.** The next wait starts from the saved checkpoint, so messages that arrived while no wait was running are delivered with the first check. It reaches back at most 48 hours. With no checkpoint at all, a wait starts from now.
- **Late indexing.** Slack search lags behind posting and `after:` works on whole days. Each check searches from two days before its cursor and filters by exact timestamp. It re-reads the last 10 minutes and skips timestamps it already delivered, so a message indexed late is still found. A message indexed more than 10 minutes late is missed.
- **Search limit.** One check reads at most 10 pages of 100. If that is not enough for a long backlog, the oldest messages are missing and the wake says so.
- **Wait state.** The per-wait state (last poll, cursor, recent timestamps) is kept by OpenChamber and stays under 4096 characters.

## Errors

Rate limits (`ratelimited`, with `Retry-After`) and a refused token (`invalid_auth`, `not_authed`) fail the check. OpenChamber retries with a growing delay and ends the wait with a wake after 6 hours of failures. The service logs one line per failure without the token.

## Development

See [AGENTS.md](AGENTS.md).

```bash
npm install              # in the repo root
npm run check            # typecheck, build, tests, openchamber-guest-check
```

## License

MIT
