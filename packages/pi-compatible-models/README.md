# Compatible endpoint (/models)

A Pi Roam model provider plugin (`zzk.compatible-models`) for OpenAI-, Anthropic-, Google-, and Mistral-compatible endpoints that supports automatic `/models` endpoint discovery.

## Features

- Fetches models automatically from the endpoint's `/models` URL on creation, every 4 hours, on key/header changes, and on manual **Refresh models**.
- Supports all 5 Pi Roam compatible APIs (`openai-completions`, `openai-responses`, `anthropic-messages`, `google-generative-ai`, `mistral-conversations`).
- Parses `{ data: [...] }` (OpenAI/Anthropic/Mistral), `{ models: [...] }` (Google/Ollama-style), and bare JSON arrays `[...]`.
- Optional custom **Models URL** override and **Send Bearer header** toggle for proxies.
- Per-model overrides (`name`, `contextWindow`, `maxTokens`, `reasoning`, `images`, `hide from picker`) and manual custom models.
- Stores API keys in Pi Roam's **Secrets** store; keys never leave the server and are redacted from error messages.
- Changing **Address** or **API** clears the stored key until you sign in again.

## Usage

Open **Global → Settings → + New → Model provider → Compatible endpoint (/models)**, enter your endpoint address, API protocol, and API key, then click **Make**.
