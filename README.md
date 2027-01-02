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
| [`pi-context-popover`](./packages/pi-context-popover) | `zzk.context-popover` | Segmented context window breakdown & exact API cache reuse popover in the composer footer, powered by live read-only `SessionHarness` context replay (`en` / `zh-Hans`). | Original |
| [`pi-ui`](./packages/pi-ui) | `zzk.pi-ui` | Shared Radix-calibrated design tokens (`--ui-*`, light & dark), lightweight CSS Module primitives (`Card`, `SectionHeader`, `Badge`, `CountPill`, `StatusDot`, `FourDotSpinner`, `Divider`, `EmptyState`), and unified Lucide-style linear icons. Purely inert unless consumed. | Original |
| [`pi-swarm-theme`](./packages/pi-swarm-theme) | `zzk.swarm-theme` | Antigravity-inspired quiet-paper theme, merged Soft UI rounded shell (`shell.css`), and native `RailView` / `RailFootView` sidebar with collapsible Pinned/Sessions/Automations/Archive on one `12px / 16px / 8px / 28px / 13px` grid (`en` / `zh-Hans`). | Original |
| [`pi-steering`](./packages/pi-steering) | `satochiche.steering` | Force queued corrections immediately or on a delay with confirmation controls and `en` / `fr` / `zh-Hans` translations. | Fork of [`michaelchiche/pi-roam-plugins`](https://github.com/michaelchiche/pi-roam-plugins/tree/main/plugins/force-steering) |
| [`pi-conversation-navigation`](./packages/pi-conversation-navigation) | `apo.conversation-navigation` | Conversation search, synced bookmarks/search history, prompt stash & shortcuts; adds a configurable `show-rail` toggle (default off) and hides the rail under the full-screen image viewer. | Fork of [`apoapostolov/pi-roam-extensions`](https://github.com/apoapostolov/pi-roam-extensions/tree/main/packages/conversation-navigation) (`47d5159`) |
| [`pi-chat-images`](./packages/pi-chat-images) | `mirko.chat-images` | Shows attached message pictures as thumbnails in place of file chips; resizes newly attached or non-scrollable-list thumbnails immediately instead of staying stuck on the default box size. | Fork of [`mirkobozzetto/pi-roam-setup`](https://github.com/mirkobozzetto/pi-roam-setup/tree/main/chat-images) (`ca741ab`) |
| [`pi-scroll`](./packages/pi-scroll) | `tenpi.scroll` | Keeps scroll position steady in WebKit / Mac app / Safari 27; adds `!important` `overflow-anchor` & `content-visibility` rules and broader WebKit detection (`-apple-system-body`). | Fork of [`moeghashim/tenpi`](https://github.com/moeghashim/tenpi/tree/main/scroll) (`b8305f6`) |
| [`pi-chat-width`](./packages/pi-chat-width) | `zzk.chat-width` | Desktop conversation column width selector (`70%` / `80%` / `90%` / `100%` / `default`) with `en` / `zh-Hans` labels. | Original |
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
