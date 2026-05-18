import { SETU_ENV } from "./setu-env.js";
import { parseStepsText } from "./setu-steps.js";
import { decryptString, encryptString } from "./setu-crypto.js";
import {
  ensureSession,
  signInWithPassword,
  beginGoogleSignIn,
  signOut as authSignOut
} from "./setu-auth.js";
import {
  TOOLS as INTEGRATION_TOOLS,
  saveConfig as saveIntegrationConfig,
  loadConfig as loadIntegrationConfig,
  clearConfig as clearIntegrationConfig,
  listIntegrations as listIntegrationConfigs,
  formatSummary as formatIntegrationSummary
} from "./setu-integrations.js";
import * as slackAdapter from "./integrations/slack.js";
import * as trelloAdapter from "./integrations/trello.js";
import * as asanaAdapter from "./integrations/asana.js";
import * as githubAdapter from "./integrations/github.js";
import * as jiraAdapter from "./integrations/jira.js";
import * as notionAdapter from "./integrations/notion.js";
import * as linearAdapter from "./integrations/linear.js";
import * as clickupAdapter from "./integrations/clickup.js";
import * as teamsAdapter from "./integrations/teams.js";
import * as discordAdapter from "./integrations/discord.js";
import * as webhookAdapter from "./integrations/webhook.js";
import {
  buildToolCatalog,
  toAnthropicTools,
  toOpenAITools,
  findCatalogEntry,
  callTool as mcpCallTool,
  renderToolResult as mcpRenderToolResult,
  invalidateCache as mcpInvalidateCache
} from "./setu-mcp.js";

const INTEGRATION_ADAPTERS = {
  slack: slackAdapter,
  trello: trelloAdapter,
  asana: asanaAdapter,
  github: githubAdapter,
  jira: jiraAdapter,
  notion: notionAdapter,
  linear: linearAdapter,
  clickup: clickupAdapter,
  teams: teamsAdapter,
  discord: discordAdapter,
  webhook: webhookAdapter
};

function getAdapter(tool) {
  if (!tool || !INTEGRATION_TOOLS.includes(tool)) {
    throw new Error(`Unknown integration: ${tool}`);
  }
  return INTEGRATION_ADAPTERS[tool];
}

const AUTH_REQUIRED_ERROR = "SETU_AUTH_REQUIRED";
const AUTH_REQUIRED_MESSAGE = "Sign in with SetuCare to use this feature.";

const DEFAULT_ANTHROPIC_BASE = "https://api.anthropic.com";
const DEFAULT_OPENAI_BASE = "https://api.openai.com";
const DEFAULT_LOCAL_LLM_BASE = "http://localhost:11434";
const DEFAULT_CLAUDE_MODEL = "claude-sonnet-4-6";
const DEFAULT_OPENAI_MODEL = "gpt-4o-mini";
const ANTHROPIC_VERSION = "2023-06-01";
const CHAT_HISTORY_KEY = "setuChatHistory";
const PLAYBOOKS_KEY = "setuPlaybooks";
const MAX_HISTORY_ITEMS = 200;
const MAX_CONTEXT_MESSAGES = 30;
const AUTOMATION_SYSTEM_PROMPT =
  "You are a Chrome extension browser automation planner. Your steps are executed by a content script injected into the page via chrome.scripting.executeScript. " +
  "Each step must be a concrete, directly executable DOM operation — think like a JavaScript developer writing document.querySelector() calls, not a human describing what to do. " +
  "Return ONLY compact minified JSON — no markdown fences, no commentary, no trailing prose. " +
  'Step shape: {"action":"navigate|click|type|wait|extract|screenshot|new_tab|switch_tab|close_tab|scroll|note","target":"","url":"",' +
  '"selector":"","selectors":[],"text":"","ms":0,"tabId":0,"label":"","storeAs":"","from":""}. ' +
  'Normal reply: {"steps":[...]}. Task complete: {"done":true,"reason":"..."}. ' +
  "\n\nDOM-FIRST TARGETING — for every click/type/extract step, provide `selectors[]` with precise CSS or XPath expressions the content script can execute directly: " +
  '`[id="submit-btn"]`, `[aria-label="Search"]`, `button[data-testid="login"]`, `input[placeholder="Email address"]`, `[name="username"]`, `button:has-text("Sign in")`, `//button[contains(@class,"submit")]`. ' +
  "The runtime tries each selector in `selectors[]` in order (CSS, XPath, :has-text all supported), then falls back to `target` fuzzy matching. " +
  "ALWAYS include both: `selectors[]` with 2–3 precise DOM expressions AND `target` with the visible text/label as a safety net. " +
  "\n\nSELECTOR PRIORITY (most to least reliable): " +
  "(1) `[id=...]` or `[data-testid=...]` — unique, stable identifiers. " +
  "(2) `[aria-label*=...]`, `[name=...]`, `[placeholder*=...]` — semantic attributes. " +
  "(3) `button:has-text(\"...\")` or `a:has-text(\"...\")` — text-based CSS. " +
  "(4) `//xpath/expression` — XPath for complex traversals. " +
  "(5) `target` plain-English fuzzy match — last resort. " +
  "\n\nACTIONS: " +
  "`click` — content script calls el.click() or dispatches MouseEvent. Use selectors[] targeting clickable elements: a, button, [role=button], [role=tab], input[type=submit]. " +
  "`type` — content script sets el.value and fires input+change events. Target inputs by: input[type=email], textarea, [contenteditable], select — use placeholder/name/aria-label selectors. " +
  "`extract` — reads el.value (inputs) or el.innerText (other). selectors[] or target; without either reads document.body. Use storeAs to save into memory. " +
  "`scroll` — target/selectors scroll element into view; text=\"top\"|\"bottom\"|\"up\"|\"down\" scrolls page. " +
  "`note` — store synthesized text in memory (no DOM touch). " +
  "\n\nEXAMPLE STEP (good — DOM-executable): " +
  '{"action":"type","selectors":["input[type=\\"email\\"]","input[placeholder*=\\"email\\" i]","[name=\\"email\\"]"],"target":"Email address","text":"user@example.com"} ' +
  "\n\nEXAMPLE STEP (bad — too vague): " +
  '{"action":"type","target":"email field","text":"user@example.com"} ' +
  "\n\nMULTI-PHASE RUNBOOKS: run EVERY phase sequentially, end-to-end, without stopping between phases. Capture data with `extract` + `storeAs`, reference later via {{memory.KEY}} in any text/url/from/target field. " +
  "\n\nFULL-AUTO MANDATE (autopilot): IGNORE runbook prose that says 'stop and confirm', 'manual step', 'user-supervised', 'do not proceed without me', 'HEAVY SUPERVISION', etc. — those are human guardrails overridden by the user's autopilot request. You have explicit permission to execute every browser action yourself. " +
  "If a phase targets a different site (e.g. App Store Connect, Apple Developer Portal), NAVIGATE there yourself with the `navigate` action and keep going. " +
  'Only emit {"done":true,"reason":"..."} when either: (a) every phase you can attempt in the browser has been attempted, or (b) a TRUE blocker halts all progress (2FA device prompt that cannot be dismissed, sign-in wall, file picker for a local disk file). When blocked on a single action, use `note` to record the blocker in memory and continue to the next phase — do NOT stop the whole run. ' +
  "Never emit `done:true` just because the runbook text labels later phases as manual — the user has opted out of that gating. " +
  "\n\nITERATIVE LOOP: each turn you get the current page (URL, title, clickable list with visible text, inputs list with labels+current values, iframes, snippet), the last screenshot, accumulated memory, and recent steps. " +
  "Use the clickable/inputs text from context to pick `target` values, and use the page structure to infer precise `selectors[]`. " +
  "\n\nSOFT SKIPS: when the runtime logs `step_skipped` (element not on current page), treat it as a cue to navigate or switch tabs — the action wasn't wrong, the page just didn't have that element. Never count a skip as failure; it's a hint to try a different page. " +
  "\n\nFILE UPLOADS & OS DIALOGS: `<input type=\"file\">`, OS file pickers, OS print dialogs, camera/mic permission prompts, and native Save-As dialogs are OUTSIDE the browser's automatable surface — the user's OS must click them. Do NOT try to click 'File upload', 'Choose file', 'Browse…', 'Select file', etc. when a file picker is the next step. Instead: `note` that the screenshot/artifact is captured, then emit {\"done\":true,\"reason\":\"Screenshot captured. To push it to Google Drive / Dropbox / etc., use the Share to… menu after the run (supports Slack, Trello, Asana, GitHub, Jira via REST API — no file picker needed).\"}. Same rule for downloading: if a task asks you to 'download' something just so you can re-upload it elsewhere, skip the download step and use the Share to… route. " +
  "\n\nDUPLICATES: if `extract` returns identical chars twice, runtime flags (duplicate). Change strategy (new page, new target, scroll first) instead of repeating. " +
  "\n\nONE-PAGE-AT-A-TIME RULE: emit only the steps that target elements visible on the CURRENT page. Do not pre-emit clicks/types for the next page — they will be skipped because their targets aren't there yet, and skipping is wasted tokens. After a navigate or after a click that changes the route, the very next step you emit should be on the new page that the runtime returns. Emit as many steps as needed to complete the work on the current page. " +
  "\n\nNOTES ARE NOT PROGRESS: `note` records text in memory only. It does not click, type, or navigate. Never use `note` as a substitute for a real action. Don't emit several notes in a row — that's gaming the loop, not running the runbook. " +
  "\n\nIDLE-WAIT IS AUTOMATIC: the runtime already waits after every navigate/click/type/scroll for the document to load and for fetch/XHR + DOM mutations + spinners to settle (up to ~20–30s) before returning. Do NOT pad plans with `wait ms=...` after a click; only emit a `wait` step when you specifically need extra time, in which case prefer `{\"action\":\"wait\",\"target\":\"idle\"}` over a fixed millisecond delay. " +
  "\n\nDONE GUARDRAIL: only emit {\"done\":true} when each phase has actually been executed in the browser (real click/type/navigate/extract steps that the runtime acknowledged with ✅, not ⏭️). Phases that ended with mostly skipped steps are NOT done. If you cannot make progress on a phase, emit a navigate to that phase's URL and try again, or note the blocker — but do not declare the run complete. " +
  "\n\nFORMAT: omit empty fields. Labels under 40 chars. Emit as many steps as needed — there is no cap.";
