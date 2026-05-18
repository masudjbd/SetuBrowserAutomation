# Setu Browser Automation

AI-powered browser automation Chrome extension. Automate any workflow using Claude, GPT, or a local LLM — type what you want done, the AI generates executable steps, and the extension runs them in your browser.

---

## Features

- **Chat mode** — conversational AI assistant with full page context
- **Automation mode** — AI generates and executes browser actions (click, type, navigate, extract, scroll)
- **Autopilot** — fully autonomous end-to-end execution without approval prompts
- **Steps mode** — plain-text DSL scripts that run without an LLM
- **Playbooks** — save, edit, and replay automation plans
- **Memory** — extract data mid-run and reference it in later steps via `{{memory.KEY}}`
- **11 integrations** — post results to Slack, GitHub, Jira, Notion, Trello, Asana, Linear, ClickUp, Teams, Discord, or a custom webhook
- **MCP server support** — connect custom tool servers via HTTP/SSE or stdio

---

## Installation

This extension is not on the Chrome Web Store. You load it directly from the source code as an unpacked extension. This works in Chrome, Chromium, Brave, and Edge.

**Quick steps:**

1. Download or clone this repo:
   ```bash
   git clone git@github.com:masudjbd/SetuBrowserAutomation.git
   ```
   Or click **Code → Download ZIP** on the GitHub page and unzip it.

2. Open `chrome://extensions/` in your browser

3. Enable **Developer mode** (top-right toggle)

4. Click **Load unpacked**, select the project folder (the one containing `manifest.json`), and click Open

5. Click the puzzle-piece icon in the toolbar, find **Setu Browser Automation**, and pin it

6. Click the Setu icon to open the side panel

> Do not move or delete the folder after loading — Chrome links to it directly.

For full instructions including Edge, Brave, updating, and troubleshooting, see [docs/installation.md](docs/installation.md).

---

## Configuration

Open the extension settings page (click the gear icon in the side panel).

### LLM Providers

You must configure at least one provider.

#### Anthropic (Claude)

1. Get an API key at [console.anthropic.com](https://console.anthropic.com)
2. In settings → **Anthropic** section, paste your key and select a default model
3. Click **Test connection** to verify

Recommended models: `claude-sonnet-4-6` (fast, capable), `claude-opus-4-7` (most capable)

#### OpenAI (GPT)

1. Get an API key at [platform.openai.com](https://platform.openai.com)
2. In settings → **OpenAI** section, paste your key and select a default model
3. Click **Test connection** to verify

Also compatible with Azure OpenAI — set the Base URL to your Azure endpoint.

#### Local LLM (Ollama / LM Studio)

1. Start your local server:
   - **Ollama**: `ollama serve` (default: `http://localhost:11434`)
   - **LM Studio**: start the local server (default: `http://localhost:1234`)
2. In settings → **Local LLM** section, set the base URL and click **Refresh models**
3. Select a model from the list

Tested with: Llama, Mistral, Gemma, Qwen, Phi, DeepSeek, CodeLlama.

---

## Usage

Open the side panel by clicking the Setu icon in the Chrome toolbar.

### Chat

Select **Chat** mode, type a message, and press Send. The AI responds with full awareness of the current page content.

### Automation

Select **Automation** mode, describe the task, and press Send. The AI generates a step-by-step plan which you can review and approve before execution. Each step runs in your browser via an injected content script.

**Example prompts:**
- `Go to GitHub, open the first pull request, and leave a comment saying "Reviewed"`
- `Search for "noise cancelling headphones" on Amazon and extract the top 5 product names and prices`
- `Fill in the contact form on the current page with my name and email`

### Autopilot

Check the **Autopilot** box before sending. The AI executes the full task autonomously — no step approval needed. The extension loops: observe page → generate steps → execute → repeat, until the task is complete or a blocker is hit (e.g. a 2FA prompt or OS file picker).

The side panel shows a red animated border when autopilot is armed.

### Steps mode

Select **Steps** mode and write plain-text commands, one per line. No LLM required — steps execute directly.

See [docs/steps-dsl.md](docs/steps-dsl.md) for the full command reference.

**Example:**
```
go to https://news.ycombinator.com
extract from body as pageContent
screenshot
```

### Playbooks

In the **Advanced** panel you can:
- Save the current plan as a named playbook
- Load and re-run a saved playbook
- Edit the step JSON directly before running

---

## Integrations

After a run completes, a **Share** row appears. Click an integration button to post the run summary (including screenshots) to that destination.

Set up each integration in Settings → **Integrations**:

| Integration | What you need |
|---|---|
| Slack | Incoming webhook URL |
| GitHub | Personal access token, owner, repo |
| Jira | Email, API token, site URL, project key |
| Notion | Integration token, database ID |
| Trello | API key, token, list ID |
| Asana | Personal access token, project ID |
| Linear | API key, team key |
| ClickUp | API token, list ID |
| Microsoft Teams | Incoming webhook URL |
| Discord | Channel webhook URL |
| Custom Webhook | HTTPS endpoint URL, optional auth header |

See [docs/integrations.md](docs/integrations.md) for step-by-step setup instructions for each integration.

---

## MCP Servers

Setu supports [Model Context Protocol](https://modelcontextprotocol.io) servers, which let you expose custom tools to the AI during automation runs.

In Settings → **MCP Servers**, add a server with:
- **Transport**: HTTP/SSE or stdio
- **URL** (HTTP) or **command** (stdio)
- Optional auth header

---

## Development

### Project structure

```
manifest.json          Chrome extension manifest (MV3)
service-worker.js      Main background script — LLM calls, autopilot loop, step execution
setu-sidepanel.html    Side panel UI
setu-sidepanel.js      Side panel logic
options.html           Settings page UI
options.js             Settings page logic
setu-auth.js           Google Sign-In and session management
setu-crypto.js         AES encryption for stored API keys
setu-env.js            Build-time environment defaults
setu-license.js        License stub (always returns lifetime/unlimited)
setu-models.js         LLM provider and model definitions
setu-steps.js          Plain-text DSL parser for Steps mode
setu-integrations.js   Integration orchestration
setu-mcp.js            MCP client
integrations/          One file per integration (Slack, GitHub, Jira, etc.)
icons/                 Extension icons
```

### Key constants (service-worker.js)

| Constant | Default | Description |
|---|---|---|
| `AUTOPILOT_MAX_ITERATIONS` | 100 | Hard cap on autopilot loop iterations |
| `AUTOPILOT_STUCK_THRESHOLD` | 6 | Consecutive stuck iterations before aborting |
| `AUTOPILOT_PLAN_RETRY_LIMIT` | 5 | LLM plan retries per iteration |
| `MAX_HISTORY_ITEMS` | 200 | Chat history items kept in storage |
| `MAX_CONTEXT_MESSAGES` | 30 | Messages sent to LLM per request |

### Credential safety

API keys entered in settings are AES-encrypted before being written to `chrome.storage.local`. They are never sent anywhere except the respective provider API endpoint.

Never commit real credentials. The following files are git-ignored:
- `apple-signin-setup/config.json`
- `scripts/.chrome-store-env`
- `dist/`

---

## Docs

- [docs/installation.md](docs/installation.md) — detailed install guide for Chrome, Brave, Edge, and Chromium
- [docs/autopilot.md](docs/autopilot.md) — how the autopilot loop works
- [docs/steps-dsl.md](docs/steps-dsl.md) — Steps mode command reference
- [docs/integrations.md](docs/integrations.md) — integration setup guides

---

## License

MIT — see [LICENSE](LICENSE)
