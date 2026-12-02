# Beads for OpenChamber

An [OpenChamber](https://github.com/btriapitsyn/openchamber) extension that shows the [beads](https://github.com/gastownhall/beads) (`bd`) issues of all your projects on one board. Every card links to the agent session that holds the bead, so you can jump straight into the work.

## What you get

- **A board per project, or all projects at once.** It covers every OpenChamber project that has a `.beads` store. Worktrees and clones that share a store show up once.
- **Columns:** Ready, Waiting on a dependency, In progress, Blocked, Deferred, and Done (the last 14 days, loaded when you expand it).
- **Focus mode** (on by default) keeps only what needs attention: beads waiting for you (the `human` label, or a session waiting on your answer), blocked beads, and beads ready to start.
- **Session links.** The **Open session** button opens the session named in the bead's assignee (`opencode:<session id>`). Worker sessions mentioned in comments (`ses_…`) appear as extra links. A dot on each card shows whether that session is working, waiting for you, idle, or gone.
- **Cards** show the id, priority, type, title, the last `Next:` line from the comments, epic progress (for example `3/5 closed`), and a **No movement N d** chip on in-progress beads nobody has touched for 3 days.
- **What blocks what.** A card shows which beads it waits on and a **Blocks N** chip when other open beads wait on it. Among beads of the same priority, the ones blocking others come first. Details list what the bead waits on, what it blocks, its epic and its subtasks.
- **Changed since your last visit.** Beads with a new comment or status since you last looked get a dot, and a bar above the board lets you show only those. Opening a bead marks it as seen.
- **Badge.** The rail icon shows how many beads wait for you (OpenChamber clears it when you open the panel).
- **Remembers the project** you picked last time.
- **Bead details** show the description, notes, dependencies and comments as rendered Markdown. Bead ids, session ids and links are clickable, and clicking the bead id copies it.
- **Hand to an agent.** A ready bead nobody holds has a **Hand to an agent** button in its details. It starts a new session in that project, asking it to claim and work the bead. A second click within 10 minutes opens the same session instead of starting another.
- **Abandoned work.** An in-progress bead whose session is archived or gone moves to **Waiting for you**.
- **Comments.** You can add a comment to a bead. If **Tell the session** is on, the session holding the bead also gets a message asking it to read the comment.
- **Search** by id, title, label, assignee or next step.
- **Works on the phone,** in Polish and English (it follows OpenChamber's language).

## Requirements

- OpenChamber 2.8.0 or newer.
- `bd` on the `PATH` of the machine running OpenChamber. The extension also looks in `/opt/homebrew/bin` and `/usr/local/bin`, and you can set `BD_BIN` to point at it.
- Projects with a beads store (`bd init`).

The session links rely on agents claiming beads with `opencode:<session id>` as the assignee, for example `bd update <id> --claim --actor opencode:$OPENCODE_SESSION_ID`.

## Install

Clone [appflate-openchamber-extensions](https://github.com/andrzejchm/appflate-openchamber-extensions), then in OpenChamber open **Settings → Extensions → Add** and enter the absolute path of the `packages/beads` folder. The built files are committed, so there is nothing to compile. OpenChamber cannot install a single package from a git URL of this monorepo; see the [root README](../../README.md#install).

Then approve the permissions it asks for:

- **sessions:** reads your session list and live status, and opens sessions.
- **local service, may run `bd`:** a small Node process that reads the stores.
- **session control:** sends the comment notice to a session, and starts a session when you click **Hand to an agent**. Nothing else uses it.

The board opens from **Pages → Beads**, or from its icon on the side rail. A path install runs from your clone, so `git pull` is the update.

## What it writes

Nothing, unless you add a comment. To read, the service runs only `bd where` and `bd export`. Adding a comment runs `bd comments add` on that one bead. **Hand to an agent** writes nothing itself: the session it starts claims the bead.

## How it stays fresh without polling

`bd export` takes about a second of CPU per store, so the board never polls it. The service watches each store's Dolt `manifest` files instead. Reading a store changes only their modification time, while a write changes their content. When the content changes, the service runs one `bd export` for that store and tells the open page to update. While the page is visible it also checks the version every 4 minutes, which catches a missed change.

## Development

See [AGENTS.md](AGENTS.md).

```bash
npm install                # in the repo root
npm run check              # typecheck, tests, build
node dev/harness.mjs       # preview at http://127.0.0.1:47900/ without OpenChamber
```

## License

MIT
