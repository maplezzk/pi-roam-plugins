# Distill

Compresses oversized text tool outputs via `ToolTask.afterTool` before they fill context, sharing `~/.pi/agent/extensions/pi-distill/config.json` as the single source of truth with CLI `pi`.

## Features

- **Worker hook (`worker.ts`)**: Respects `enabled`, per-tool overrides (`edit` and `write` default to off; `codemode` is always skipped), `summarizeErrors`, model override (`provider/model` or current session model), thresholds, and output limit fallback.
- **Owner-only Settings UI (`web.tsx` / `server.ts`)**: Registered under Settings → **Distill** (`?modal=pi.chrome.me/distill`), protected by `admitOwner`.
  - Structured form for `enabled`, `model`, `minChars`, `maxChars`, `maxOutputChars`, `timeoutSeconds`, `timeoutRetryCount`, `errorRetryCount`, `missedCompressionRatio`, `summarizeErrors`, `render` (`enabled`, `showPrompt`, `showResult`), and dynamic `tools` overrides (toggle / add / remove).
  - **Advanced JSON** mode for direct editing.
  - Preserves unknown fields when saving via the structured form and validates before atomic temp-file write + rename.
