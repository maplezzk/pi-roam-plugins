# Pi UI (`zzk.pi-ui`)

共享设计 Token 层、轻量 CSS Module 原语与统一线性图标库，面向本仓内的 Pi Roam 插件。

Shared design token layer, lightweight CSS Module primitives, and unified linear icons for Pi Roam plugins in this monorepo.

## 设计原则 / Principles

- **纯惰性 Token 层 / Strictly inert tokens**：仅注入 `--ui-*` CSS 变量（按 Radix Themes 12 阶明暗亮度校准 Slate / Blue / Jade / Amber / Indigo / Sky / Violet / Red），**不覆盖** `--semantic-*` 或任何宿主元素。停用 `zzk.swarm-theme` 仍可干净恢复原生 Pi Roam 外观。
- **零外部构建依赖 / Zero build lock-in**：纯 CSS Modules + TypeScript + 内联 Lucide 风格线性图标（24×24、`strokeWidth=1.75`），无 Tailwind/PostCSS 依赖，无 `url()` / `data:` URL，无 `!important`。
- **可独立回退 / Safe fallbacks**：`pi-swarm-theme`、`pi-overview`、`pi-threads` 等消费方通过 `var(--ui-*, <fallback>)` 引用，即使单独关闭 `zzk.pi-ui` 也不会出现样式崩坏。

## 内容 / Exports

- `tokens.css`：亮/暗色（`[data-color-scheme="dark"]` 与 `prefers-color-scheme: dark`）12 阶色板、语义别名、阴影、`4px` 间距、5 档圆角（`4/8/12/16/999px`）、控件高度（`24/32px`）、WCAG AA 对比度与聚焦环 Token，以及 4 档字阶（`15 / 14 / 13 / 12`）。
- `DESIGN_SPEC.md`：中英双语统一设计规范对照表（Apple HIG / Fluent 2 / Atlassian / Carbon / Material 3 / Ant Design）。
- `primitives.tsx` + `primitives.module.css`：`Card`、`SectionHeader`、`Badge`、`CountPill`、`StatusDot`、`FourDotSpinner`、`Divider`、`EmptyState`。
- `icons.tsx`：统一 16px 线性描边图标集。
