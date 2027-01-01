# pi-swarm-theme

Antigravity-inspired quiet-paper theme, merged Soft UI rounded shell (`shell.css`), and a native `RailView` / `RailFootView` sidebar replacement (`rail.tsx`, `rail.module.css`) with a single aligned `12px / 16px / 8px / 32px / 14px` grid (strict 4px/8px rhythm, 4/8/12/16/999px radii, 15/14/13/12px typography) and bilingual (`en` / `zh-Hans`) labels.

## Features
- **Merged rounded shell (`shell.css`)**: 16px left-rounded main frame beside the expanded sidebar, hairline dividers, soft inset tabs, rounded popups/dialogs/menus, and scroll-bottom fade — zero `url()` / `data:` URLs.
- **Native `RailView` & `RailFootView`**:
  - Top group: white bordered **+ New**, **Search**, **Inbox** (with unread count badge), and **Automations**.
  - Single symmetric `8px / 8px` hairline divider.
  - Conversation group: collapsible **Pinned**, collapsible **Sessions**, and **Archive** directly underneath.
- **Quiet-paper theme (`theme.css`)**: light & dark modes, neutral inline code chips, structured Markdown tables, clean blockquotes (no oversized decorative glyph), and preserved composer empty-caret fix.
- Turn the plugin off to restore stock Pi Roam appearance completely.
