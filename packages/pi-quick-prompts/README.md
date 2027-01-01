# Quick Prompts

One-click customizable prompt template chips rendered above the session composer.

- **Default chips**: `可以，按推荐来`, `搞一下吧`, `yolo 发布`, `发测试`, `merge`, `好了，继续` (all default to **Send immediately**).
- **Per-chip behavior**: toggle any chip between **Send (`直接发`)** and **Fill (`仅填入`)** in the inline popover (fill chips show a subtle dashed border + pencil icon).
- **Busy behavior**: configure `steer` (插队发送, default) vs `followUp` (排队发送) in the popover.
- **Synced**: stored in `pi.preferences` (`zzk.quick-prompts.items`, `zzk.quick-prompts.when-busy`), automatically synced across your browsers.
- **Design**: aligned to `packages/pi-ui/DESIGN_SPEC.md` (4px grid, 24/32px heights, WCAG AA contrast, `:focus-visible`, `prefers-reduced-motion`).
