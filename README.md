# Appflate OpenChamber extensions

Extensions for [OpenChamber](https://github.com/openchamber/openchamber), built with `@openchamber/sdk`. Each folder in `packages/` is a complete, self-contained OpenChamber package: its own manifest in `package.json`, and its built bundles committed, so nothing needs compiling after you clone.

## Packages

| Package | What it does | Needs |
|---|---|---|
| [`packages/beads`](packages/beads) | Board of [beads](https://github.com/gastownhall/beads) (`bd`) issues across your projects, with links to the sessions that hold them | OpenChamber 2.8.0+, `bd` on the `PATH` |
| [`packages/slack-watch`](packages/slack-watch) | Waits that sleep an agent session until new Slack messages (or new replies in one thread) arrive in the Stikky or Aurora workspace, then wake it with the list | OpenChamber 2.8.0+, a Slack user token per workspace with read scopes |

## Install

OpenChamber installs a package from a folder, a zip or a git repository, and it reads `package.json` at the **root** of what it gets. This repo's root is a workspace, not a package, so:

- **Installing from this repo's git URL does not work**, and neither does a zip of it. OpenChamber has no way to name a subfolder: it clones the whole repo and looks for the manifest at the top (or in a single top-level folder).
- **Install from a local folder.** Clone the repo, then open **Settings → Extensions → Add** and enter the absolute path of one package folder. Approve the permissions it lists.

```bash
git clone https://github.com/andrzejchm/appflate-openchamber-extensions.git
# Settings → Extensions → Add, then enter one of:
#   <clone>/packages/beads
#   <clone>/packages/slack-watch
```

A folder install runs from your clone. To update, run `git pull`; the committed bundles are what OpenChamber runs. Because a path install is not a git install, OpenChamber shows no update prompt for it.

The server can also register a folder directly: `POST /api/guests` with `{ "path": "<absolute folder>" }`.

## Development

```bash
npm install        # once, in the repo root
npm run check      # typecheck, tests and build for every package
```

Rules for changing anything here are in [AGENTS.md](AGENTS.md).

## License

MIT
