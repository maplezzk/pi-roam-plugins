# pi-roam-plugins

Personal collection of plugins for [Pi Roam](https://pi.dev/roam), organized as a multi-plugin workspace (`chord.plugins: ["packages/*"]`).

> 中文文档：[README.zh-CN.md](./README.zh-CN.md)

## Packages

| Package | Plugin ID | Description | Upstream |
| --- | --- | --- | --- |
| [`pi-edit-message`](./packages/pi-edit-message) | `syzygy.edit-message` | Edit any sent message in a session with workspace file checkpoints and rollback, without leaving trailing timestamp whitespace on bubbles. | Fork of [`Kadomis/pi-edit-message`](https://github.com/Kadomis/pi-edit-message) (`afd3596`) |
| [`pi-threads`](./packages/pi-threads) | `ultimate.threads` | Side conversation forked from any answer with full tools, prompt-cache reuse, one-click send-back to main, and agent-to-main notes. | Fork of [`HazAT/ultimate`](https://github.com/HazAT/ultimate/tree/roam/plugins/threads) (`1adaf3e`) |
| [`pi-overview`](./packages/pi-overview) | `firstpick.overview` | Session overview floating card (machine, worktree, PR, git, servers, subagents, usage limits, context) enhanced with live `ultimate.threads` side conversations. | Fork of [`Firstp1ck/pi-coding-agent-forge`](https://github.com/Firstp1ck/pi-coding-agent-forge/tree/main/pi-roam-overview) (`6d44566`) |
| [`pi-automation`](./packages/pi-automation) | `badlogic.automation` | One-off and recurring agent schedules that wake the calling conversation (main chat or side thread). | Fork of [`badlogic/pi-roam-automation`](https://github.com/badlogic/pi-roam-automation) (`c670285`) |
| [`pi-titles`](./packages/pi-titles) | `satochiche.titles` | Auto-generates and updates session titles while preserving custom renames; captures models via a zero-token Durable task so dormant sessions work immediately. | Fork of [`michaelchiche/pi-roam-plugins`](https://github.com/michaelchiche/pi-roam-plugins/tree/main/plugins/thread-titles) (`d2a94d7`) |
| [`pi-swarm-theme`](./packages/pi-swarm-theme) | `zzk.swarm-theme` | Refined cool-slate canvas, white cards, hairline borders, and blue/emerald accents matching My Swarm (light & dark, Soft UI compatible). | Original |
| [`pi-safety-guards`](./packages/pi-safety-guards) | `zzk.safety-guards` | Configurable Bash safety rules (`unbash` AST matcher) reading `~/.pi/agent/extensions/pi-safety-guards/config.json`. Default off. | Port from [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-safety-guards) |
| [`pi-distill`](./packages/pi-distill) | `zzk.distill` | Distills oversized text tool outputs before filling context, reading `~/.pi/agent/extensions/pi-distill/config.json`. Default off. | Port from [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-distill) |
| [`pi-tool-supervisor`](./packages/pi-tool-supervisor) | `zzk.tool-supervisor` | Pre/post tool rule review (model / TypeSafe / Cloudflare / OpenAI Decisions) reading `~/.pi/agent/extensions/pi-tool-supervisor/config.json`. Default off. | Port from [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-tool-supervisor) |
| [`pi-auto-goal`](./packages/pi-auto-goal) | `zzk.auto-goal` | Evaluates settled turns with a judge model and auto-continues premature stops, reading `~/.pi/agent/extensions/pi-auto-goal/config.json`. Default off. | Port from [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-auto-goal) |

## Install

Install from GitHub:

```sh
pi-roam plugin install git:github.com/maplezzk/pi-roam-plugins
```

Or install from this local checkout:

```sh
pi-roam plugin install ~/CliProject/pi-roam-plugins
```

You can also add either source in Pi Roam under **Settings → Plugins → Add plugin**.