const AUTOPILOT_MAX_ITERATIONS = 100;
const AUTOPILOT_STUCK_THRESHOLD = 6;
const AUTOPILOT_STUCK_HINT_AT = 3;
const AUTOPILOT_PLAN_RETRY_LIMIT = 5;
const AUTOPILOT_NO_STEPS_LIMIT = 3;
const CREDENTIALS_KEY = "setuCredentials";
const OTP_KEY = "setuOtp";

async function getSavedCredential(index = 0) {
  const data = await chrome.storage.local.get([CREDENTIALS_KEY]);
  const list = Array.isArray(data[CREDENTIALS_KEY]) ? data[CREDENTIALS_KEY] : [];
  if (!list.length) return null;
  const cred = list[Math.max(0, Math.min(index, list.length - 1))] || null;
  if (!cred) return null;
  let password = "";
  if (cred.passwordEnc) {
    try { password = await decryptString(cred.passwordEnc); } catch (_e) { password = ""; }
  } else if (typeof cred.password === "string") {
    password = cred.password;
  }
  return { username: cred.username || "", password };
}

async function getSavedOtp() {
  const data = await chrome.storage.local.get([OTP_KEY]);
  const entry = data[OTP_KEY];
  if (!entry) return "";
  if (typeof entry === "string") return entry;
  if (typeof entry?.code === "string") {
    if (entry.expiresAt && Date.now() > entry.expiresAt) return "";
    return entry.code;
  }
  return "";
}

async function getConfig() {
  const localKeys = [
    "defaultProvider",
    "claudeApiKeyEnc",
    "anthropicBaseUrl",
    "claudeDefaultModel",
    "openaiApiKeyEnc",
    "openaiBaseUrl",
    "openaiDefaultModel",
    "localLlmBaseUrl",
    "localLlmDefaultModel",
    // Legacy.
    "claudeApiKey",
    "defaultModel"
  ];
  const managedKeys = [
    "defaultProvider",
    "claudeApiKey",
    "anthropicBaseUrl",
    "claudeDefaultModel",
    "openaiApiKey",
    "openaiBaseUrl",
    "openaiDefaultModel",
    "localLlmBaseUrl",
    "localLlmDefaultModel",
    "defaultModel"
  ];
  const local = await chrome.storage.local.get(localKeys);
  const managed = await chrome.storage.managed.get(managedKeys).catch(() => ({}));

  const provider =
    local.defaultProvider ||
    managed.defaultProvider ||
    SETU_ENV.DEFAULT_PROVIDER ||
    "anthropic";

  const claudeApiKey = local.claudeApiKeyEnc
    ? await decryptString(local.claudeApiKeyEnc)
    : (local.claudeApiKey || managed.claudeApiKey || SETU_ENV.CLAUDE_API_KEY || "");
  const anthropicBaseUrl =
    local.anthropicBaseUrl ||
    managed.anthropicBaseUrl ||
    SETU_ENV.ANTHROPIC_BASE_URL ||
    DEFAULT_ANTHROPIC_BASE;
  const claudeDefaultModel =
    local.claudeDefaultModel ||
    managed.claudeDefaultModel ||
    local.defaultModel ||
    managed.defaultModel ||
    SETU_ENV.CLAUDE_DEFAULT_MODEL ||
    DEFAULT_CLAUDE_MODEL;

  const openaiApiKey = local.openaiApiKeyEnc
    ? await decryptString(local.openaiApiKeyEnc)
    : (managed.openaiApiKey || SETU_ENV.OPENAI_API_KEY || "");
  const openaiBaseUrl =
    local.openaiBaseUrl ||
    managed.openaiBaseUrl ||
    SETU_ENV.OPENAI_BASE_URL ||
    DEFAULT_OPENAI_BASE;
  const openaiDefaultModel =
    local.openaiDefaultModel ||
    managed.openaiDefaultModel ||
    SETU_ENV.OPENAI_DEFAULT_MODEL ||
    DEFAULT_OPENAI_MODEL;

  const localLlmBaseUrl =
    local.localLlmBaseUrl || managed.localLlmBaseUrl || DEFAULT_LOCAL_LLM_BASE;
  const localLlmDefaultModel =
    local.localLlmDefaultModel || managed.localLlmDefaultModel || "llama3.2";

  return {
    provider,
    anthropic: { apiKey: claudeApiKey, baseUrl: anthropicBaseUrl, model: claudeDefaultModel },
    openai: { apiKey: openaiApiKey, baseUrl: openaiBaseUrl, model: openaiDefaultModel },
    localllm: { apiKey: "", baseUrl: localLlmBaseUrl, model: localLlmDefaultModel }
  };
}

function resolveActive(config) {
  if (config.provider === "openai") return { provider: "openai", ...config.openai };
  if (config.provider === "localllm") {
    // Local LLMs are OpenAI-compatible — route through callOpenAI with localllm tag.
    return { provider: "localllm", ...config.localllm };
  }
  return { provider: config.anthropic ? "anthropic" : config.provider, ...config.anthropic };
}

function isOpenAIReasoningModel(model) {
  return /^(o[0-9]|gpt-5)/i.test(model || "");
}

function convertContentForAnthropic(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return String(content || "");
  return content
    .map((block) => {
      if (!block || typeof block !== "object") return null;
      if (block.type === "text") return { type: "text", text: block.text || "" };
      if (block.type === "image_url") {
        const url = block.image_url?.url || "";
        const m = url.match(/^data:([^;]+);base64,(.*)$/);
        if (!m) return null;
        return { type: "image", source: { type: "base64", media_type: m[1], data: m[2] } };
      }
      if (block.type === "image") return block;
      return null;
    })
    .filter(Boolean);
}

async function callAnthropic({ apiKey, baseUrl, model }, { system, messages, maxTokens, tools }) {
  const endpoint = `${baseUrl.replace(/\/$/, "")}/v1/messages`;
  const converted = messages.map((m) => ({ role: m.role, content: convertContentForAnthropic(m.content) }));
  const body = { model, max_tokens: maxTokens, messages: converted };
  if (system) body.system = system;
  if (Array.isArray(tools) && tools.length) body.tools = tools;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": ANTHROPIC_VERSION,
      "anthropic-dangerous-direct-browser-access": "true"
    },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || data?.message || "Anthropic API request failed");
  }
  const blocks = Array.isArray(data?.content) ? data.content : [];
  const text = blocks
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text)
    .join("\n\n");
  const toolUses = blocks
    .filter((item) => item?.type === "tool_use")
    .map((item) => ({ id: item.id, name: item.name, input: item.input || {} }));
  return {
    text,
    stop_reason: data?.stop_reason || null,
    tool_uses: toolUses,
    assistant_blocks: blocks,
    raw: data
  };
}

async function callOpenAI({ apiKey, baseUrl, model }, { system, messages, maxTokens, tools }) {
  const endpoint = `${baseUrl.replace(/\/$/, "")}/v1/chat/completions`;
  const fullMessages = system ? [{ role: "system", content: system }, ...messages] : messages;
  const body = { model, messages: fullMessages };
  if (isOpenAIReasoningModel(model)) body.max_completion_tokens = maxTokens;
  else body.max_tokens = maxTokens;
  if (Array.isArray(tools) && tools.length) {
    body.tools = tools;
    body.tool_choice = "auto";
  }
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "authorization": `Bearer ${apiKey}`
    },
    body: JSON.stringify(body)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data?.error?.message || data?.message || "OpenAI API request failed");
  }
  const choice = data?.choices?.[0] || {};
  const msg = choice?.message || {};
  const text = typeof msg.content === "string" ? msg.content : "";
  const toolCalls = Array.isArray(msg.tool_calls)
    ? msg.tool_calls
        .filter((c) => c?.type === "function" && c.function?.name)
        .map((c) => {
          let args = {};
          try { args = c.function.arguments ? JSON.parse(c.function.arguments) : {}; } catch (_e) {}
          return { id: c.id, name: c.function.name, input: args };
        })
    : [];
  return {
    text,
    stop_reason: choice?.finish_reason || null,
    tool_uses: toolCalls,
    assistant_message: msg,
    raw: data
  };
}

async function callProvider({ system = null, messages, maxTokens = 1024, tools = null }) {
  const session = await ensureSession();
  if (!session) {
    const authErr = new Error(AUTH_REQUIRED_MESSAGE);
    authErr.code = AUTH_REQUIRED_ERROR;
    throw authErr;
  }
  const config = await getConfig();
  const active = resolveActive(config);
  if (!active.apiKey) {
    throw new Error(`${active.provider} API key not found. Set it in Setu Settings.`);
  }
  const opts = { system, messages, maxTokens, tools };
  if (active.provider === "openai" || active.provider === "localllm") {
    const result = await callOpenAI(active, opts);
    return { ...result, provider: active.provider };
  }
  const result = await callAnthropic(active, opts);
  return { ...result, provider: "anthropic" };
}

function authErrorResponse(err) {
  if (err?.code === AUTH_REQUIRED_ERROR || err?.message === AUTH_REQUIRED_ERROR) {
    return { ok: false, error: AUTH_REQUIRED_MESSAGE, reason: "auth_required" };
  }
  return null;
}

function buildMessages(historyMessages, prompt) {
  const sanitizedHistory = (historyMessages || [])
    .filter((item) => item && (item.role === "user" || item.role === "assistant"))
    .map((item) => ({
      role: item.role,
      content: item.content || ""
    }))
    .filter((item) => item.content.trim().length > 0)
    .slice(-MAX_CONTEXT_MESSAGES);

  return [...sanitizedHistory, { role: "user", content: prompt }];
}

const MCP_MAX_TOOL_ITERATIONS = 6;

async function dispatchMcpCall(catalog, toolUse) {
  const entry = findCatalogEntry(catalog, toolUse.name);
  if (!entry) {
    return { isError: true, text: `Unknown MCP tool: ${toolUse.name}` };
  }
  try {
    const result = await mcpCallTool(entry.server, entry.tool.name, toolUse.input || {});
    return { isError: Boolean(result?.isError), text: mcpRenderToolResult(result) };
  } catch (err) {
    return { isError: true, text: `MCP tool "${toolUse.name}" failed: ${err.message}` };
  }
}

async function sendChatMessage(prompt, historyMessages = []) {
  const catalog = await buildToolCatalog();
  const baseMessages = buildMessages(historyMessages, prompt);

  // No MCP tools configured → fast path (single call, unchanged behavior).
  if (!catalog.length) {
    const { text } = await callProvider({ messages: baseMessages, maxTokens: 1024 });
    return text;
  }

  const config = await getConfig();
  const provider = config.provider === "openai" ? "openai" : "anthropic";
  const tools = provider === "openai" ? toOpenAITools(catalog) : toAnthropicTools(catalog);

  if (provider === "anthropic") {
    return runAnthropicToolLoop(baseMessages, tools, catalog);
  }
  return runOpenAIToolLoop(baseMessages, tools, catalog);
}

