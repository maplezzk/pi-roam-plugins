## [1.0.1]

### Added

- Added a configurable `show-rail` preference (default `false`) in Navigation Settings and account Preferences to hide or show the floating timeline rail while keeping search (`Ctrl+F` / `Alt+K`), bookmarks, prompt stash and composer shortcuts active.

### Fixed

- Lowered the rail and preview z-index and hid them while the full-screen image viewer (`[data-image-viewer-picture]`) is open so they no longer float above it.

## [1.0.0]

### Fixed

- The navigation rail's bottom tick now lands on the conversation's newest message (its last reply) instead of the last user prompt, which left the newest replies below the viewport; every other tick still lands on its own prompt.
- Edited history entries now refresh in place: entries merged from the live view replace an existing entry whenever its record changed, so bookmarks, search and the bottom tick follow an edit instead of keeping the first version seen.
- The store transactionally caps distinct conversation keys per person and session at `MAX_CONVERSATIONS_PER_SESSION` (200) across bookmarks, search history and stashes, so arbitrary keys can no longer grow stored rows without bound; a conversation that already has a row stays writable.
- Message strings use the contract's limits (`BOOKMARK_LIMIT`, `SETTINGS_MIN`/`SETTINGS_MAX`) instead of repeating numbers, and times render with one medium-date, short-time format per language.

### Changed

- Adopted into `apoapostolov/pi-roam-extensions` as `apo.conversation-navigation` (`@apoapostolov/pi-roam-conversation-navigation`), targeting Pi Roam `^1.12.0`. Based on `ruter/pi-roam-plugins` (MIT; original credits preserved).
- The navigation UI conforms to Elanor's semantic tokens and kit: the rail, preview, search, settings and shortcut editors use Elanor `Button`, `IconButton`, `Input` and `ErrorLine` with semantic colours and the UI type family; the rail takes its layout space but stays invisible while history loads and then fades in once (never re-hiding on scroll or resize); tick hover scaling moves to a `--tick-scale` CSS custom property; and search, settings and suggestion controls are 44px touch targets on phones.
- Centered the navigation step line on the same vertical axis as the search and settings buttons of the rail, instead of left-aligning the steps against them.

### Tests

- Replaced the 1.10-era `pageStandIns` page suite with a `componentPage` browser test asserting the rail's vertical alignment, and added `test/looks.test.tsx` for the Elanor tokens, the delayed rail reveal, the custom-property tick geometry and 44px phone touch targets.
- Added a `componentPage` browser test on a real scripted conversation asserting the bottom tick links to and reveals the newest message while every other tick links to its own prompt, plus unit tests for short and paged long histories, edited-entry refresh and the conversation-key cap.

## [0.1.0]

### Added

- Timeline tick navigation with a sliding window (height-aware, 3–120 configurable), hover/focus preview and exact committed-entry highlight with full DOM cleanup.
- Full conversation search with multi-term AND matching (no term cap), NFKC-normalized highlighting mapped back to the original text, autocomplete, keyboard navigation, batched "Show more" results, and search within bookmarks. Search is two-stage (phase one normalizes each message once with whole-string NFKC/lowercase and builds no offset map; phase two builds snippets/highlights only for rendered results in a 180-character window using a linear local-run Unicode map with a bounded fallback); query cleaning collapses whitespace before the shared 200 code-point bound, terms are deduplicated for AND matching while completion uses the last raw token, and normalization maps local runs back to the original text with strict NFKC identity.
- Server-synced per-person bookmarks (up to 500 per conversation, 501st refused with a clear limit result, optimistic update with rollback, per-entry intent ordering, and per-entry error tracking that survives other entries' success) and search history (deduplicated, trimmed to 40, clearable, 200 code-point bound shared by client and server).
- Composer prompt history (own prompts only, strict person match), explicit prompt stash with identity-bound two-phase restore (`save`, `markReady`, `claim`, `releaseClaim`, `finishRestore`, `discard`), relative `leaseMs` with a client monotonic deadline and server-wide `claimUntil <= now` expiry, post-claim re-checks (visibility, originating instance, generation, editability, empty composer), mutually exclusive `markReady`/`claim` with bounded delayed `busy` retries and manual restore waiting for in-flight `markReady`, originating-instance-only auto restore while visible, nullable entry-id baselines (`0` = confirmed empty, `null` = unknown/manual-only) with accurate manual-only badge copy, and composer shortcuts with customizable bindings.
- Storage on Chord SQLite tables through a local store and two person-only remotes; structure-only stored JSON schemas with business bounds enforced on the wire; account preferences in `pi.preferences`; no browser storage.
- Single document-level shortcut router for multiple transcript panes; composer and transcript DOM adapters; test suite covering unit, server SQLite/permissions, page stand-ins and real Chromium.
