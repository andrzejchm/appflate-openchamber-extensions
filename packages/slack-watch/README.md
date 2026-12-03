# Slack watch for OpenChamber

An [OpenChamber](https://github.com/openchamber/openchamber) extension that lets an agent session sleep until new Slack messages arrive. While it sleeps, no model tokens are used. When messages show up, the session wakes once with the list of all of them, so the agent can act on them.

It watches two Slack workspaces, **Stikky** and **Aurora**, each with its own user token. For each one it offers two waits: `new-messages` (new messages in the conversations you are in) and `thread` (new replies in one thread). The Stikky waits are `slack-watch/new-messages` and `slack-watch/thread`; the Aurora waits are `slack-watch/aurora-new-messages` and `slack-watch/aurora-thread`, with the same params. It reads Slack with user tokens and never writes to Slack.

## What a wake looks like

The wake message names the count and the conversations, lists one line per message (conversation, author, permalink, first 120 characters), and gives the path of a JSON file with the full list. OpenChamber caps the message at 2000 characters, so a long list ends with `+K more in the file`. The agent reads the file for the rest:

```
7 new Slack messages in 3 conversations (#dev 4, DM @Ann 2, #ops 1) in the Stikky Slack workspace.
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
2. Under **OAuth & Permissions → User Token Scopes**, add: `search:read`, `channels:read`, `groups:read`, `im:read`, `mpim:read`, `users:read`. These are all read-only. For the `thread` wait also add `channels:history`, `groups:history`, `im:history` and `mpim:history` (read-only too). Without them the `thread` wait still works through search, with the limits under [Watch one thread](#watch-one-thread).
3. Install the app to the workspace and copy the **User OAuth Token** (it starts with `xoxp-`).
4. Paste it into the **Slack user token** field of the Slack watch card in OpenChamber's Settings. The field is secret: it never reaches a page, and only the extension's service reads it. Ignore the separate "Connect" token box on that card; the extension does not use it.
5. For Aurora, repeat the steps in a second Slack app in the Aurora workspace and paste its token into the **Aurora Slack user token** field of the same card.

Until a workspace's token is set, starting one of its waits fails with the hint for that field. The Stikky token drives the card's "needs configuration" status; a missing Aurora token does not flag the card, so Stikky-only users see no change.

## Start a wait

The agent starts it with the `openchamber` tool, ends its turn, and is woken once:

```json
{ "action": "wait.start", "parameters": { "source": "slack-watch/new-messages", "args": { "from": "08:30", "to": "16:30", "days": "1-5", "timezone": "Europe/Warsaw" } } }
```

To watch the Aurora channel list instead, use `slack-watch/aurora-new-messages` with the same args:

```json
{ "action": "wait.start", "parameters": { "source": "slack-watch/aurora-new-messages", "args": { "from": "08:30", "to": "16:30", "days": "1-5", "timezone": "Europe/Warsaw", "minIntervalMinutes": 10 } } }
```

A wake ends the wait. The agent starts a new one after it has handled the messages. `wait.list` shows the params.

| Param | Type | Default | Meaning |
|---|---|---|---|
| `minIntervalMinutes` | number | 2 | At most one wake per this many minutes, and the fewest minutes between two Slack calls for this wait. It holds when the agent re-arms right after a wake: the new wait counts from the last delivery. Between 0.5 and 1440. |
| `from`, `to` | string | all day | Active window as `HH:mm`. Give both. `to` earlier than `from` runs past midnight. Outside the window nothing is checked; the messages wait for the window to open. |
| `days` | string | every day | ISO weekdays (1 Monday to 7 Sunday): `1-5` or `1,3,5`. For a window past midnight, the day is the one the window opened on. |
| `timezone` | string | system timezone | IANA name for `from`, `to` and `days`. |
| `ignoreOwn` | boolean | true | Skip messages the token's owner wrote. |
| `ignoreBots` | boolean | true | Skip bots, apps and webhooks. |
| `channels` | string | every conversation you are in | Comma separated channel names or ids. A DM matches the other person's name or its id. |

There is no `lookbackMinutes` param. OpenChamber allows at most 8 params per wait, and this was the least useful one: a wait with no saved checkpoint simply starts from now, so old backlog is never delivered.

## Watch one thread

`slack-watch/thread` wakes the session when a given thread gets new replies:

```json
{ "action": "wait.start", "parameters": { "source": "slack-watch/thread", "args": { "thread": "https://acme.slack.com/archives/C0123ABCD/p1796253686367809?thread_ts=1796224745.009029", "minIntervalMinutes": 5, "ignoreBots": false } } }
```

| Param | Type | Default | Meaning |
|---|---|---|---|
| `thread` | string | required | A Slack message permalink of any message in the thread, or `<channelId>:<thread_ts>`. The root is the permalink's `thread_ts` when present, otherwise the message in the path (`p1796253686367809` is ts `1796253686.367809`). A start with anything else is refused. |
| `minIntervalMinutes` | number | 2 | Same as the channel wait: at most one wake per N minutes, also across a re-arm. |
| `from`, `to` | string | all day | Same active window as the channel wait. |
| `timezone` | string | system timezone | IANA name for `from` and `to`. |
| `ignoreOwn` | boolean | true | Skip replies the token's owner wrote. |
| `ignoreBots` | boolean | true | Skip replies from bots, apps and webhooks. |
| `includeParent` | boolean | false | List the thread's root message first, as context, in the wake that delivers new replies. It never wakes the session alone, and the next wait delivers it again. |

There is no `days` param here: a wait takes at most 8 params, and a thread is watched for hours or days, not by weekday.

`slack-watch/aurora-thread` takes the same params for a thread in the Aurora workspace; its permalink must be an Aurora one.

The wake has the same shape as the channel wait: one header line (`2 new replies in the Slack thread 1796224745.009029 in #alerts in the Stikky Slack workspace.`), one line per reply, and the path of the JSON file (it adds `thread: { channelId, threadTs }`). A thread wait starts from its own checkpoint (saved per thread, never the channel one), so replies that came in between two waits are delivered and the gap since the last wake holds. Thread checkpoints are forgotten a month after their last delivery.

The service reads the replies with `conversations.replies`, which needs `channels:history`, `groups:history`, `im:history` and `mpim:history` (read-only). If the token lacks one (`missing_scope`), the service remembers it and falls back to `search.messages` limited to the thread's channel, keeping results whose permalink carries the thread. The fallback has the channel wait's search limits (late indexing, day-granular `after:`), cannot list the root (`includeParent` is skipped), and is untested for DMs and group DMs (the `in:` filter is built for channels), so give the token the history scopes if you can.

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
