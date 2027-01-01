# Unified Design Spec / 统一设计规范 (`zzk.pi-ui` v0.2.0)

本文档将 **Apple HIG**、**Fluent 2**、**Atlassian Design System**、**IBM Carbon**、**Material 3** 与 **Ant Design** 的核心原则映射为本仓唯一的 `--ui-*` Token 契约。

This document maps core principles from **Apple HIG**, **Fluent 2**, **Atlassian Design System**, **IBM Carbon**, **Material 3**, and **Ant Design** onto the single `--ui-*` token contract used across this repository.

---

## 1. 设计体系映射 / Framework Mapping

| 维度 / Dimension | 来源体系 / Source Principle | 落地规范 / Contract | `--ui-*` Token |
| --- | --- | --- | --- |
| 基础栅格 / Base Grid | Fluent 2 `4px` base unit + Atlassian `8px` rhythm + Ant Design `4px` gutter cadence | 仅使用 `4px` 倍数（主刻度 `4/8/12/16/20/24/32`）；禁止 `5/6/7/9/10/11/14/15/18px` | `--ui-space-1` .. `--ui-space-8` |
| 同心圆角 / Concentric Radii | Apple HIG concentric inner/outer radius | 全站仅 5 档圆角，内层圆角 ≤ 外层圆角减去内边距 | `--ui-radius-xs/sm/md/lg/pill` |
| 字体层级 / Type Hierarchy | IBM Carbon dense operational hierarchy + Apple HIG legibility | 全站仅 4 档字号；禁止 `11 / 11.5 / 12.5 / 13.5px` | `--ui-font-size-body/ui/secondary/caption` |
| 控件高度 / Control Heights | Fluent 2 compact/standard sizing + Atlassian row cadence | 紧凑触发器 `24px`，标准行/按钮 `32px` | `--ui-control-compact`, `--ui-control-standard` |
| 对比度与聚焦 / Contrast & Focus | Apple HIG accessibility + WCAG 2.1 AA (`>= 4.5:1`) | 浅色禁用 `#94a3b8` 等低对比辅助字；自定义触发器显式 `:focus-visible`；尊重 `prefers-reduced-motion` | `--ui-text-3`, `--ui-focus-ring`, `--ui-focus-offset` |
| 自适应断点 / Adaptive Breakpoints | Material 3 window size classes + Ant Design responsive grid (24-col) | 仅作消费侧布局参考：`Compact <600` · `Medium 600–839` · `Expanded 840–1199` · `Large 1200–1599` · `XL >=1600` | （由布局插件按需使用，不写入惰性 `tokens.css`） |

---

## 2. 间距 Token / Spacing (`4px` Grid)

| Token | Value | 典型用途 / Typical Usage |
| --- | --- | --- |
| `--ui-space-1` | `4px` | 图标与标签微距、徽章内部间距、状态光环 |
| `--ui-space-2` | `8px` | 紧凑组件内边距、行内间距、分割线上下留白（Atlassian 1x） |
| `--ui-space-3` | `12px` | 卡片横向内边距、弹窗内距、面板列间距 |
| `--ui-space-4` | `16px` | 区块间距、空状态纵向留白（Atlassian 2x） |
| `--ui-space-5` | `20px` | 舒适分组间距 |
| `--ui-space-6` | `24px` | 大块分区留白、Ant Design 宽栏栅格槽（Atlassian 3x） |
| `--ui-space-7` | `28px` | 连续阶梯兼容位（`7 × 4px`；优先选用主刻度） |
| `--ui-space-8` | `32px` | 页面级区块间距（Atlassian 4x） |

---

## 3. 圆角 Token / Radii (5 Values Only)

| Token | Value | 典型用途 / Typical Usage |
| --- | --- | --- |
| `--ui-radius-xs` | `4px` | 行内代码、色块、微型标签、Thinking 芯片 |
| `--ui-radius-sm` | `8px` | 列表行、按钮、工具药丸、悬停底色（同心内圆角） |
| `--ui-radius-md` | `12px` | 卡片、Overview 面板、表格、代码块、用户消息气泡 |
| `--ui-radius-lg` | `16px` | Composer 卡片、Popover 浮层、Modal 抽屉 |
| `--ui-radius-pill` | `999px` | 圆形按钮、进度环、计数药丸、状态圆点 |

---

## 4. 字阶 Token / Typography (4 Steps Only)

| Token | Size / Line-Height | 典型用途 / Typical Usage | 兼容别名 / Legacy Aliases |
| --- | --- | --- | --- |
| `--ui-font-size-body` | `15px` (`0.9375rem`) / `1.6` | 正文与 Composer 输入框 | `--ui-line-height-body` |
| `--ui-font-size-ui` | `14px` (`0.875rem`) / `1.43` | 侧栏行、导航项、分节标题 | `--ui-font-size-row`, `--ui-line-height-row` |
| `--ui-font-size-secondary` | `13px` (`0.8125rem`) / `1.4` | Overview 行、代码、表格、Popover 行 | `--ui-font-size-code`, `--ui-line-height-code` |
| `--ui-font-size-caption` | `12px` (`0.75rem`) / `1.33` | 时间戳、计数、徽章、Composer 底栏、圆环、Thinking 药丸 | `--ui-font-size-meta`, `--ui-line-height-meta`, `--ui-font-size-code-sm` |

> 计数、徽章与表格数字默认启用 `font-variant-numeric: tabular-nums`（Carbon 等宽数字规范）。

---

## 5. 控件高度与可访问性 / Controls & Accessibility

| Token | Value | 说明 / Notes |
| --- | --- | --- |
| `--ui-control-compact` | `24px` | 底栏触发器、药丸、芯片、圆环 |
| `--ui-control-standard` | `32px` | 侧栏行、`+ New`、`+`、发送按钮、分节标题最小高度 |
| `--ui-text-3` (Light) | `#5b6779` | 对比度：`5.74:1` on `#ffffff` · `5.35:1` on `#f5f7fb` · `5.16:1` on `#f0f3f8` · `4.88:1` on `#e8edf5` |
| `--ui-text-3` (Dark) | `#94a3b8` | 对比度：`7.43:1` on `#0d1015` · `6.87:1` on `#151921` · `6.45:1` on `#191f29` |
| `--ui-focus-ring` | `2px solid var(--ui-accent)` | 键盘聚焦外框，配合 `--ui-focus-offset: 2px` |

---

## 6. 硬性约束 / Hard Constraints

1. **纯惰性 Token / Strictly inert**：`tokens.css` 仅定义 `--ui-*` 变量，零 `--semantic-*` 覆盖，零宿主选择器污染。
2. **零资源 URL 与零 `!important`**：禁止在 CSS 中使用 `url()`、`data:` URL（Chord bundler 会构建失败）与 `!important`。
3. **WebKit 空光标保护 / Empty-caret guard**：涉及 `[data-composer-field]` 的样式不得引入 `box-shadow` / `transition` / `:focus-within` 重绘，须保持 `scale: none`、显式 `caret-color` 与 `4px` placeholder 间距。
4. **减弱动效 / Reduced motion**：所有动画与过渡须在 `@media (prefers-reduced-motion: reduce)` 下关闭或降级。
