# Changelog

## [0.1.0] - 2026-12-31

- Initial MVP modeled on `feishu-codex-bridge`'s `pi-swarm` and `my-swarm` workflow:
  - Persistent `zzk.my-swarm.swarm` board kind backed by SQLite
  - Pure workflow metadata normalization, monotonic merge, URL sanitization, and `dev-e2e` preset seeding
  - `@mention` parsing and `SessionControl.send` wake routing
  - Git workspace isolation (`inherit` / `share` worktree / `branch` local clone) with non-destructive cleanup
  - Auto-sync with native `pi.subagents` via `SessionSettings`
  - Session header chip, side pane, and full board view linking directly to `SubagentPane`
