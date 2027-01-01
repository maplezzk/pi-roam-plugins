# AGENTS.md — `pi-roam-plugins`

项目级硬约束与已踩坑事实（新会话进入本仓必读）。通用授权、沟通与 Git 流程见 `~/.ai-global/AGENTS.md`。

## 设计系统事实源

- 所有视觉与间距调整必须对齐 [`packages/pi-ui/DESIGN_SPEC.md`](./packages/pi-ui/DESIGN_SPEC.md)：
  - 严格 `4px` 间距网格（`4 / 8 / 12 / 16 / 20 / 24 / 32px`）；
  - 圆角 5 档：`4px` / `8px` / `12px` / `16px` / `999px`；
  - 字阶 4 档：`15px`（正文/输入）/ `14px`（侧栏与导航行）/ `13px`（概览/代码/表格/弹窗行）/ `12px`（元数据/时间/底栏控件）；
  - 控件高度 2 档：`24px`（紧凑底栏控件）/ `32px`（侧栏行、`+ 新建`、`+`、发送）；
  - WCAG AA 对比度：`--ui-text-3` 亮色 `#5b6779`、暗色 `#94a3b8`；自定义交互控件补 `:focus-visible` 与 `prefers-reduced-motion`。
- `packages/pi-ui` 保持**严格惰性**（只定义 `--ui-*` 变量，不覆盖 `--semantic-*` 或宿主元素），确保关闭 `zzk.swarm-theme` 可完整恢复原生外观。

## Chord / Pi Roam 技术禁忌

- **禁在 CSS 中写 `url()` / `data:`**：Chord bundler 会将其误判为包依赖导致构建失败；图标一律内联 SVG。
- **禁跨包匹配 CSS Module 哈希类名**（如 `[class*="_details_"]`）：改用显式 `data-zzk-*` 属性。
- **Composer `<Composer.Footer>` 内置前导 `<ComposerButtons slot="footer" />`**：禁用 `:first-child` / `:last-child` 定位，直接用 `[data-zzk-footer-pickers]` / `[data-zzk-footer-details]` + `justify-content: flex-start`。
- **带 `ticks` 的 Remote 方法必须调 `held.can.read?.<method>`**，而非 `held.plain.<method>`。
- **WebKit 空输入框光标保护**：`[data-composer-field]` 禁用 `box-shadow` / `transition` / `:focus-within` 重绘，保留 `scale: none !important`、`caret-color` 显式声明与 placeholder `padding-inline-start: 4px`。
- **禁随意新增 `package-lock.json`**：依赖变更须匹配实际安装，否则 Pi Roam 会报 `deps_changed` / `needs_install`。
- `zzk.safety-guards` 与 `zzk.tool-supervisor` 默认保持关闭。

## 真机验收与防卡死

- 本机 `ego-browser` 已持久化登录 `http://localhost:8799`（短命令 `pi-roam` 在 `~/.local/bin/pi-roam`）。
- 改完任何 UI 必须亲自用 `ego-browser` 截图 + 测 `getBoundingClientRect()` / `getComputedStyle()` 后再交付，**禁盲猜 CSS**。
- `ego-browser nodejs` 脚本必须拆短、`waitUntil: "domcontentloaded"`，并给 bash 工具显式传 `timeout: 25`；异常或中止后检查并关闭遗留的 `agent` task space（禁碰用户已有空间）。

## Git 与热加载

- `main` 钩子禁止直接提交/推送：一律在独立 worktree 修改 → `git rebase main` → `git merge --ff-only` → `ALLOW_MAIN_PUSH=1 git push origin main` → `pi__control__plugins__apply({})` 并确认 `failed: []` 与 `pageErrors: []`。
- 同会话多分支/侧边线程并行修改 `main` 时，严格按文件切片隔离并在合并前确认无冲突。
