# pi-roam-plugins

[Pi Roam](https://pi.dev/roam) 个人插件合集，采用多插件工作区结构（`chord.plugins: ["packages/*"]`）。

> English: [README.md](./README.md)

## 插件列表

| 子包 | 插件 ID | 说明 | 上游来源 |
| --- | --- | --- | --- |
| [`pi-edit-message`](./packages/pi-edit-message) | `syzygy.edit-message` | 编辑已发送的历史消息并支持工作区文件快照回滚；修复了隐藏原生时间戳后气泡右侧残留空白占位的问题。 | Fork 自 [`Kadomis/pi-edit-message`](https://github.com/Kadomis/pi-edit-message)（`afd3596`） |
| [`pi-threads`](./packages/pi-threads) | `ultimate.threads` | 从任意回答分叉出侧边线程（完整工具、复用缓存），支持一键将结果发回主会话及侧边 Agent 主动留便条给主会话。 | Fork 自 [`HazAT/ultimate`](https://github.com/HazAT/ultimate/tree/roam/plugins/threads)（`1adaf3e`） |
| [`pi-overview`](./packages/pi-overview) | `firstpick.overview` | 右上角会话概览悬浮卡片（机器/分支/PR/Git/服务/子 Agent/额度/上下文），新增兼容查看 `/side` & `/btw` 侧边会话并一键跳转。 | Fork 自 [`Firstp1ck/pi-coding-agent-forge`](https://github.com/Firstp1ck/pi-coding-agent-forge/tree/main/pi-roam-overview)（`6d44566`） |
| [`pi-automation`](./packages/pi-automation) | `badlogic.automation` | 支持主会话和侧边线程（`/side` & `/btw`）各自设置一次性/循环定时提醒，到点精准唤醒发起它的那个会话。 | Fork 自 [`badlogic/pi-roam-automation`](https://github.com/badlogic/pi-roam-automation)（`c670285`） |
| [`pi-titles`](./packages/pi-titles) | `satochiche.titles` | 根据对话内容自动更新会话标题并保护手动改名；修复了休眠历史会话必须先发消息才能重命名的问题。 | Fork 自 [`michaelchiche/pi-roam-plugins`](https://github.com/michaelchiche/pi-roam-plugins/tree/main/plugins/thread-titles)（`d2a94d7`） |
| [`pi-context-popover`](./packages/pi-context-popover) | `zzk.context-popover` | Composer 底栏分段上下文窗口与缓存复用弹窗（消息 / 系统提示 / 系统工具 / 技能 / 规则 / 子智能体 / 插件 / MCP 工具 / 剩余空间 + 精确 API 缓存复用比例），基于实时只读 `SessionHarness` 回放（中英双语）。 | 原创 |
| [`pi-ui`](./packages/pi-ui) | `zzk.pi-ui` | 共享 Radix 12 阶校准设计 Token（`--ui-*`，亮/暗双色纯惰性变量）、轻量 CSS Module 原语（`Card`、`SectionHeader`、`Badge`、`CountPill`、`StatusDot`、`FourDotSpinner`、`Divider`、`EmptyState`）与统一 Lucide 风格线性图标。 | 原创 |
| [`pi-swarm-theme`](./packages/pi-swarm-theme) | `zzk.swarm-theme` | 对齐 Antigravity 纸感主题、合并 Soft UI 圆角壳层（`shell.css`），并以官方 `RailView` / `RailFootView` 原生重写统一 `12px / 16px / 8px / 28px / 13px` 网格侧栏（含折叠已置顶 / 会话 / 定时任务 / 归档与顶部收件箱，中英双语）。 | 原创 |
| [`pi-steering`](./packages/pi-steering) | `satochiche.steering` | 支持立即或延时强制插话纠偏（带风险确认与 `en` / `fr` / `zh-Hans` 完整翻译）。 | Fork 自 [`michaelchiche/pi-roam-plugins`](https://github.com/michaelchiche/pi-roam-plugins/tree/main/plugins/force-steering) |
| [`pi-conversation-navigation`](./packages/pi-conversation-navigation) | `apo.conversation-navigation` | 会话搜索、同步书签/搜索历史、草稿暂存与输入框快捷键；新增可配置的 `show-rail` 开关（默认隐藏左侧时间线刻度栏），并修复全屏看图时刻度栏浮在图片上方的问题。 | Fork 自 [`apoapostolov/pi-roam-extensions`](https://github.com/apoapostolov/pi-roam-extensions/tree/main/packages/conversation-navigation) (`47d5159`) |
| [`pi-chat-images`](./packages/pi-chat-images) | `mirko.chat-images` | 将消息附带的图片渲染为缩略图（替换文件 chip）；修复新发出图片或不可滚动列表内缩略图卡在默认占位尺寸的问题。 | Fork 自 [`mirkobozzetto/pi-roam-setup`](https://github.com/mirkobozzetto/pi-roam-setup/tree/main/chat-images) (`ca741ab`) |
| [`pi-scroll`](./packages/pi-scroll) | `tenpi.scroll` | 修复 Mac 客户端 / Safari 27 等 WebKit 长对话上滑跳顶；补充 `!important` 的 `overflow-anchor` 与 `content-visibility` 规则，并放宽 WebKit 检测（`-apple-system-body`）。 | Fork 自 [`moeghashim/tenpi`](https://github.com/moeghashim/tenpi/tree/main/scroll) (`b8305f6`) |
| [`pi-chat-width`](./packages/pi-chat-width) | `zzk.chat-width` | 桌面端对话列宽偏好（`70%` / `80%` / `90%` / `100%` / `原生 832px`，中英双语）。 | 原创 |
| [`pi-safety-guards`](./packages/pi-safety-guards) | `zzk.safety-guards` | 可配置 Bash 安全护栏（复用 `unbash` AST 匹配与 `~/.pi/agent/extensions/pi-safety-guards/config.json`）。默认关闭。 | 迁自 [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-safety-guards) |
| [`pi-distill`](./packages/pi-distill) | `zzk.distill` | 超长工具输出自动提炼压缩（复用 `~/.pi/agent/extensions/pi-distill/config.json`）。默认关闭。 | 迁自 [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-distill) |
| [`pi-tool-supervisor`](./packages/pi-tool-supervisor) | `zzk.tool-supervisor` | 工具执行前/后规则审查（支持模型 / TypeSafe / Cloudflare / OpenAI Decisions，复用 `~/.pi/agent/extensions/pi-tool-supervisor/config.json`）。默认关闭。 | 迁自 [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-tool-supervisor) |
| [`pi-auto-goal`](./packages/pi-auto-goal) | `zzk.auto-goal` | 回合结束后判定是否早停并自动续跑（复用 `~/.pi/agent/extensions/pi-auto-goal/config.json`）。默认关闭。 | 迁自 [`maplezzk/pi-extensions`](https://github.com/maplezzk/pi-extensions/tree/main/packages/pi-auto-goal) |

## 安装

从 GitHub 安装：

```sh
pi-roam plugin install git:github.com/maplezzk/pi-roam-plugins
```

或从本地目录安装（改完直接点 Apply 热更新）：

```sh
pi-roam plugin install ~/CliProject/pi-roam-plugins
```

也可以在 Pi Roam 的 **设置 → 插件 → 添加插件** 中填入上述源。