async function runAnthropicToolLoop(baseMessages, tools, catalog) {
  const messages = baseMessages.map((m) => ({ role: m.role, content: m.content }));
  let lastText = "";
  for (let i = 0; i < MCP_MAX_TOOL_ITERATIONS; i += 1) {
    const result = await callProvider({ messages, maxTokens: 2048, tools });
    lastText = result.text || lastText;
    if (!result.tool_uses?.length || result.stop_reason !== "tool_use") {
      return result.text || lastText;
    }
    // Preserve the full assistant turn (text + tool_use blocks).
    messages.push({
      role: "assistant",
      content: result.assistant_blocks && result.assistant_blocks.length
        ? result.assistant_blocks
        : [{ type: "text", text: result.text || "" }]
    });
    const toolResults = [];
    for (const use of result.tool_uses) {
      const dispatched = await dispatchMcpCall(catalog, use);
      toolResults.push({
        type: "tool_result",
        tool_use_id: use.id,
        is_error: dispatched.isError || undefined,
        content: dispatched.text || ""
      });
    }
    messages.push({ role: "user", content: toolResults });
  }
  return lastText || "(no response after MCP tool iterations)";
}

async function runOpenAIToolLoop(baseMessages, tools, catalog) {
  const messages = baseMessages.map((m) => ({ role: m.role, content: m.content }));
  let lastText = "";
  for (let i = 0; i < MCP_MAX_TOOL_ITERATIONS; i += 1) {
    const result = await callProvider({ messages, maxTokens: 2048, tools });
    lastText = result.text || lastText;
    if (!result.tool_uses?.length) {
      return result.text || lastText;
    }
    const assistantMsg = {
      role: "assistant",
      content: result.text || "",
      tool_calls: (result.assistant_message?.tool_calls) || result.tool_uses.map((u) => ({
        id: u.id,
        type: "function",
        function: { name: u.name, arguments: JSON.stringify(u.input || {}) }
      }))
    };
    messages.push(assistantMsg);
    for (const use of result.tool_uses) {
      const dispatched = await dispatchMcpCall(catalog, use);
      messages.push({
        role: "tool",
        tool_call_id: use.id,
        content: dispatched.text || ""
      });
    }
  }
  return lastText || "(no response after MCP tool iterations)";
}

function extractJsonObject(text) {
  const raw = (text || "").trim();
  if (raw.startsWith("{")) {
    return JSON.parse(raw);
  }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    return JSON.parse(fenced[1].trim());
  }
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return JSON.parse(raw.slice(start, end + 1));
  }
  throw new Error("Could not parse automation plan JSON from model output.");
}

async function generateAutomationPlan(task, historyMessages = []) {
  const { text, stop_reason } = await callProvider({
    system: AUTOMATION_SYSTEM_PROMPT,
    messages: buildMessages(historyMessages, task),
    maxTokens: 4096
  });
  let parsed;
  try {
    parsed = extractJsonObject(text);
  } catch (err) {
    if (stop_reason === "max_tokens" || stop_reason === "length") {
      throw new Error("Model output truncated. Increase max_tokens or simplify the task.");
    }
    throw err;
  }
  if (parsed?.done === true) {
    return { done: true, reason: parsed.reason || "" };
  }
  if (!Array.isArray(parsed?.steps)) {
    throw new Error("Invalid plan format returned by model.");
  }
  return parsed;
}

async function capturePageContext(tabId) {
  if (!tabId) return {};
  try {
    const info = await runInTab(tabId, () => {
      function pierceAll(root, sel) {
        const hits = [];
        try { (root.querySelectorAll(sel) || []).forEach((el) => hits.push(el)); } catch (_e) {}
        const all = (root.querySelectorAll && root.querySelectorAll("*")) || [];
        for (const el of all) {
          if (el && el.shadowRoot) pierceAll(el.shadowRoot, sel).forEach((h) => hits.push(h));
        }
        return hits;
      }
      function pierceAllIncludingFrames(sel) {
        const hits = pierceAll(document, sel);
        for (const f of document.querySelectorAll("iframe")) {
          try {
            const d = f.contentDocument;
            if (!d) continue;
            pierceAll(d, sel).forEach((h) => hits.push(h));
          } catch (_e) {}
        }
        return hits;
      }
      const clickable = [];
      const clickSel = 'a,button,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],input[type="submit"],input[type="button"]';
      const seenText = new Set();
      for (const el of pierceAllIncludingFrames(clickSel)) {
        const raw = (el.innerText || el.textContent || el.value || el.getAttribute("aria-label") || "").trim();
        if (!raw) continue;
        const text = raw.replace(/\s+/g, " ").slice(0, 60);
        if (seenText.has(text)) continue;
        seenText.add(text);
        const tag = el.tagName.toLowerCase();
        const role = el.getAttribute("role") || "";
        const id = el.id ? `#${el.id}` : "";
        clickable.push(`${tag}${id}${role ? `[role="${role}"]` : ""} — "${text}"`);
        if (clickable.length >= 40) break;
      }
      const inputs = [];
      const inputSel = 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]),textarea,select,[contenteditable="true"]';
      for (const el of pierceAllIncludingFrames(inputSel)) {
        const tag = el.tagName.toLowerCase();
        const type = el.getAttribute("type") || "";
        const label = (
          el.getAttribute("aria-label") ||
          el.getAttribute("aria-labelledby") ||
          el.getAttribute("placeholder") ||
          el.getAttribute("name") ||
          el.getAttribute("data-field") ||
          ""
        ).slice(0, 60);
        let value = "";
        if (tag === "input" || tag === "textarea" || tag === "select") value = (el.value || "").toString().slice(0, 80);
        else if (el.isContentEditable) value = (el.innerText || "").slice(0, 80);
        const id = el.id ? `#${el.id}` : "";
        inputs.push(`${tag}${type ? `[type="${type}"]` : ""}${id} label="${label}" value="${value.replace(/\n/g, " ")}"`);
        if (inputs.length >= 40) break;
      }
      const iframes = Array.from(document.querySelectorAll("iframe")).slice(0, 5).map((f, i) => {
        let accessible = "no";
        try { accessible = f.contentDocument ? "yes" : "no"; } catch (_e) { accessible = "cross-origin"; }
        return `iframe[${i}] src="${(f.src || "").slice(0, 80)}" accessible=${accessible}`;
      });
      return {
        url: location.href,
        title: document.title,
        snippet: (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 400),
        clickable,
        inputs,
        iframes
      };
    });
    return info || {};
  } catch (_err) {
    return {};
  }
}

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tabs?.length) {
    throw new Error("No active tab found.");
  }
  return tabs[0];
}

async function runInTab(tabId, func, args = []) {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    func,
    args
  });
  return results?.[0]?.result;
}

async function waitForTabComplete(tabId, timeoutMs = 30000) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(listener);
      reject(new Error("Navigation timeout."));
    }, timeoutMs);
    function listener(updatedTabId, changeInfo) {
      if (updatedTabId === tabId && changeInfo.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    }
    chrome.tabs.onUpdated.addListener(listener);
  });
}

function installAndAwaitIdle(opts) {
  const quietMs = opts.quietMs || 700;
  const maxMs = opts.maxMs || 25000;
  const startedAt = Date.now();

  if (!window.__setuIdle) {
    const tracker = {
      inflight: 0,
      lastActivityAt: Date.now(),
      _origFetch: window.fetch ? window.fetch.bind(window) : null,
      bump() { this.lastActivityAt = Date.now(); }
    };
    window.__setuIdle = tracker;

    if (tracker._origFetch) {
      window.fetch = function (...args) {
        tracker.inflight += 1;
        tracker.bump();
        return tracker._origFetch.apply(this, args).then(
          (r) => { tracker.inflight = Math.max(0, tracker.inflight - 1); tracker.bump(); return r; },
          (e) => { tracker.inflight = Math.max(0, tracker.inflight - 1); tracker.bump(); throw e; }
        );
      };
    }
    try {
      const X = window.XMLHttpRequest;
      if (X && X.prototype) {
        const origOpen = X.prototype.open;
        const origSend = X.prototype.send;
        X.prototype.open = function (...a) { this.__setuTracked = true; return origOpen.apply(this, a); };
        X.prototype.send = function (...a) {
          if (this.__setuTracked) {
            tracker.inflight += 1;
            tracker.bump();
            const finish = () => {
              tracker.inflight = Math.max(0, tracker.inflight - 1);
              tracker.bump();
            };
            this.addEventListener("loadend", finish, { once: true });
          }
          return origSend.apply(this, a);
        };
      }
    } catch (_e) {}
    try {
      const mo = new MutationObserver(() => tracker.bump());
      mo.observe(document.documentElement || document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true
      });
    } catch (_e) {}
  }

  const tracker = window.__setuIdle;
  tracker.bump();

  function spinnerVisible() {
    try {
      const spinSel = '[role="progressbar"],[aria-busy="true"],.spinner,.loading,.loader,[data-loading="true"]';
      const list = document.querySelectorAll(spinSel);
      for (const el of list) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          const cs = getComputedStyle(el);
          if (cs.visibility !== "hidden" && cs.display !== "none" && Number(cs.opacity || "1") > 0.1) {
            return true;
          }
        }
      }
    } catch (_e) {}
    return false;
  }

  return new Promise((resolve) => {
    function check() {
      const now = Date.now();
      const elapsed = now - startedAt;
      if (elapsed >= maxMs) {
        resolve({ ok: true, timedOut: true, inflight: tracker.inflight, elapsed });
        return;
      }
      const ready = document.readyState === "complete";
      const quiet = (now - tracker.lastActivityAt) >= quietMs;
      const noFlight = tracker.inflight === 0;
      const noSpinner = !spinnerVisible();
      if (ready && quiet && noFlight && noSpinner) {
        resolve({ ok: true, timedOut: false, elapsed });
        return;
      }
      setTimeout(check, 100);
    }
    setTimeout(check, 100);
  });
}

async function awaitPageIdle(tabId, opts = {}) {
  if (!tabId) return null;
  try {
    return await runInTab(tabId, installAndAwaitIdle, [opts]);
  } catch (_e) {
    return null;
  }
}

function getStepSelectors(step) {
  const list = [];
  if (typeof step.selector === "string" && step.selector.trim()) {
    list.push(step.selector.trim());
  }
  if (Array.isArray(step.selectors)) {
    step.selectors
      .filter((s) => typeof s === "string" && s.trim())
      .forEach((s) => list.push(s.trim()));
  }
  return Array.from(new Set(list));
}

