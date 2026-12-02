# AGENTS.md

This is an npm-workspaces monorepo of OpenChamber extensions built with `@openchamber/sdk`. Each folder in `packages/` is its own OpenChamber package. Dependencies are hoisted: run `npm install` once, in the root.

## Route by path

Read the matching file before you change anything under that path.

| When touching | Read |
|---|---|
| `packages/beads/**` | [packages/beads/AGENTS.md](packages/beads/AGENTS.md) |
| `packages/slack-watch/**` | [packages/slack-watch/AGENTS.md](packages/slack-watch/AGENTS.md) |
| Root `package.json`, `README.md`, this file | The rules below |

## Rules

- **MUST commit each package's built bundles (`panel/main.js`, `service/main.js`) along with every source change.** OpenChamber never compiles, so stale bundles ship stale code. Never hand-edit them; run `npm run build`.
- **MUST pass `npm run check`** (typecheck, tests, build for every package) before you commit.
- **MUST bump the package's `version`** in its `package.json` when you release a change to it.
- **A new capability, permission, wait or setting in a manifest makes every user approve the extension again.** Name the change in the commit message.
- **MUST keep each package self-contained.** A package folder is what OpenChamber loads: its `package.json` carries the `openchamber` manifest, and its code must not import from another package. Shared code means copying it, not linking it.
- **MUST validate a manifest change** with `npx openchamber-guest-check packages/<name>`. It parses the manifest the way the host does and checks the built files exist.
- Read the SDK docs in `node_modules/@openchamber/sdk/` (`API.md`, `GUEST_SERVICES.md`, `DOCUMENTATION.md`) before using a host API the code doesn't use yet.
- This is a personal repo. Commit to `main`, no pull requests. Write commit messages as short imperative sentences.
- Never print or commit tokens. Test against live services only with a token loaded from the environment, and never write to them.

## Install story

OpenChamber's git and zip installs read the manifest at the root of the repo, so a package inside `packages/` cannot be installed from this repo's URL. Packages are installed from a local folder. Keep the README's Install section true if the host ever adds a subfolder option.
