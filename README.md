# Beads for OpenChamber

Read-only board of the [beads](https://github.com/gastownhall/beads) (`bd`) stores of your OpenChamber projects, with a link to the session that holds each bead.

- Opens from **Pages → Beads** (full screen) or the rail icon; works on the phone.
- One store per repository: projects and worktrees that share a store (`bd where`) show once.
- Columns: Ready, Waiting on dependency (open with an open `blocks` dependency), In progress, Blocked, Deferred, Done (last 14 days).
- **Open session** opens the session named by the bead's `assignee` (`opencode:<session id>`, set by `bd update --claim --actor`). Worker sessions are the `ses_…` ids found in comments and notes. Card dots show live state from OpenChamber: working, waiting for you, idle.
- Never writes: the service runs only `bd where` and `bd export`.

## Refresh without polling

`bd export` costs about a second of CPU per store, so the board never polls it. The service watches each store's Dolt `manifest` files; reads change their mtime but not their content, writes change the content. A changed manifest triggers one `bd export` for that store and a `changed` event to the open page. The page also compares versions every 4 minutes while visible, which keeps the service alive and catches a missed event.

## Develop

```bash
npm install
npm run check   # typecheck, tests, build
```

Install: OpenChamber → Settings → Extensions → Add → this folder, approve the local service. The built `panel/main.js` and `service/main.js` are committed because OpenChamber never compiles.