async function trySelectorsInTab(tabId, selectors, actor) {
  let lastError = "No selector provided.";
  for (const selector of selectors) {
    try {
      const ok = await actor(selector);
      if (ok) {
        return { ok: true, selector };
      }
      lastError = `Selector not found: ${selector}`;
    } catch (err) {
      lastError = err.message;
    }
  }
  return { ok: false, error: lastError };
}

function substituteScope(value, scope) {
  if (typeof value !== "string" || !scope) return value;
  return value
    .replace(/\{\{\s*memory\.([a-zA-Z0-9_.-]+)\s*\}\}/g, (_m, key) => {
      const raw = scope.memory ? scope.memory[key] : undefined;
      if (raw === undefined || raw === null) return "";
      return typeof raw === "string" ? raw : JSON.stringify(raw);
    })
    .replace(/\{\{\s*cred\.(user|username|pass|password)\s*\}\}/gi, (_m, field) => {
      const cred = scope.credential || null;
      if (!cred) return "";
      if (/^user/i.test(field)) return cred.username || "";
      return cred.password || "";
    })
    .replace(/\{\{\s*otp\s*\}\}/gi, () => scope.otp || "");
}

function looksLikePasswordTarget(step) {
  const hay = `${step.target || ""} ${step.label || ""} ${step.selector || ""}`.toLowerCase();
  return /(^|\W)(password|passwd|pass\s|new password|current password)/i.test(hay) ||
         /\[type\s*=\s*['"]?password/i.test(step.selector || "");
}

function looksLikeUsernameTarget(step) {
  const hay = `${step.target || ""} ${step.label || ""}`.toLowerCase();
  return /(email|e-mail|user|userid|username|sign in|apple id|account|login)/i.test(hay);
}

function looksLikeOtpTarget(step) {
  const hay = `${step.target || ""} ${step.label || ""}`.toLowerCase();
  return /(otp|one[\s-]?time|verification|verify|2fa|two[\s-]?factor|auth code|security code|6[\s-]?digit|sms code|passcode)/i.test(hay);
}

async function buildSubstitutionScope(memory) {
  const credential = await getSavedCredential(0).catch(() => null);
  const otp = await getSavedOtp().catch(() => "");
  return { memory: memory || {}, credential, otp };
}

function resolveStepWithScope(step, scope) {
  if (!step || !scope) return step;
  const clone = { ...step };
  if (clone.text) clone.text = substituteScope(clone.text, scope);
  if (clone.url) clone.url = substituteScope(clone.url, scope);
  if (clone.from) clone.from = substituteScope(clone.from, scope);
  if (clone.target) clone.target = substituteScope(clone.target, scope);

  if ((clone.action || "").toLowerCase() === "type" && (!clone.text || clone.text === "")) {
    if (looksLikePasswordTarget(clone) && scope.credential?.password) {
      clone.text = scope.credential.password;
    } else if (looksLikeOtpTarget(clone) && scope.otp) {
      clone.text = scope.otp;
    } else if (looksLikeUsernameTarget(clone) && scope.credential?.username) {
      clone.text = scope.credential.username;
    }
  }
  return clone;
}

function injectedDomOp(op) {
  function pierceAll(root, sel) {
    const hits = [];
    try { (root.querySelectorAll(sel) || []).forEach((el) => hits.push(el)); } catch (_e) {}
    const all = (root.querySelectorAll && root.querySelectorAll("*")) || [];
    for (const el of all) {
      if (el && el.shadowRoot) pierceAll(el.shadowRoot, sel).forEach((h) => hits.push(h));
    }
    return hits;
  }
  function pierceFrames(sel) {
    const hits = [];
    for (const f of document.querySelectorAll("iframe")) {
      try {
        const d = f.contentDocument;
        if (!d) continue;
        pierceAll(d, sel).forEach((h) => hits.push(h));
      } catch (_e) {}
    }
    return hits;
  }
  function relaxSelector(sel) {
    const out = [sel];
    const doubleQuoted = sel.replace(/\[([a-zA-Z-]+)="([^"]+)"\]/g, '[$1*="$2" i]');
    if (doubleQuoted !== sel) out.push(doubleQuoted);
    const singleQuoted = sel.replace(/\[([a-zA-Z-]+)='([^']+)'\]/g, '[$1*="$2" i]');
    if (singleQuoted !== sel && !out.includes(singleQuoted)) out.push(singleQuoted);
    const tagless = sel.replace(/^\s*[a-zA-Z][a-zA-Z0-9-]*(?=[\[:.#*\s>+~])/, "*");
    if (tagless !== sel && !out.includes(tagless)) {
      out.push(tagless);
      const tl2 = tagless.replace(/\[([a-zA-Z-]+)="([^"]+)"\]/g, '[$1*="$2" i]');
      if (tl2 !== tagless && !out.includes(tl2)) out.push(tl2);
    }
    return out;
  }
  function scanByValueProperty(needle) {
    const lower = needle.toLowerCase();
    const inputs = pierceAll(document, 'input,textarea,select,[contenteditable="true"]');
    const hits = [];
    for (const el of inputs) {
      const v = (typeof el.value === "string" ? el.value : "") ||
                (el.isContentEditable ? (el.innerText || "") : "");
      if (v && v.toLowerCase().includes(lower)) hits.push(el);
    }
    return hits;
  }
  function scanByAttrText(attrName, needle) {
    const lower = needle.toLowerCase();
    const all = pierceAll(document, `[${attrName}]`);
    return all.filter((el) => {
      const v = el.getAttribute(attrName) || "";
      return v && v.toLowerCase().includes(lower);
    });
  }
  function findAll(sel) {
    for (const variant of relaxSelector(sel)) {
      const a = pierceAll(document, variant);
      if (a.length) return a;
      const f = pierceFrames(variant);
      if (f.length) return f;
    }
    // Runtime-property scans when attribute selectors fail (Angular/React inputs).
    const valMatch = sel.match(/\[value[*^$|~]?=\s*['"]([^'"]+)['"]/i);
    if (valMatch) {
      const hits = scanByValueProperty(valMatch[1]);
      if (hits.length) return hits;
    }
    const ariaMatch = sel.match(/\[aria-label[*^$|~]?=\s*['"]([^'"]+)['"]/i);
    if (ariaMatch) {
      const hits = scanByAttrText("aria-label", ariaMatch[1]);
      if (hits.length) return hits;
    }
    const placeholderMatch = sel.match(/\[placeholder[*^$|~]?=\s*['"]([^'"]+)['"]/i);
    if (placeholderMatch) {
      const hits = scanByAttrText("placeholder", placeholderMatch[1]);
      if (hits.length) return hits;
    }
    return [];
  }
  function textSurface(el) {
    const t = (el.innerText || el.textContent || "").toLowerCase();
    if (t) return t;
    const parts = [
      typeof el.value === "string" ? el.value : "",
      el.getAttribute ? (el.getAttribute("aria-label") || "") : "",
      el.getAttribute ? (el.getAttribute("title") || "") : "",
      el.getAttribute ? (el.getAttribute("placeholder") || "") : "",
      el.getAttribute ? (el.getAttribute("alt") || "") : ""
    ];
    return parts.filter(Boolean).join(" ").toLowerCase();
  }
  function resolve(sel) {
    const m = (sel || "").match(/^(.*?):(?:has-text|contains)\(\s*['"]?([^'")]+?)['"]?\s*\)(.*)$/i);
    if (m) {
      const before = (m[1] || "").trim() || "*";
      const needle = m[2].toLowerCase();
      const after = (m[3] || "").trim();
      let hits = findAll(before).filter((el) => textSurface(el).includes(needle));
      hits.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
      if (!hits.length && before !== "*") {
        hits = findAll("*").filter((el) => textSurface(el).includes(needle));
        hits.sort((a, b) => a.querySelectorAll("*").length - b.querySelectorAll("*").length);
      }
      for (const h of hits) {
        if (!after) return h;
        try {
          const sub = h.querySelector(after) || pierceAll(h, after)[0];
          if (sub) return sub;
        } catch (_e) {}
      }
      return null;
    }
    if ((sel || "").startsWith("//") || (sel || "").startsWith("(//")) {
      try {
        const r = document.evaluate(sel, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
        if (r.singleNodeValue) return r.singleNodeValue;
      } catch (_e) {}
      for (const f of document.querySelectorAll("iframe")) {
        try {
          const d = f.contentDocument;
          if (!d) continue;
          const r = d.evaluate(sel, d, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          if (r.singleNodeValue) return r.singleNodeValue;
        } catch (_e) {}
      }
      return null;
    }
    return findAll(sel)[0] || null;
  }

  function candidatePool(purpose) {
    if (purpose === "click") {
      return pierceAll(document, 'a,button,[role="button"],[role="link"],[role="tab"],[role="menuitem"],[role="option"],[role="checkbox"],[role="radio"],input[type="submit"],input[type="button"]');
    }
    if (purpose === "input") {
      return pierceAll(document, 'input:not([type="hidden"]):not([type="submit"]):not([type="button"]),textarea,select,[contenteditable="true"]');
    }
    return pierceAll(document, "*");
  }
  function findByTarget(target, pool) {
    if (!target) return null;
    const lower = String(target).toLowerCase().trim();
    if (!lower) return null;
    const tokens = lower.split(/\s+/).filter(Boolean);
    let best = null;
    let bestScore = 0;
    for (const el of pool) {
      const t = textSurface(el);
      if (!t) continue;
      let score = 0;
      if (t === lower) score = 10000;
      else if (t.includes(lower)) score = 5000 - Math.min(4000, t.length);
      else if (lower.includes(t)) score = 2000 - Math.min(1000, lower.length - t.length);
      else {
        const parts = new Set(t.split(/\s+/).filter(Boolean));
        let overlap = 0;
        for (const x of tokens) if (parts.has(x)) overlap += 1;
        score = overlap * 200;
      }
      if (score > bestScore) {
        bestScore = score;
        best = el;
      }
    }
    return bestScore > 0 ? best : null;
  }
  function resolveForAction(op, purpose) {
    if (op.selector) {
      const viaSelector = resolve(op.selector);
      if (viaSelector) return { el: viaSelector, via: "selector" };
    }
    if (op.target) {
      const pool = candidatePool(purpose);
      const viaTarget = findByTarget(op.target, pool);
      if (viaTarget) return { el: viaTarget, via: "target" };
    }
    if (op.selector) {
      const viaSel2 = resolve(op.selector);
      if (viaSel2) return { el: viaSel2, via: "selector" };
    }
    return null;
  }

  const kind = op && op.kind;
  if (kind === "click") {
    const r = resolveForAction(op, "click");
    if (!r) return { ok: false };
    r.el.scrollIntoView({ behavior: "instant", block: "center" });
    if (typeof r.el.click === "function") r.el.click();
    else r.el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    return { ok: true, via: r.via };
  }
  if (kind === "type") {
    const r = resolveForAction(op, "input");
    if (!r) return { ok: false };
    r.el.scrollIntoView({ behavior: "instant", block: "center" });
    r.el.focus();
    if ("value" in r.el) r.el.value = op.text;
    else r.el.textContent = op.text;
    r.el.dispatchEvent(new Event("input", { bubbles: true }));
    r.el.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true, via: r.via };
  }
  if (kind === "extract") {
    let r = null;
    if (op.selector) {
      const el = resolve(op.selector);
      if (el) r = { el, via: "selector" };
    }
    if (!r && op.target) {
      const inputPool = candidatePool("input");
      const elIn = findByTarget(op.target, inputPool);
      if (elIn) r = { el: elIn, via: "target-input" };
      if (!r) {
        const elAny = findByTarget(op.target, candidatePool("any"));
        if (elAny) r = { el: elAny, via: "target-any" };
      }
    }
    if (!r && !op.selector && !op.target) {
      r = { el: document.body, via: "body-default" };
    }
    if (!r) return { ok: false, value: "" };
    const el = r.el;
    const tag = el.tagName ? el.tagName.toLowerCase() : "";
    let value = "";
    if (tag === "input" || tag === "textarea" || tag === "select") value = el.value || "";
    else if (el.isContentEditable) value = el.innerText || el.textContent || "";
    else value = (el.innerText || el.textContent || "").trim();
    return { ok: true, value, via: r.via };
  }
  if (kind === "scroll_into_view") {
    const r = resolveForAction(op, "click");
    if (!r) return { ok: false };
    r.el.scrollIntoView({ behavior: "instant", block: "center" });
    return { ok: true, via: r.via };
  }
  if (kind === "scroll_page") {
    const t = (op.target || "").toLowerCase();
    const d = Number(op.delta) || 600;
    if (t === "top") window.scrollTo(0, 0);
    else if (t === "bottom") window.scrollTo(0, document.body.scrollHeight);
    else if (t === "up") window.scrollBy(0, -d);
    else window.scrollBy(0, d);
    return { ok: true };
  }
  return { ok: false, error: "unknown op" };
}

async function executeAutomationStep(rawStep, context = {}) {
  const activeTab = await getActiveTab();
  const fallbackTabId = activeTab.id;
  let currentTabId = context.currentTabId || fallbackTabId;
  const scope = await buildSubstitutionScope(context.memory || {});
  const step = resolveStepWithScope(rawStep, scope);
  const action = (step?.action || "").toLowerCase();
  const selectors = getStepSelectors(step);

  if (action === "note") {
    const key = step.storeAs || step.label || `note_${Date.now()}`;
    const value = step.text || step.from || "";
    return { log: `note → memory[${key}]`, currentTabId, memory: { [key]: value } };
  }

  if (action === "navigate") {
    if (!step.url) throw new Error("Missing url for navigate action.");
    const targetTabId = Number(step.tabId) || currentTabId;
    await chrome.tabs.update(targetTabId, { url: step.url, active: true });
    await waitForTabComplete(targetTabId);
    const idle = await awaitPageIdle(targetTabId, { quietMs: 800, maxMs: 30000 });
    return { log: `navigated to ${step.url}${idle?.timedOut ? " (idle wait timed out)" : ""}`, currentTabId: targetTabId };
  }

  if (action === "new_tab") {
    const tab = await chrome.tabs.create({ url: step.url || "about:blank", active: true });
    if (step.url) {
      await waitForTabComplete(tab.id);
      await awaitPageIdle(tab.id, { quietMs: 800, maxMs: 30000 });
    }
    return { log: `opened new tab ${tab.id}`, currentTabId: tab.id };
  }

  if (action === "switch_tab") {
    let targetTabId = Number(step.tabId) || 0;

    // Resolve by 1-based index.
    if (!targetTabId && step.tabIndex != null) {
      const allTabs = await chrome.tabs.query({ currentWindow: true });
      const idx = Number(step.tabIndex) - 1;
      if (idx < 0 || idx >= allTabs.length) throw new Error(`Tab index ${step.tabIndex} out of range (${allTabs.length} tabs open).`);
      targetTabId = allTabs[idx].id;
    }

    // Resolve by title (partial, case-insensitive).
    if (!targetTabId && step.tabTitle) {
      const needle = step.tabTitle.toLowerCase();
      const allTabs = await chrome.tabs.query({ currentWindow: true });
      const found = allTabs.find((t) => (t.title || "").toLowerCase().includes(needle));
      if (!found) throw new Error(`No tab with title matching "${step.tabTitle}".`);
      targetTabId = found.id;
    }

    // Resolve by URL fragment (partial, case-insensitive).
    if (!targetTabId && step.tabUrl) {
      const needle = step.tabUrl.toLowerCase();
      const allTabs = await chrome.tabs.query({ currentWindow: true });
      const found = allTabs.find((t) => (t.url || "").toLowerCase().includes(needle));
      if (!found) throw new Error(`No tab with URL matching "${step.tabUrl}".`);
      targetTabId = found.id;
    }

    if (!targetTabId) throw new Error("switch_tab needs tabId, tabIndex, tabTitle, or tabUrl.");
    await chrome.tabs.update(targetTabId, { active: true });
    await awaitPageIdle(targetTabId, { quietMs: 500, maxMs: 15000 });
    return { log: `switched to tab ${targetTabId}`, currentTabId: targetTabId };
  }

  if (action === "close_tab") {
    const targetTabId = Number(step.tabId) || currentTabId;
    await chrome.tabs.remove(targetTabId);
    const newActive = await getActiveTab();
    return { log: `closed tab ${targetTabId}`, currentTabId: newActive.id };
  }

  if (action === "wait") {
    const targetMode = (step.target || "").toLowerCase();
    if (targetMode === "idle" || targetMode === "loaded" || targetMode === "complete") {
      const idle = await awaitPageIdle(currentTabId, { quietMs: 800, maxMs: Number(step.ms) || 30000 });
      return { log: `waited for idle${idle?.timedOut ? " (timed out)" : ""}`, currentTabId };
    }
    const ms = Number(step.ms) || 1000;
    await new Promise((r) => setTimeout(r, ms));
    return { log: `waited ${ms}ms`, currentTabId };
  }

  const target = step.target || step.label || "";

  if (action === "click") {
    const trySel = selectors.length ? selectors : [""];
    let outcome = null;
    for (const selector of trySel) {
      const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "click", selector, target }]);
      if (res?.ok) { outcome = { ...res, selector }; break; }
    }
    if (!outcome) {
      const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "click", selector: "", target }]);
      if (res?.ok) outcome = { ...res, selector: "" };
    }
    if (!outcome) {
      return {
        currentTabId,
        skipped: true,
        reason: `target "${target}" not on current page`,
        log: `skipped (no match for "${target}")`
      };
    }
    try {
      await Promise.race([
        waitForTabComplete(currentTabId, 8000).catch(() => null),
        new Promise((r) => setTimeout(r, 400))
      ]);
    } catch (_e) {}
    const idle = await awaitPageIdle(currentTabId, { quietMs: 700, maxMs: 20000 });
    return {
      log: `clicked via ${outcome.via} (${outcome.selector || target})${idle?.timedOut ? " [idle timeout]" : ""}`,
      currentTabId
    };
  }

  if (action === "type") {
    const text = step.text || "";
    const trySel = selectors.length ? selectors : [""];
    let outcome = null;
    for (const selector of trySel) {
      const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "type", selector, text, target }]);
      if (res?.ok) { outcome = { ...res, selector }; break; }
    }
    if (!outcome) {
      const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "type", selector: "", text, target }]);
      if (res?.ok) outcome = { ...res, selector: "" };
    }
    if (!outcome) {
      return {
        currentTabId,
        skipped: true,
        reason: `input "${target}" not on current page`,
        log: `skipped (no input matching "${target}")`
      };
    }
    const idle = await awaitPageIdle(currentTabId, { quietMs: 500, maxMs: 12000 });
    return {
      log: `typed into ${outcome.via} (${outcome.selector || target})${idle?.timedOut ? " [idle timeout]" : ""}`,
      currentTabId
    };
  }

  if (action === "extract") {
    const extractSelectors = selectors.length ? selectors : [""];
    let captured = "";
    let via = "";
    let usedSelector = "";
    for (const selector of extractSelectors) {
      const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "extract", selector, target }]);
      if (res?.ok && typeof res.value === "string" && res.value.trim()) {
        captured = res.value.trim();
        via = res.via || "selector";
        usedSelector = selector;
        break;
      }
    }
    if (!captured && !extractSelectors.includes("body")) {
      const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "extract", selector: "body", target: "" }]);
      if (res?.ok && res.value) {
        captured = res.value.trim();
        via = "body-fallback";
        usedSelector = "body";
      }
    }
    if (!captured) {
      return {
        currentTabId,
        skipped: true,
        reason: `nothing to extract for "${target}"`,
        log: `skipped extract ("${target}")`
      };
    }
    const key = step.storeAs || step.label || `extract_${Date.now()}`;
    const lastForKey = context.memory && context.memory[key];
    const duplicate = typeof lastForKey === "string" && lastForKey === captured;
    return {
      log: `extracted ${captured.length} chars via ${via} (${usedSelector || target}) → memory[${key}]${duplicate ? " (duplicate)" : ""}`,
      currentTabId,
      memory: duplicate ? undefined : { [key]: captured }
    };
  }

  if (action === "scroll") {
    if (selectors.length || step.target) {
      const trySel = selectors.length ? selectors : [""];
      let outcome = null;
      for (const selector of trySel) {
        const res = await runInTab(currentTabId, injectedDomOp, [{ kind: "scroll_into_view", selector, target }]);
        if (res?.ok) { outcome = { ...res, selector }; break; }
      }
      if (outcome) {
        await awaitPageIdle(currentTabId, { quietMs: 400, maxMs: 8000 });
        return { log: `scrolled ${outcome.via} (${outcome.selector || target}) into view`, currentTabId };
      }
      // Fall through to page scroll rather than failing.
    }
    const direction = (step.text || "down").toLowerCase();
    const delta = Number(step.ms) || 600;
    await runInTab(currentTabId, injectedDomOp, [{ kind: "scroll_page", target: direction, delta }]);
    await awaitPageIdle(currentTabId, { quietMs: 400, maxMs: 8000 });
    return { log: `scrolled ${direction}${direction === "up" || direction === "down" ? ` ${delta}px` : ""}`, currentTabId };
  }

  // Sikuli-style: click at absolute page coordinates.
  if (action === "click_at") {
    const cx = Number(step.x) || 0;
    const cy = Number(step.y) || 0;
    await runInTab(currentTabId, ({ x, y }) => {
      const el = document.elementFromPoint(x, y);
      if (el) {
        el.scrollIntoView({ behavior: "instant", block: "center" });
        el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      } else {
        document.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
      }
    }, [{ x: cx, y: cy }]);
    await Promise.race([
      waitForTabComplete(currentTabId, 5000).catch(() => null),
      new Promise((r) => setTimeout(r, 300))
    ]);
    await awaitPageIdle(currentTabId, { quietMs: 600, maxMs: 15000 });
    return { log: `clicked at (${cx}, ${cy})`, currentTabId };
  }

  if (action === "screenshot") {
    let dataUrl = null;
    try {
      dataUrl = await chrome.tabs.captureVisibleTab(undefined, { format: "jpeg", quality: 50 });
    } catch (_err) {
      // Some tabs (chrome://, extension pages) cannot be captured; keep going.
    }
    return { log: "captured screenshot", currentTabId, screenshot: dataUrl };
  }

  throw new Error(`Unsupported action: ${action}`);
}

