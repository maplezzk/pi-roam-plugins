# My Swarm

A Pi Roam plugin modeled after `feishu-codex-bridge`'s `pi-swarm` adapter and the `my-swarm` workflow, reusing Pi Roam's native `pi.subagents` runtime instead of spawning child `pi` CLI processes.

## What it provides

- **Persistent Swarm board (`zzk.my-swarm.swarm`)**: stores title, active flag, channels, plan (`goal`, `threads`, `tasks`), members, messages (bounded to 500), workflow metadata (`phase`, `gates`, `artifacts`), and final summary in SQLite via Chord tables.
- **Agent tools (`zzk__my_swarm__swarm__*`)**:
  - `start` (supports `preset: "dev-e2e"`, reading `~/.config/feishu-codex-bridge/swarm-presets.json`, `<cwd>/.bridge/swarm-presets.json`, `BRIDGE_SWARM_PRESETS_PATH`, and built-in `dev-e2e`)
  - `status`, `title`, `plan`, `channel`
  - `add` (`inherit`, `share` git worktree on `swarm/<shortId>/<name>`, or `branch` local clone; returns `spawnArgs` ready for `tools.pi__subagents__tools__spawn`)
  - `post` / `read` (parses `@name`, `@group`, `@#channel`, `@all` and wakes bound subagents / `coordinator` via `SessionControl.send`)
  - `meta` (monotonic `updatedAt` merge for `phase`, `gates`, `artifacts`, http/https URL sanitization; mirrors Bridge `swarm_meta`)
  - `kill` / `finish` (non-destructive worktree inspection/cleanup — refuses to delete dirty or unmerged worktrees)
- **Live subagent sync**: watches `SessionSettings` in the session worker to auto-bind spawned subagent `conversation` keys and model info by matching `name`.
- **Native UI**: session header chip (`Swarm 3/6`), session side pane (`My Swarm`), and full thing view with Gate cards, clickable Artifacts, Board/Members/Plan tabs, alerts-only filter, human message composer, and **Open chat** buttons jumping straight into Pi Roam's native `SubagentPane`.

## Development

Uses Pi Roam's bundled Node (`>=26.15.1`):

```sh
npm install --ignore-scripts
npm run check
npm test
```

If using the bundled Node inside Pi Desktop:

```sh
"$BUNDLED_NODE" --test test/pure.test.ts
```

## Notes

- Git worktree creation (`share` / `branch`) runs locally on `This device` under `BRIDGE_PI_SWARM_ROOT`, `GWT_WORKTREE_ROOT/pi-swarms`, `WORKTREE_ROOT/pi-swarms`, or `~/GitWorktree/pi-swarms`.
- `zzk.my-swarm` provides coordination primitives and board visualization only; `code-reviewer` (`review_engine.py` + `tla_check.py`), `local-e2e-verify`, and Feishu report publishing remain in Skills and scripts.
