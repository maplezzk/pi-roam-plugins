# Safety Guards

Configurable Bash safety rules for Pi Roam, backed by `~/.pi/agent/extensions/pi-safety-guards/config.json` (shared with CLI `pi`).

## Behavior

- **`block`**: immediately rejects matching `bash` calls.
- **`confirm`**: raises an interactive `SafetyConfirm` approval card under the call and in the Inbox, parking the call until a person approves or declines.
- **`warn`**: allows the call and appends the warning message to the tool result.
- Defaults to **`off`** in Pi Roam. Keep it disabled unless you explicitly want Bash interception enabled.

## Configuration

The owner-only Settings section (**Safety Guards** under your preferences) reads and atomically writes `~/.pi/agent/extensions/pi-safety-guards/config.json` (validated via `parseConfig` before saving, preserving disabled rules with `"enabled": false`).

Supported matchers (exactly one key per rule `match` object):

- `commands`: exact command names (`{ "commands": ["rm", "rmdir"] }`)
- `commandPrefixes`: command name prefixes (`{ "commandPrefixes": ["mkfs"] }`)
- `commandPattern`: regular expression matched against raw command text (`{ "commandPattern": ":\\(\\)\\s*\\{" }`)
- `outsideRoots`: file paths outside allowed root directories (`{ "outsideRoots": ["."] }`)
- `module`: path to a local matcher module relative to the config directory (`{ "module": "./my-rule.mjs" }`)

Optional `message` may be either a plain string or `{ "zh-CN": "...", "en-US": "..." }`.