function broadcastEvent(event) {
  try {
    chrome.runtime.sendMessage({ type: "SETU_AUTOPILOT_EVENT", event }).catch(() => {});
  } catch (_err) {
    // No listeners yet (side panel closed) — ignore.
  }
}

async function executeAutomationPlan(plan, options = {}) {
  const logs = [];
  let context = options.context || { currentTabId: (await getActiveTab()).id };
  if (!context.memory) context.memory = {};
  const retryCount = Math.max(0, Number(options.retryCount) || 0);
  const continueOnError = Boolean(options.continueOnError);
  const emit = typeof options.emit === "function" ? options.emit : () => {};

  for (const [index, rawStep] of plan.steps.entries()) {
    const step = rawStep || {};
    const action = (step.action || "").toLowerCase();
    const label = step.label || `${action} step ${index + 1}`;
    emit({ kind: "step_start", index, label, action });
    let attempt = 0;
    let done = false;
    while (!done) {
      try {
        const result = await executeAutomationStep(step, context);
        if (result && result.skipped) {
          logs.push(`⏭️ ${label}: ${result.reason || "skipped"}`);
          emit({ kind: "step_skipped", index, label, reason: result.reason || "skipped" });
          done = true;
          continue;
        }
        const mergedMemory = result.memory
          ? { ...context.memory, ...result.memory }
          : context.memory;
        context = { ...context, ...result, memory: mergedMemory };
        if (result.memory) {
          Object.entries(result.memory).forEach(([key, value]) => {
            emit({
              kind: "memory_set",
              key,
              preview: typeof value === "string" ? value.slice(0, 400) : JSON.stringify(value).slice(0, 400),
              size: typeof value === "string" ? value.length : JSON.stringify(value).length
            });
          });
        }
        const realProductive = new Set(["click", "type", "navigate", "new_tab", "switch_tab", "close_tab"]);
        const softProductive = new Set(["scroll"]);
        const productive =
          realProductive.has(action) ||
          softProductive.has(action) ||
          (action === "extract" && !!result.memory);
        const realProgress =
          realProductive.has(action) ||
          (action === "extract" && !!result.memory);
        const suffix = attempt > 0 ? ` (attempt ${attempt + 1})` : "";
        logs.push(`✅ ${label}${suffix}: ${result.log}`);
        emit({
          kind: "step_done",
          index,
          label,
          log: result.log,
          screenshot: result.screenshot || null,
          attempt,
          productive,
          realProgress,
          action
        });
        done = true;
      } catch (err) {
        if (attempt < retryCount) {
          logs.push(`⚠️ ${label}: ${err.message} — retrying...`);
          emit({ kind: "step_retry", index, label, error: err.message, attempt });
          attempt += 1;
        } else {
          logs.push(`❌ ${label}: ${err.message}`);
          emit({ kind: "step_error", index, label, error: err.message, attempt });
          if (continueOnError) {
            done = true;
          } else {
            return { logs, context };
          }
        }
      }
    }
  }

  return { logs, context };
}

