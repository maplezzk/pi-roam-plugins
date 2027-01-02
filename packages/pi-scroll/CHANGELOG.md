## [1.1.1]

### Fixed

- Add `!important` to `overflow-anchor: none` and disable offscreen row skipping (`content-visibility: visible !important`) for WebKit steady scrolling.
- Broaden WebKit detection via `-apple-system-body` font support and match `overflow-anchor` in `CSS.supports()` overrides.

## [1.1.0]

### Changed

- Back for Pi Roam 1.12: its own fix waits for the list to rest, and the chat still jumped as rows above it changed.

## [1.0.1]

### Added

- A window open while it is turned on reloads itself once.

## [1.0.0]

### Added

- Scrolling up a long chat keeps your place in WebKit 27.
