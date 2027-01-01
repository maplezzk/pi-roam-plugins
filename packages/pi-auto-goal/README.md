# Auto Goal

Judges settled main-conversation turns with a second model and automatically continues premature stops.

- **Single source of truth**: reads and writes `~/.pi/agent/extensions/pi-auto-goal/config.json` (shared with CLI `pi`; respects `PI_CODING_AGENT_DIR`).
- **Owner-only Settings UI**: open **Settings → Auto Goal** (`?modal=pi.chrome.me/auto-goal`) to edit all 15 `AutoGoalConfig` options with structured controls or switch to the **Advanced JSON** editor.
- **Validation & atomic writes**: validates every save through `parseConfig` before atomically writing a same-directory temp file and renaming into place.
- **Default state**: ships with `"default": "off"`.