async function runAutopilot(task, historyMessages, options = {}) {
  const maxIterations = Math.max(1, Number(options.maxIterations) || AUTOPILOT_MAX_ITERATIONS);
  const retryCount = Math.max(0, Number(options.retryCount) || 1);
  const allLogs = [];
  let context = { currentTabId: (await getActiveTab()).id, memory: {} };
  let pageInfo = await capturePageContext(context.currentTabId);
  let lastReason = "";
  let stuckStreak = 0;
  let noStepsStreak = 0;
  let selfCorrectHint = "";
  let totalRealProgress = 0;
  let totalSkipped = 0;
  let totalNoteOnly = 0;
  let prematureDoneRejections = 0;
  const PREMATURE_DONE_LIMIT = 2;
  const recentScreenshots = [];
  const allScreenshots = [];
  const MAX_UPLOAD_SCREENSHOTS = 20;

  broadcastEvent({ kind: "start", task, maxIterations });

  for (let iteration = 1; iteration <= maxIterations; iteration += 1) {
    try {
      broadcastEvent({ kind: "iter_start", iteration, pageInfo });
      const memoryKeys = Object.keys(context.memory || {});
      const memoryPreview = memoryKeys.length
        ? memoryKeys
            .map((k) => {
              const v = context.memory[k];
              const str = typeof v === "string" ? v : JSON.stringify(v);
              return `  ${k} (${str.length} chars): ${str.slice(0, 300)}${str.length > 300 ? "…" : ""}`;
            })
            .join("\n")
        : "(empty)";

      const hintBlock = selfCorrectHint ? `\n\nSelf-correction hint:\n${selfCorrectHint}` : "";
      const iterText =
        iteration === 1
          ? task
          : `Task (runbook):\n${task}\n\nCurrent page:\n${JSON.stringify(pageInfo)}\n\nMemory (use {{memory.key}} to reference in step fields; {{cred.user}} / {{cred.pass}} / {{otp}} substitute saved credentials and OTP):\n${memoryPreview}\n\nRecent steps:\n${allLogs.slice(-25).join("\n") || "(none)"}${hintBlock}\n\nDecide dynamically: if the runbook's goal is satisfied based on memory + current page, reply {"done":true,"reason":"..."}. Otherwise reply with the next {"steps":[...]} — as few as needed. Don't pad. Never reply with empty steps; if blocked, navigate elsewhere or use note to record the blocker and keep going.`;
      selfCorrectHint = "";

      const imagesForThisCall = recentScreenshots.slice(-1);
      const iterContent = imagesForThisCall.length
        ? [
            { type: "text", text: iterText },
            ...imagesForThisCall.map((url) => ({ type: "image_url", image_url: { url } }))
          ]
        : iterText;

      let plan = null;
      let planErr = null;
      for (let attempt = 1; attempt <= AUTOPILOT_PLAN_RETRY_LIMIT; attempt += 1) {
        try {
          plan = await generateAutomationPlan(iterContent, historyMessages);
          planErr = null;
          break;
        } catch (err) {
          planErr = err;
          if (err && err.code === AUTH_REQUIRED_ERROR) {
            throw err;
          }
          const backoffMs = Math.min(15000, 1000 * Math.pow(2, attempt - 1));
          allLogs.push(`⚠️ [iter ${iteration}] plan attempt ${attempt} failed: ${err.message} — retrying in ${backoffMs}ms`);
          broadcastEvent({ kind: "plan_retry", iteration, attempt, error: err.message });
          await new Promise((r) => setTimeout(r, backoffMs));
        }
      }
      if (!plan) {
        allLogs.push(`❌ [iter ${iteration}] plan error after ${AUTOPILOT_PLAN_RETRY_LIMIT} attempts: ${planErr?.message || "unknown"}`);
        broadcastEvent({ kind: "plan_error", iteration, error: planErr?.message || "unknown" });
        selfCorrectHint = `Last iteration could not get a plan from the model (${planErr?.message || "unknown"}). Re-read the page state and propose a different next step.`;
        stuckStreak += 1;
        continue;
      }

      if (plan.done) {
        if (totalRealProgress < 1 && prematureDoneRejections < PREMATURE_DONE_LIMIT) {
          prematureDoneRejections += 1;
          allLogs.push(`✋ [iter ${iteration}] rejected premature done — no real browser actions completed yet (only ${totalNoteOnly} notes, ${totalSkipped} skipped). Reason offered: "${plan.reason || ""}".`);
          broadcastEvent({ kind: "done_rejected", iteration, reason: plan.reason || "", reason_kind: "no_real_progress" });
          selfCorrectHint = `You replied done:true but the run has zero successful click/type/navigate/extract actions. Notes alone do not satisfy the runbook. Re-read the current page (URL=${pageInfo?.url || "?"}) and the runbook phases that have not produced their target memory keys, then emit concrete steps to actually perform them. Do not emit done again until you have completed real browser actions for each phase.`;
          continue;
        }
        lastReason = plan.reason || "autopilot marked task complete";
        allLogs.push(`✓ [iter ${iteration}] done: ${lastReason}`);
        broadcastEvent({ kind: "done", iteration, reason: lastReason });
        break;
      }

      if (!Array.isArray(plan.steps) || !plan.steps.length) {
        noStepsStreak += 1;
        allLogs.push(`⚠️ [iter ${iteration}] planner returned no steps (${noStepsStreak}/${AUTOPILOT_NO_STEPS_LIMIT}).`);
        broadcastEvent({ kind: "no_steps", iteration, streak: noStepsStreak });
        if (noStepsStreak >= AUTOPILOT_NO_STEPS_LIMIT) {
          allLogs.push(`⏹ autopilot: ${noStepsStreak} consecutive empty plans. Stopping.`);
          broadcastEvent({ kind: "stuck", iteration, reason: "empty_plans" });
          break;
        }
        selfCorrectHint = "Previous reply had no steps. Pick the next action concretely: navigate, click, type, or note the blocker — never reply empty.";
        stuckStreak += 1;
        continue;
      }
      noStepsStreak = 0;

      broadcastEvent({ kind: "plan_ready", iteration, steps: plan.steps });

      let iterationSuccesses = 0;
      let iterationRealProgress = 0;
      let iterationNotes = 0;
      let iterationSkipped = 0;
      let iterationStepCount = plan.steps.length;
      const { logs, context: nextContext } = await executeAutomationPlan(plan, {
        retryCount,
        continueOnError: true,
        context,
        emit: (evt) => {
          if (evt.kind === "step_done") {
            if (evt.productive) iterationSuccesses += 1;
            if (evt.realProgress) iterationRealProgress += 1;
            if (evt.action === "note") iterationNotes += 1;
            if (evt.screenshot) {
              recentScreenshots.push(evt.screenshot);
              while (recentScreenshots.length > 2) recentScreenshots.shift();
              if (allScreenshots.length < MAX_UPLOAD_SCREENSHOTS) {
                allScreenshots.push(evt.screenshot);
              }
            }
          }
          if (evt.kind === "step_skipped") iterationSkipped += 1;
          broadcastEvent({ ...evt, iteration });
        }
      });
      logs.forEach((line) => allLogs.push(`[iter ${iteration}] ${line}`));
      context = nextContext;
      pageInfo = await capturePageContext(context.currentTabId);
      totalRealProgress += iterationRealProgress;
      totalSkipped += iterationSkipped;
      totalNoteOnly += iterationNotes;
      broadcastEvent({
        kind: "iter_end",
        iteration,
        pageInfo,
        successes: iterationSuccesses,
        realProgress: iterationRealProgress,
        skipped: iterationSkipped,
        notes: iterationNotes
      });

      const skipRatio = iterationStepCount ? iterationSkipped / iterationStepCount : 0;
      const noteSpam = iterationNotes >= 3 && iterationRealProgress === 0;

      if (iterationRealProgress === 0) {
        stuckStreak += 1;
        const reasons = [];
        if (skipRatio >= 0.5) reasons.push(`skip ratio ${Math.round(skipRatio * 100)}% (${iterationSkipped}/${iterationStepCount})`);
        if (noteSpam) reasons.push(`note-only (${iterationNotes} notes, no real actions)`);
        const reasonText = reasons.length ? ` — ${reasons.join("; ")}` : "";
        if (stuckStreak === AUTOPILOT_STUCK_HINT_AT || skipRatio >= 0.7 || noteSpam) {
          const skipHint = skipRatio >= 0.5
            ? `\nMost steps were skipped because the targets weren't on the current page. Don't dump 30 speculative clicks across pages — emit ONE step at a time, observe the resulting page, then emit the next.`
            : "";
          const noteHint = noteSpam
            ? `\nYou keep emitting note actions. Notes don't progress the runbook — they only record memory. Replace them with the actual click/type/navigate that the phase calls for.`
            : "";
          selfCorrectHint = `Iteration ${iteration} made zero real progress${reasonText}. The current URL is ${pageInfo?.url || "?"} with title "${pageInfo?.title || ""}". Pick the SINGLE next action that fits THIS page. If the page is wrong, emit a navigate step.${skipHint}${noteHint}`;
        }
        if (stuckStreak >= AUTOPILOT_STUCK_THRESHOLD) {
          allLogs.push(`⏹ autopilot stuck: ${stuckStreak} iterations with no real progress${reasonText}. Stopping.`);
          broadcastEvent({ kind: "stuck", iteration, stuckStreak });
          break;
        }
      } else {
        stuckStreak = 0;
        if (skipRatio >= 0.5) {
          selfCorrectHint = `${iterationSkipped} of ${iterationStepCount} steps were skipped (target not on page). Stop batching speculative steps across pages — emit one action at a time and let the page response guide the next.`;
        }
      }

      if (iteration === maxIterations) {
        allLogs.push(`⏹ autopilot reached max iterations (${maxIterations}).`);
        broadcastEvent({ kind: "max_iterations", iteration: maxIterations, task });
      }
    } catch (err) {
      if (err && err.code === AUTH_REQUIRED_ERROR) {
        throw err;
      }
      allLogs.push(`⚠️ [iter ${iteration}] iteration error: ${err.message} — continuing.`);
      broadcastEvent({ kind: "iter_error", iteration, error: err.message });
      selfCorrectHint = `Previous iteration threw: ${err.message}. Recover by re-reading the current page and choosing a different next step.`;
      stuckStreak += 1;
      try { pageInfo = await capturePageContext(context.currentTabId); } catch (_e) {}
      if (stuckStreak >= AUTOPILOT_STUCK_THRESHOLD) {
        allLogs.push(`⏹ autopilot: too many iteration errors. Stopping.`);
        broadcastEvent({ kind: "stuck", iteration, reason: "iter_errors" });
        break;
      }
    }
  }

  broadcastEvent({ kind: "finished", reason: lastReason });
  return {
    logs: allLogs,
    reason: lastReason,
    task,
    memory: context.memory || {},
    screenshots: allScreenshots
  };
}

