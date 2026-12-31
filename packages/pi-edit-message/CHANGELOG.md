# Changelog

## [0.1.2]

- Scope user-message discovery to the main conversation's `[data-transcript]` so side threads and subagent panes never receive wrong edit buttons or hidden timestamps.

## [0.1.1]

- Clear the reserved `--message-time` / `--message-status-room` spacer on user message bubbles when the native `Message.Info` row is hidden by the footer bar.

## [0.1.0]

- Hover row under every committed user message: day and time, Copy message, and Edit message (pencil).
- Inline editor with Cancel and Edit; editing rolls back to before the message, drops later messages, restores
  workspace files to that checkpoint, and sends the edited words to continue the conversation.
- Workspace file checkpoints saved before `write`/`edit` tool changes; restored and cleared when editing.
- Checkpoints are pruned when compaction removes their messages from the context window, and removed with the session.
