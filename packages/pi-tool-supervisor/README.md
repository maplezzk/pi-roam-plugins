# Tool Supervisor

Pre/post tool lifecycle rule review (`model`, `typesafe`, `cloudflare`, `openai-decisions`) with real `edit`/`write` diffs, reading `~/.pi/agent/extensions/pi-tool-supervisor/config.json` (shared with CLI `pi`).

- **Default state**: ships with `"default": "off"`.
- **Owner-only Settings UI**: registered under Settings → `tool-supervisor` (`?modal=pi.chrome.me/tool-supervisor`), guarded by `admitOwner` with `untraced: true`.
- **Secret safety**:
  - Plaintext `typesafe.apiKey` (and any inline secret fields) are never returned from the server to the browser.
  - The browser only receives `{ endpoint, apiKeySet, apiKeyLast4 }`.
  - API key updates are write-only via `newApiKey` / `clearApiKey`. Blank input preserves the existing key on disk; raw JSON omits secrets on read and strips/ignores any `typesafe.apiKey` on save.
  - Saves validate via `review-utils.ts` (`normalizeReviewer`) before writing atomically (`renameSync`) with mode `0o600`.
- **Field preservation**: preserves `maxOutputChars`, `maxFileContextChars`, `cloudflare`, `openaiDecisions`, and unknown top-level or reviewer fields on disk.