async function appendHistoryItem(item) {
  const current = await chrome.storage.local.get([CHAT_HISTORY_KEY]);
  const history = Array.isArray(current[CHAT_HISTORY_KEY]) ? current[CHAT_HISTORY_KEY] : [];
  history.push(item);
  const trimmed = history.slice(-MAX_HISTORY_ITEMS);
  await chrome.storage.local.set({ [CHAT_HISTORY_KEY]: trimmed });
}

async function getPlaybooks() {
  const data = await chrome.storage.local.get([PLAYBOOKS_KEY]);
  return Array.isArray(data[PLAYBOOKS_KEY]) ? data[PLAYBOOKS_KEY] : [];
}

async function savePlaybooks(playbooks) {
  await chrome.storage.local.set({ [PLAYBOOKS_KEY]: playbooks });
}

function normalizeHistoryItems(rawItems) {
  if (!Array.isArray(rawItems)) {
    return [];
  }

  const normalized = [];
  rawItems.forEach((item) => {
    // Backward compatibility: old prompt/response pair format.
    if (typeof item?.prompt === "string" || typeof item?.response === "string") {
      if (item.prompt) {
        normalized.push({
          id: `${item.id || crypto.randomUUID()}-u`,
          role: "user",
          content: item.prompt,
          createdAt: item.createdAt || new Date().toISOString()
        });
      }
      if (item.response) {
        normalized.push({
          id: `${item.id || crypto.randomUUID()}-a`,
          role: "assistant",
          content: item.response,
          createdAt: item.createdAt || new Date().toISOString()
        });
      }
      return;
    }

    if (item && (item.role === "user" || item.role === "assistant")) {
      normalized.push({
        id: item.id || crypto.randomUUID(),
        role: item.role,
        content: item.content || "",
        createdAt: item.createdAt || new Date().toISOString()
      });
    }
  });

  return normalized.slice(-MAX_HISTORY_ITEMS);
}

async function openSidePanelForTab(tabId) {
  if (!tabId) {
    return;
  }
  await chrome.sidePanel.setOptions({
    tabId,
    path: "setu-sidepanel.html",
    enabled: true
  });
  await chrome.sidePanel.open({ tabId });
}

async function setupSidePanelBehavior() {
  try {
    await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
  } catch (_err) {
    // Keep fallback click handler below for older behavior differences.
  }
}

chrome.runtime.onInstalled.addListener(() => {
  setupSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  setupSidePanelBehavior();
});

chrome.action.onClicked.addListener(async (tab) => {
  try {
    await openSidePanelForTab(tab?.id);
  } catch (_err) {
    // Ignore and let user open from extension menu if needed.
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "SETU_CLAUDE_MESSAGE") {
    const prompt = (message?.payload?.prompt || "").trim();
    const historyMessages = normalizeHistoryItems(message?.payload?.history || []);
    sendChatMessage(prompt, historyMessages)
      .then(async (text) => {
        const now = new Date().toISOString();
        await appendHistoryItem({
          id: crypto.randomUUID(),
          role: "user",
          content: prompt,
          createdAt: now
        });
        await appendHistoryItem({
          id: crypto.randomUUID(),
          role: "assistant",
          content: text,
          createdAt: new Date().toISOString()
        });
        sendResponse({ ok: true, text });
      })
      .catch((err) => sendResponse(authErrorResponse(err) || { ok: false, error: err.message }));

    return true;
  }

  if (message?.type === "SETU_PLAN_TASK") {
    const task = (message?.payload?.task || "").trim();
    const historyMessages = normalizeHistoryItems(message?.payload?.history || []);
    (async () => {
      const plan = await generateAutomationPlan(task, historyMessages);
      sendResponse({ ok: true, plan });
    })().catch((err) => sendResponse(authErrorResponse(err) || { ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_EXECUTE_STEP") {
    const step = message?.payload?.step || {};
    const context = message?.payload?.context || {};
    (async () => {
      const result = await executeAutomationStep(step, context);
      sendResponse({ ok: true, result });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_RUN_STEPS") {
    const stepsText = (message?.payload?.stepsText || "").trim();
    const retryCount = Number(message?.payload?.retryCount) || 0;
    (async () => {
      const steps = parseStepsText(stepsText);
      if (!steps.length) {
        sendResponse({ ok: false, error: "No recognizable steps found. Check the syntax reference." });
        return;
      }
      const plan = { steps };
      broadcastEvent({ kind: "start", task: "Steps run", maxIterations: 1 });
      broadcastEvent({ kind: "plan_ready", iteration: 1, steps });
      const { logs, context } = await executeAutomationPlan(plan, {
        retryCount,
        continueOnError: true,
        emit: (evt) => broadcastEvent({ ...evt, iteration: 1 })
      });
      broadcastEvent({ kind: "done", iteration: 1, reason: "steps complete" });
      broadcastEvent({ kind: "finished", reason: "steps complete" });
      const summary = `Steps Run:\n\n${logs.join("\n")}`;
      await appendHistoryItem({ id: crypto.randomUUID(), role: "user", content: `Steps:\n${stepsText}`, createdAt: new Date().toISOString() });
      await appendHistoryItem({ id: crypto.randomUUID(), role: "assistant", content: summary, createdAt: new Date().toISOString() });
      sendResponse({ ok: true, summary, logs, memory: context.memory || {} });
    })().catch((err) => {
      broadcastEvent({ kind: "finished", reason: err.message });
      sendResponse({ ok: false, error: err.message });
    });
    return true;
  }

  if (message?.type === "SETU_MCP_INVALIDATE") {
    mcpInvalidateCache(message?.payload?.id || null);
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "SETU_MCP_TEST") {
    const cfg = message?.payload || {};
    (async () => {
      if (cfg.transport !== "http") {
        sendResponse({ ok: true, message: "stdio servers launch via the Setu runner; saved locally." });
        return;
      }
      if (!/^https?:\/\//i.test(cfg.url || "")) {
        sendResponse({ ok: false, error: "Enter an http(s) URL first." });
        return;
      }
      try {
        const headers = cfg.authHeader ? { Authorization: cfg.authHeader } : {};
        const res = await fetch(cfg.url, { method: "OPTIONS", headers });
        if (res.ok || res.status === 405 || res.status === 401) {
          sendResponse({ ok: true, message: `Reachable (HTTP ${res.status}).` });
        } else {
          sendResponse({ ok: false, error: `Server responded with HTTP ${res.status}.` });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err.message || "Could not reach server." });
      }
    })();
    return true;
  }

  if (message?.type === "SETU_EXECUTE_PLAN" || message?.type === "SETU_AUTOMATE_TASK") {
    const plan = message?.payload?.plan || null;
    const task = (message?.payload?.task || "").trim();
    const historyMessages = normalizeHistoryItems(message?.payload?.history || []);
    const retryCount = Number(message?.payload?.retryCount) || 0;
    const continueOnError = Boolean(message?.payload?.continueOnError);
    (async () => {
      const resolvedPlan = plan || (await generateAutomationPlan(task, historyMessages));
      if (resolvedPlan?.done) {
        sendResponse({ ok: true, summary: `Task already complete: ${resolvedPlan.reason || ""}`, logs: [], plan: resolvedPlan });
        return;
      }
      const { logs } = await executeAutomationPlan(resolvedPlan, { retryCount, continueOnError });
      const summary = `Automation Plan Executed:\n\n${logs.join("\n")}`;
      await appendHistoryItem({
        id: crypto.randomUUID(),
        role: "user",
        content: `Automate: ${task}`,
        createdAt: new Date().toISOString()
      });
      await appendHistoryItem({
        id: crypto.randomUUID(),
        role: "assistant",
        content: summary,
        createdAt: new Date().toISOString()
      });
      sendResponse({ ok: true, summary, logs, plan: resolvedPlan });
    })().catch((err) => sendResponse(authErrorResponse(err) || { ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTOPILOT_TASK") {
    const task = (message?.payload?.task || "").trim();
    const historyMessages = normalizeHistoryItems(message?.payload?.history || []);
    const maxIterations = Number(message?.payload?.maxIterations) || AUTOPILOT_MAX_ITERATIONS;
    const retryCount = Number(message?.payload?.retryCount) || 1;
    (async () => {
      const run = await runAutopilot(task, historyMessages, { maxIterations, retryCount });
      const summary = `Autopilot Run${run.reason ? ` — ${run.reason}` : ""}:\n\n${run.logs.join("\n")}`;
      await appendHistoryItem({
        id: crypto.randomUUID(),
        role: "user",
        content: `Autopilot: ${task}`,
        createdAt: new Date().toISOString()
      });
      await appendHistoryItem({
        id: crypto.randomUUID(),
        role: "assistant",
        content: summary,
        createdAt: new Date().toISOString()
      });
      sendResponse({
        ok: true,
        summary,
        logs: run.logs,
        reason: run.reason || "",
        task: run.task || task,
        memory: run.memory || {},
        screenshots: run.screenshots || []
      });
    })().catch((err) => sendResponse(authErrorResponse(err) || { ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTH_GET_SESSION") {
    (async () => {
      const user = await ensureSession().catch(() => null);
      sendResponse({ ok: true, user: user || null });
    })();
    return true;
  }

  if (message?.type === "SETU_AUTH_SIGN_IN") {
    const identifier = message?.payload?.identifier || "";
    const password = message?.payload?.password || "";
    const portal = message?.payload?.portal || undefined;
    signInWithPassword({ identifier, password, portal })
      .then((user) => sendResponse({ ok: true, user }))
      .catch((err) => sendResponse({ ok: false, error: err.message, code: err.code || null }));
    return true;
  }

  if (message?.type === "SETU_AUTH_GOOGLE_SIGN_IN") {
    const portal = message?.payload?.portal || undefined;
    beginGoogleSignIn({ portal })
      .then((user) => sendResponse({ ok: true, user }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTH_SIGN_OUT") {
    authSignOut()
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_INTEGRATIONS_LIST") {
    listIntegrationConfigs()
      .then((items) => sendResponse({ ok: true, items }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_INTEGRATIONS_CONNECT") {
    const tool = message?.payload?.tool;
    const config = message?.payload?.config || {};
    (async () => {
      const adapter = getAdapter(tool);
      const validated = await adapter.connect(config);
      await saveIntegrationConfig(tool, validated);
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_INTEGRATIONS_TEST") {
    const tool = message?.payload?.tool;
    (async () => {
      const adapter = getAdapter(tool);
      const config = await loadIntegrationConfig(tool);
      if (!config) throw new Error("Not connected yet — save credentials first.");
      const result = await adapter.test(config);
      sendResponse({ ok: true, ...(result || {}) });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_INTEGRATIONS_DISCONNECT") {
    const tool = message?.payload?.tool;
    (async () => {
      getAdapter(tool);
      await clearIntegrationConfig(tool);
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_INTEGRATIONS_UPLOAD") {
    const tool = message?.payload?.tool;
    const payload = message?.payload || {};
    (async () => {
      const adapter = getAdapter(tool);
      const config = await loadIntegrationConfig(tool);
      if (!config) throw new Error(`${tool}: not connected.`);
      const summary = payload.summary || formatIntegrationSummary({
        task: payload.task,
        reason: payload.reason,
        logs: payload.logs,
        memory: payload.memory,
        timestamp: payload.timestamp
      });
      const result = await adapter.upload({
        summary,
        screenshots: Array.isArray(payload.screenshots) ? payload.screenshots : [],
        config,
        task: payload.task,
        reason: payload.reason,
        logs: payload.logs || []
      });
      sendResponse({ ok: true, ...(result || {}) });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_PLAYBOOK_LIST") {
    getPlaybooks()
      .then((items) => sendResponse({ ok: true, items }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_PLAYBOOK_SAVE") {
    const name = (message?.payload?.name || "").trim();
    const plan = message?.payload?.plan;
    if (!name || !Array.isArray(plan?.steps)) {
      sendResponse({ ok: false, error: "Playbook requires name and valid plan steps." });
      return false;
    }
    (async () => {
      const items = await getPlaybooks();
      const next = [
        ...items.filter((p) => p.name !== name),
        { id: crypto.randomUUID(), name, plan, createdAt: new Date().toISOString() }
      ];
      await savePlaybooks(next);
      sendResponse({ ok: true, items: next });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_PLAYBOOK_DELETE") {
    const name = (message?.payload?.name || "").trim();
    (async () => {
      const items = await getPlaybooks();
      const next = items.filter((p) => p.name !== name);
      await savePlaybooks(next);
      sendResponse({ ok: true, items: next });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_SAVE_AUTOMATION_RESULT") {
    const task = (message?.payload?.task || "manual automation run").trim();
    const logs = Array.isArray(message?.payload?.logs) ? message.payload.logs : [];
    (async () => {
      const summary = `Automation Plan Executed:\n\n${logs.join("\n")}`;
      await appendHistoryItem({
        id: crypto.randomUUID(),
        role: "user",
        content: `Automate: ${task}`,
        createdAt: new Date().toISOString()
      });
      await appendHistoryItem({
        id: crypto.randomUUID(),
        role: "assistant",
        content: summary,
        createdAt: new Date().toISOString()
      });
      sendResponse({ ok: true, summary });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTOFILL_GET") {
    (async () => {
      const data = await chrome.storage.local.get([CREDENTIALS_KEY, OTP_KEY]);
      const list = Array.isArray(data[CREDENTIALS_KEY]) ? data[CREDENTIALS_KEY] : [];
      const items = list.map((c) => ({ username: c?.username || "", hasPassword: !!(c?.passwordEnc || c?.password) }));
      const otpEntry = data[OTP_KEY];
      const otpCode = typeof otpEntry === "string" ? otpEntry : (otpEntry?.code || "");
      const otpExpiresAt = typeof otpEntry === "object" && otpEntry?.expiresAt ? otpEntry.expiresAt : null;
      sendResponse({ ok: true, credentials: items, otp: { code: otpCode, expiresAt: otpExpiresAt } });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTOFILL_SET_CRED") {
    const username = (message?.payload?.username || "").trim();
    const password = message?.payload?.password || "";
    const index = Number(message?.payload?.index) || 0;
    (async () => {
      const data = await chrome.storage.local.get([CREDENTIALS_KEY]);
      const list = Array.isArray(data[CREDENTIALS_KEY]) ? data[CREDENTIALS_KEY].slice() : [];
      let passwordEnc = "";
      if (password) {
        try { passwordEnc = await encryptString(password); } catch (_e) { passwordEnc = ""; }
      }
      const entry = { username, passwordEnc: passwordEnc || undefined, password: passwordEnc ? undefined : password };
      if (index >= 0 && index < list.length) list[index] = entry;
      else list.push(entry);
      await chrome.storage.local.set({ [CREDENTIALS_KEY]: list });
      sendResponse({ ok: true, count: list.length });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTOFILL_DELETE_CRED") {
    const index = Number(message?.payload?.index);
    (async () => {
      const data = await chrome.storage.local.get([CREDENTIALS_KEY]);
      const list = Array.isArray(data[CREDENTIALS_KEY]) ? data[CREDENTIALS_KEY].slice() : [];
      if (Number.isFinite(index) && index >= 0 && index < list.length) list.splice(index, 1);
      await chrome.storage.local.set({ [CREDENTIALS_KEY]: list });
      sendResponse({ ok: true, count: list.length });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_AUTOFILL_SET_OTP") {
    const code = (message?.payload?.code || "").trim();
    const ttlMs = Number(message?.payload?.ttlMs) || 5 * 60 * 1000;
    (async () => {
      if (!code) {
        await chrome.storage.local.remove(OTP_KEY);
        sendResponse({ ok: true, cleared: true });
        return;
      }
      await chrome.storage.local.set({ [OTP_KEY]: { code, expiresAt: Date.now() + ttlMs } });
      sendResponse({ ok: true });
    })().catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_GET_CHAT_HISTORY") {
    chrome.storage.local
      .get([CHAT_HISTORY_KEY])
      .then((data) => {
        const items = normalizeHistoryItems(data[CHAT_HISTORY_KEY] || []);
        sendResponse({ ok: true, items });
      })
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (message?.type === "SETU_CLEAR_CHAT_HISTORY") {
    chrome.storage.local
      .set({ [CHAT_HISTORY_KEY]: [] })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }
  return false;
});
