import { encryptString, decryptString, isEncrypted } from "./setu-crypto.js";
import { CLAUDE_CURATED, OPENAI_CURATED, LOCAL_LLM_CURATED } from "./setu-models.js";

const STORAGE_KEYS = [
  "defaultProvider",
  "claudeApiKeyEnc",
  "anthropicBaseUrl",
  "claudeDefaultModel",
  "openaiApiKeyEnc",
  "openaiBaseUrl",
  "openaiDefaultModel",
  "localLlmBaseUrl",
  "localLlmDefaultModel",
  // Legacy keys for migration.
  "claudeApiKey",
  "defaultModel"
];

const MANAGED_KEYS = [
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

const DEFAULT_ANTHROPIC_BASE = "https://api.anthropic.com";
const DEFAULT_OPENAI_BASE = "https://api.openai.com";
const DEFAULT_LOCAL_LLM_BASE = "http://localhost:11434";

function setStatus(message, isError = false) {
  const statusEl = document.getElementById("status");
  statusEl.textContent = message;
  statusEl.style.color = isError ? "#c62828" : "#2e7d32";
}

function setInlineStatus(id, message, state = "") {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = message || "";
  el.classList.remove("ok", "err");
  if (state === "ok") el.classList.add("ok");
  else if (state === "err") el.classList.add("err");
}

function setAccountStatus(message, isError = false) {
  const el = document.getElementById("accountStatus");
  if (!el) return;
  el.textContent = message || "";
  el.style.color = isError ? "#b4422f" : "#2f7a3d";
}

function renderAccount(user) {
  const badge = document.getElementById("accountBadge");
  const signedIn = document.getElementById("accountSignedIn");
  const signedOut = document.getElementById("accountSignedOut");
  document.body.classList.toggle("options-signed-out", !user);
  if (user) {
    const who = user.email || user.phone || user.name || "Signed in";
    document.getElementById("accountWho").textContent = who;
    const detailParts = [];
    if (user.email && user.phone) detailParts.push(user.phone);
    if (!user.email && user.name) detailParts.push(user.name);
    document.getElementById("accountDetail").textContent = detailParts.join(" · ");
    const roleEl = document.getElementById("accountRole");
    if (roleEl) roleEl.style.display = "none";
    badge.style.display = "inline-flex";
    signedIn.classList.remove("hidden");
    signedOut.classList.add("hidden");
  } else {
    badge.style.display = "none";
    signedIn.classList.add("hidden");
    signedOut.classList.remove("hidden");
  }
}

async function loadAccount() {
  try {
    const result = await chrome.runtime.sendMessage({ type: "SETU_AUTH_GET_SESSION" });
    renderAccount(result?.user || null);
  } catch (_err) {
    renderAccount(null);
  }
}

async function handleAccountGoogle() {
  setAccountStatus("Opening Google sign-in...");
  try {
    const result = await chrome.runtime.sendMessage({
      type: "SETU_AUTH_GOOGLE_SIGN_IN",
      payload: { portal: "patient" }
    });
    if (!result?.ok) {
      setAccountStatus(result?.error || "Google sign-in failed.", true);
      return;
    }
    setAccountStatus("");
    renderAccount(result.user);
  } catch (err) {
    setAccountStatus(err.message || "Google sign-in failed.", true);
  }
}

async function handleAccountSignOut() {
  try {
    await chrome.runtime.sendMessage({ type: "SETU_AUTH_SIGN_OUT" });
  } catch (_err) {}
  renderAccount(null);
  setAccountStatus("Signed out.");
  if (typeof activatePane === "function") activatePane("account");
}

function appendOptionsToGroup(groupEl, models) {
  models.forEach((modelId) => {
    const option = document.createElement("option");
    option.value = modelId;
    option.textContent = modelId;
    groupEl.appendChild(option);
  });
}

function populateModelDropdown(selectId, liveModels, curated, selectedModel) {
  const select = document.getElementById(selectId);
  select.innerHTML = "";

  const live = Array.from(new Set(liveModels || []));
  const curatedOnly = curated.filter((id) => !live.includes(id));

  if (live.length) {
    const liveGroup = document.createElement("optgroup");
    liveGroup.label = "Live (available for your key)";
    appendOptionsToGroup(liveGroup, live);
    select.appendChild(liveGroup);
  }
  if (curatedOnly.length) {
    const curatedGroup = document.createElement("optgroup");
    curatedGroup.label = "Catalog";
    appendOptionsToGroup(curatedGroup, curatedOnly);
    select.appendChild(curatedGroup);
  }
  const known = [...live, ...curatedOnly];
  if (selectedModel && !known.includes(selectedModel)) {
    const savedGroup = document.createElement("optgroup");
    savedGroup.label = "Saved / custom";
    appendOptionsToGroup(savedGroup, [selectedModel]);
    select.appendChild(savedGroup);
  }
  select.value = selectedModel || live[0] || curatedOnly[0] || curated[0];
}

async function fetchAnthropicModels(apiKey, baseUrl) {
  if (!apiKey) return [];
  const endpoint = `${(baseUrl || DEFAULT_ANTHROPIC_BASE).replace(/\/$/, "")}/v1/models`;
  const response = await fetch(endpoint, {
    method: "GET",
    headers: {
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
      "anthropic-dangerous-direct-browser-access": "true"
    }
  });
  if (!response.ok) throw new Error(`Anthropic model fetch failed (${response.status})`);
  const data = await response.json();
  return (data?.data || []).map((item) => item?.id).filter((id) => typeof id === "string" && id);
}

async function fetchOpenAIModels(apiKey, baseUrl) {
  if (!apiKey) return [];
  const endpoint = `${(baseUrl || DEFAULT_OPENAI_BASE).replace(/\/$/, "")}/v1/models`;
  const response = await fetch(endpoint, {
    method: "GET",
    headers: {
      "authorization": `Bearer ${apiKey}`
    }
  });
  if (!response.ok) throw new Error(`OpenAI model fetch failed (${response.status})`);
  const data = await response.json();
  return (data?.data || [])
    .map((item) => item?.id)
    .filter((id) => typeof id === "string" && (id.startsWith("gpt-") || id.startsWith("o1") || id.startsWith("o3") || id.startsWith("o4") || id.startsWith("o5")));
}

async function refreshClaudeModels(selectedHint = "") {
  const apiKey = document.getElementById("claudeApiKey").value.trim();
  const baseUrl = document.getElementById("anthropicBaseUrl").value.trim() || DEFAULT_ANTHROPIC_BASE;
  const currentlySelected = document.getElementById("claudeDefaultModel").value.trim();
  const selected = selectedHint || currentlySelected || CLAUDE_CURATED[0];
  try {
    const models = await fetchAnthropicModels(apiKey, baseUrl);
    populateModelDropdown("claudeDefaultModel", models, CLAUDE_CURATED, selected);
    setStatus(apiKey ? "Claude model list refreshed." : "Using curated Claude catalog — add API key for live list.");
  } catch (err) {
    populateModelDropdown("claudeDefaultModel", [], CLAUDE_CURATED, selected);
    setStatus(`Claude model list: ${err.message}`, true);
  }
}

async function refreshOpenAIModels(selectedHint = "") {
  const apiKey = document.getElementById("openaiApiKey").value.trim();
  const baseUrl = document.getElementById("openaiBaseUrl").value.trim() || DEFAULT_OPENAI_BASE;
  const currentlySelected = document.getElementById("openaiDefaultModel").value.trim();
  const selected = selectedHint || currentlySelected || OPENAI_CURATED[0];
  try {
    const models = await fetchOpenAIModels(apiKey, baseUrl);
    populateModelDropdown("openaiDefaultModel", models, OPENAI_CURATED, selected);
    setStatus(apiKey ? "OpenAI model list refreshed." : "Using curated OpenAI catalog — add API key for live list.");
  } catch (err) {
    populateModelDropdown("openaiDefaultModel", [], OPENAI_CURATED, selected);
    setStatus(`OpenAI model list: ${err.message}`, true);
  }
}

async function fetchLocalLlmModels(baseUrl) {
  const endpoint = `${(baseUrl || DEFAULT_LOCAL_LLM_BASE).replace(/\/$/, "")}/v1/models`;
  const response = await fetch(endpoint, { method: "GET" });
  if (!response.ok) throw new Error(`Local LLM model fetch failed (${response.status})`);
  const data = await response.json();
  return (data?.data || []).map((item) => item?.id || item?.name).filter((id) => typeof id === "string" && id);
}

async function refreshLocalLlmModels(selectedHint = "") {
  const baseUrl = document.getElementById("localLlmBaseUrl").value.trim() || DEFAULT_LOCAL_LLM_BASE;
  const currentlySelected = document.getElementById("localLlmDefaultModel").value.trim();
  const selected = selectedHint || currentlySelected || LOCAL_LLM_CURATED[0];
  try {
    const models = await fetchLocalLlmModels(baseUrl);
    populateModelDropdown("localLlmDefaultModel", models, LOCAL_LLM_CURATED, selected);
    setStatus(models.length ? "Local LLM model list refreshed." : "No running models found — showing catalog. Start your local server first.");
  } catch (err) {
    populateModelDropdown("localLlmDefaultModel", [], LOCAL_LLM_CURATED, selected);
    setStatus(`Local LLM: ${err.message} — showing catalog.`);
  }
}

async function testLocalLlm() {
  const baseUrl = document.getElementById("localLlmBaseUrl").value.trim() || DEFAULT_LOCAL_LLM_BASE;
  const model = document.getElementById("localLlmDefaultModel").value;
  if (!model) {
    setInlineStatus("localLlmTestStatus", "Select a model first.", "err");
    return;
  }
  setInlineStatus("localLlmTestStatus", "Testing…");
  setStatus("Local LLM: testing connection...");
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }]
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    setInlineStatus("localLlmTestStatus", `OK · ${model}`, "ok");
    setStatus(`Local LLM: OK (model ${model}).`);
  } catch (err) {
    setInlineStatus("localLlmTestStatus", `Failed: ${err.message}`, "err");
    setStatus(`Local LLM test failed: ${err.message}`, true);
  }
}

async function migrateLegacyIfAny(local) {
  const migrations = {};
  const removals = [];
  if (local.claudeApiKey && !local.claudeApiKeyEnc) {
    migrations.claudeApiKeyEnc = await encryptString(local.claudeApiKey);
    removals.push("claudeApiKey");
  }
  if (local.defaultModel && !local.claudeDefaultModel) {
    migrations.claudeDefaultModel = local.defaultModel;
    removals.push("defaultModel");
  }
  if (Object.keys(migrations).length) {
    await chrome.storage.local.set(migrations);
  }
  if (removals.length) {
    await chrome.storage.local.remove(removals);
  }
  return { ...local, ...migrations };
}

function updateProviderBadges(provider) {
  document.getElementById("anthropicBadge").style.display = provider === "anthropic" ? "inline-block" : "none";
  document.getElementById("openaiBadge").style.display = provider === "openai" ? "inline-block" : "none";
  document.getElementById("localLlmBadge").style.display = provider === "localllm" ? "inline-block" : "none";
}

async function loadSettings() {
  const localRaw = await chrome.storage.local.get(STORAGE_KEYS);
  const managed = await chrome.storage.managed.get(MANAGED_KEYS).catch(() => ({}));
  const local = await migrateLegacyIfAny(localRaw);

  const defaultProvider = local.defaultProvider || managed.defaultProvider || "anthropic";
  document.getElementById("defaultProvider").value = defaultProvider;
  updateProviderBadges(defaultProvider);

  const claudeKeyStored = local.claudeApiKeyEnc
    ? await decryptString(local.claudeApiKeyEnc)
    : (managed.claudeApiKey || "");
  const anthropicBase = local.anthropicBaseUrl ?? managed.anthropicBaseUrl ?? DEFAULT_ANTHROPIC_BASE;
  const claudeModel = local.claudeDefaultModel ?? managed.claudeDefaultModel ?? managed.defaultModel ?? CLAUDE_CURATED[0];

  document.getElementById("claudeApiKey").value = claudeKeyStored;
  document.getElementById("anthropicBaseUrl").value = anthropicBase;

  const openaiKeyStored = local.openaiApiKeyEnc
    ? await decryptString(local.openaiApiKeyEnc)
    : (managed.openaiApiKey || "");
  const openaiBase = local.openaiBaseUrl ?? managed.openaiBaseUrl ?? DEFAULT_OPENAI_BASE;
  const openaiModel = local.openaiDefaultModel ?? managed.openaiDefaultModel ?? OPENAI_CURATED[0];

  document.getElementById("openaiApiKey").value = openaiKeyStored;
  document.getElementById("openaiBaseUrl").value = openaiBase;

  const localLlmBase = local.localLlmBaseUrl ?? managed.localLlmBaseUrl ?? DEFAULT_LOCAL_LLM_BASE;
  const localLlmModel = local.localLlmDefaultModel ?? managed.localLlmDefaultModel ?? LOCAL_LLM_CURATED[0];

  document.getElementById("localLlmBaseUrl").value = localLlmBase;

  await Promise.all([
    refreshClaudeModels(claudeModel),
    refreshOpenAIModels(openaiModel),
    refreshLocalLlmModels(localLlmModel)
  ]);
}

function validBase(url) {
  return url.startsWith("http://") || url.startsWith("https://");
}

async function saveSettings() {
  const defaultProvider = document.getElementById("defaultProvider").value;
  const claudeApiKey = document.getElementById("claudeApiKey").value.trim();
  const anthropicBaseUrl = document.getElementById("anthropicBaseUrl").value.trim() || DEFAULT_ANTHROPIC_BASE;
  const claudeDefaultModel = document.getElementById("claudeDefaultModel").value;
  const openaiApiKey = document.getElementById("openaiApiKey").value.trim();
  const openaiBaseUrl = document.getElementById("openaiBaseUrl").value.trim() || DEFAULT_OPENAI_BASE;
  const openaiDefaultModel = document.getElementById("openaiDefaultModel").value;

  const localLlmBaseUrl = document.getElementById("localLlmBaseUrl").value.trim() || DEFAULT_LOCAL_LLM_BASE;
  const localLlmDefaultModel = document.getElementById("localLlmDefaultModel").value;

  if (!validBase(anthropicBaseUrl)) {
    setStatus("Anthropic base URL must start with http:// or https://", true);
    return;
  }
  if (!validBase(openaiBaseUrl)) {
    setStatus("OpenAI base URL must start with http:// or https://", true);
    return;
  }
  if (!validBase(localLlmBaseUrl)) {
    setStatus("Local LLM base URL must start with http:// or https://", true);
    return;
  }

  const claudeApiKeyEnc = claudeApiKey ? await encryptString(claudeApiKey) : "";
  const openaiApiKeyEnc = openaiApiKey ? await encryptString(openaiApiKey) : "";

  await chrome.storage.local.set({
    defaultProvider,
    claudeApiKeyEnc,
    anthropicBaseUrl,
    claudeDefaultModel,
    openaiApiKeyEnc,
    openaiBaseUrl,
    openaiDefaultModel,
    localLlmBaseUrl,
    localLlmDefaultModel
  });
  await chrome.storage.local.remove(["claudeApiKey", "defaultModel"]);

  updateProviderBadges(defaultProvider);
  setStatus(`Settings saved. Default provider: ${defaultProvider}.`);
}

async function clearAllKeys() {
  const sure = window.confirm("Remove all saved API keys, URLs, and model selections from this extension's local storage?");
  if (!sure) return;
  await chrome.storage.local.remove([
    "defaultProvider",
    "claudeApiKeyEnc",
    "anthropicBaseUrl",
    "claudeDefaultModel",
    "openaiApiKeyEnc",
    "openaiBaseUrl",
    "openaiDefaultModel",
    "localLlmBaseUrl",
    "localLlmDefaultModel",
    "claudeApiKey",
    "defaultModel",
    "setuCryptoSalt"
  ]);
  setStatus("Cleared all stored keys. Reload this page to start fresh.");
}

async function testClaude() {
  const apiKey = document.getElementById("claudeApiKey").value.trim();
  const baseUrl = document.getElementById("anthropicBaseUrl").value.trim() || DEFAULT_ANTHROPIC_BASE;
  const model = document.getElementById("claudeDefaultModel").value;
  if (!apiKey) {
    setInlineStatus("claudeTestStatus", "Add an API key first.", "err");
    setStatus("Claude: add an API key first.", true);
    return;
  }
  setInlineStatus("claudeTestStatus", "Testing…");
  setStatus("Claude: testing connection...");
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v1/messages`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({
        model,
        max_tokens: 16,
        messages: [{ role: "user", content: "ping" }]
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    setInlineStatus("claudeTestStatus", `OK · ${model}`, "ok");
    setStatus(`Claude: OK (model ${model}).`);
  } catch (err) {
    setInlineStatus("claudeTestStatus", `Failed: ${err.message}`, "err");
    setStatus(`Claude test failed: ${err.message}`, true);
  }
}

async function testOpenAI() {
  const apiKey = document.getElementById("openaiApiKey").value.trim();
  const baseUrl = document.getElementById("openaiBaseUrl").value.trim() || DEFAULT_OPENAI_BASE;
  const model = document.getElementById("openaiDefaultModel").value;
  if (!apiKey) {
    setInlineStatus("openaiTestStatus", "Add an API key first.", "err");
    setStatus("OpenAI: add an API key first.", true);
    return;
  }
  setInlineStatus("openaiTestStatus", "Testing…");
  setStatus("OpenAI: testing connection...");
  try {
    const isReasoning = /^(o[0-9]|gpt-5)/i.test(model);
    const body = {
      model,
      messages: [{ role: "user", content: "ping" }]
    };
    if (isReasoning) body.max_completion_tokens = 16;
    else body.max_tokens = 16;
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/v1/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": `Bearer ${apiKey}`
      },
      body: JSON.stringify(body)
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    setInlineStatus("openaiTestStatus", `OK · ${model}`, "ok");
    setStatus(`OpenAI: OK (model ${model}).`);
  } catch (err) {
    setInlineStatus("openaiTestStatus", `Failed: ${err.message}`, "err");
    setStatus(`OpenAI test failed: ${err.message}`, true);
  }
}

document.getElementById("saveBtn").addEventListener("click", () => saveSettings().catch((err) => setStatus(err.message, true)));
document.getElementById("refreshClaudeModelsBtn").addEventListener("click", () => refreshClaudeModels().catch((err) => setStatus(err.message, true)));
document.getElementById("refreshOpenAIModelsBtn").addEventListener("click", () => refreshOpenAIModels().catch((err) => setStatus(err.message, true)));
document.getElementById("refreshLocalLlmModelsBtn").addEventListener("click", () => refreshLocalLlmModels().catch((err) => setStatus(err.message, true)));
document.getElementById("testClaudeBtn").addEventListener("click", () => testClaude().catch((err) => setStatus(err.message, true)));
document.getElementById("testOpenAIBtn").addEventListener("click", () => testOpenAI().catch((err) => setStatus(err.message, true)));
document.getElementById("testLocalLlmBtn").addEventListener("click", () => testLocalLlm().catch((err) => setStatus(err.message, true)));
document.getElementById("clearKeysBtn").addEventListener("click", () => clearAllKeys().catch((err) => setStatus(err.message, true)));
document.getElementById("defaultProvider").addEventListener("change", (e) => updateProviderBadges(e.target.value));

document.getElementById("accountGoogleBtn").addEventListener("click", () =>
  handleAccountGoogle().catch((err) => setAccountStatus(err.message, true))
);
document.getElementById("accountSignOutBtn").addEventListener("click", () =>
  handleAccountSignOut().catch(() => {})
);

/* ---------- Integrations ---------- */

function collectToolConfig(cardEl) {
  const fields = cardEl.querySelectorAll("[data-field]");
  const config = {};
  fields.forEach((el) => {
    config[el.dataset.field] = el.value;
  });
  return config;
}

function setToolStatus(cardEl, message, state = "") {
  const el = cardEl.querySelector('[data-role="status"]');
  if (!el) return;
  el.textContent = message || "";
  el.classList.remove("ok", "err");
  if (state === "ok") el.classList.add("ok");
  else if (state === "err") el.classList.add("err");
}

function setToolBadge(cardEl, connected) {
  const badge = cardEl.querySelector('[data-role="badge"]');
  if (!badge) return;
  badge.textContent = connected ? "Connected" : "Not connected";
  badge.classList.toggle("connected", Boolean(connected));
}

async function renderIntegrations() {
  const result = await chrome.runtime.sendMessage({ type: "SETU_INTEGRATIONS_LIST" });
  if (!result?.ok) return;
  (result.items || []).forEach((item) => {
    const cardEl = document.querySelector(`.integration-card[data-tool="${item.tool}"]`);
    if (cardEl) setToolBadge(cardEl, item.connected);
  });
}

async function handleToolAction(cardEl, action) {
  const tool = cardEl.dataset.tool;
  if (action === "connect") {
    const config = collectToolConfig(cardEl);
    setToolStatus(cardEl, "Saving…");
    const result = await chrome.runtime.sendMessage({
      type: "SETU_INTEGRATIONS_CONNECT",
      payload: { tool, config }
    });
    if (!result?.ok) {
      setToolStatus(cardEl, result?.error || "Could not save.", "err");
      return;
    }
    setToolStatus(cardEl, "Saved.", "ok");
    setToolBadge(cardEl, true);
  } else if (action === "test") {
    setToolStatus(cardEl, "Testing…");
    const result = await chrome.runtime.sendMessage({
      type: "SETU_INTEGRATIONS_TEST",
      payload: { tool }
    });
    if (!result?.ok) {
      setToolStatus(cardEl, result?.error || "Test failed.", "err");
      return;
    }
    setToolStatus(cardEl, "Connection OK.", "ok");
  } else if (action === "disconnect") {
    if (!window.confirm(`Disconnect ${tool}? Saved credentials will be removed from this extension.`)) return;
    const result = await chrome.runtime.sendMessage({
      type: "SETU_INTEGRATIONS_DISCONNECT",
      payload: { tool }
    });
    if (!result?.ok) {
      setToolStatus(cardEl, result?.error || "Could not disconnect.", "err");
      return;
    }
    cardEl.querySelectorAll("[data-field]").forEach((el) => (el.value = ""));
    setToolStatus(cardEl, "Disconnected.", "ok");
    setToolBadge(cardEl, false);
  }
}

document.querySelectorAll(".integration-card").forEach((cardEl) => {
  cardEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    handleToolAction(cardEl, btn.dataset.action).catch((err) =>
      setToolStatus(cardEl, err.message, "err")
    );
  });
});

/* ---------- Integrations sub-tabs (Current stack / MCP) ---------- */

function activateIntegrationTab(name) {
  const target = name === "mcp" ? "mcp" : "stack";
  document.querySelectorAll(".integration-tab").forEach((btn) => {
    const active = btn.dataset.itab === target;
    btn.classList.toggle("active", active);
    btn.setAttribute("aria-selected", active ? "true" : "false");
  });
  document.querySelectorAll("[data-itab-pane]").forEach((pane) => {
    pane.hidden = pane.dataset.itabPane !== target;
  });
}
document.querySelectorAll(".integration-tab").forEach((btn) => {
  btn.addEventListener("click", () => activateIntegrationTab(btn.dataset.itab));
});

/* ---------- MCP servers ---------- */

const MCP_STORAGE_KEY = "mcpServers";

function newMcpServer() {
  return {
    id: `mcp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
    name: "New MCP server",
    transport: "http",
    url: "",
    authHeader: "",
    command: "",
    description: "",
    enabled: true
  };
}

async function loadMcpServers() {
  const res = await chrome.storage.local.get([MCP_STORAGE_KEY]);
  const list = Array.isArray(res[MCP_STORAGE_KEY]) ? res[MCP_STORAGE_KEY] : [];
  return list;
}

async function saveMcpServers(list) {
  await chrome.storage.local.set({ [MCP_STORAGE_KEY]: list });
  updateMcpSummary(list);
}

function updateMcpSummary(list) {
  const summaryEl = document.getElementById("mcpSummary");
  const countEl = document.getElementById("mcpCount");
  const enabled = list.filter((s) => s.enabled).length;
  if (summaryEl) {
    if (!list.length) summaryEl.textContent = "No servers configured";
    else summaryEl.textContent = `${list.length} server${list.length === 1 ? "" : "s"} · ${enabled} enabled`;
  }
  if (countEl) countEl.textContent = String(list.length);
}

function setMcpStatus(rowEl, message, state) {
  const el = rowEl.querySelector('[data-role="status"]');
  if (!el) return;
  el.textContent = message || "";
  el.classList.remove("ok", "err");
  if (state === "ok") el.classList.add("ok");
  else if (state === "err") el.classList.add("err");
}

function applyMcpRow(rowEl, server) {
  rowEl.dataset.id = server.id;
  rowEl.dataset.transport = server.transport || "http";
  rowEl.classList.toggle("is-enabled", !!server.enabled);
  rowEl.querySelector('[data-field="name"]').value = server.name || "";
  rowEl.querySelector('[data-field="transport"]').value = server.transport || "http";
  rowEl.querySelector('[data-field="url"]').value = server.url || "";
  rowEl.querySelector('[data-field="authHeader"]').value = server.authHeader || "";
  rowEl.querySelector('[data-field="command"]').value = server.command || "";
  rowEl.querySelector('[data-field="description"]').value = server.description || "";
  rowEl.querySelector('[data-field="enabled"]').checked = !!server.enabled;
}

function collectMcpRow(rowEl) {
  return {
    id: rowEl.dataset.id,
    name: rowEl.querySelector('[data-field="name"]').value.trim() || "Untitled server",
    transport: rowEl.querySelector('[data-field="transport"]').value,
    url: rowEl.querySelector('[data-field="url"]').value.trim(),
    authHeader: rowEl.querySelector('[data-field="authHeader"]').value.trim(),
    command: rowEl.querySelector('[data-field="command"]').value.trim(),
    description: rowEl.querySelector('[data-field="description"]').value.trim(),
    enabled: rowEl.querySelector('[data-field="enabled"]').checked
  };
}

function mcpRowFromTemplate(server) {
  const tpl = document.getElementById("mcpRowTemplate");
  const frag = tpl.content.cloneNode(true);
  const rowEl = frag.querySelector('[data-role="row"]');
  applyMcpRow(rowEl, server);
  return rowEl;
}

async function handleMcpRowAction(rowEl, action) {
  const list = await loadMcpServers();
  const idx = list.findIndex((s) => s.id === rowEl.dataset.id);
  if (idx < 0) return;
  if (action === "save") {
    list[idx] = collectMcpRow(rowEl);
    await saveMcpServers(list);
    applyMcpRow(rowEl, list[idx]);
    chrome.runtime.sendMessage({ type: "SETU_MCP_INVALIDATE", payload: { id: list[idx].id } }).catch(() => {});
    setMcpStatus(rowEl, "Saved.", "ok");
  } else if (action === "test") {
    const cfg = collectMcpRow(rowEl);
    if (cfg.transport === "stdio") {
      setMcpStatus(rowEl, "stdio servers launch via the Setu runner; saved locally.", "ok");
      return;
    }
    if (!/^https?:\/\//i.test(cfg.url)) {
      setMcpStatus(rowEl, "Enter an http(s) URL first.", "err");
      return;
    }
    setMcpStatus(rowEl, "Pinging…");
    try {
      const res = await chrome.runtime.sendMessage({ type: "SETU_MCP_TEST", payload: cfg });
      if (res?.ok) setMcpStatus(rowEl, res.message || "Reachable.", "ok");
      else setMcpStatus(rowEl, res?.error || "Could not reach server.", "err");
    } catch (err) {
      setMcpStatus(rowEl, err.message || "Could not reach server.", "err");
    }
  } else if (action === "remove") {
    if (!window.confirm(`Remove MCP server "${list[idx].name}"?`)) return;
    list.splice(idx, 1);
    await saveMcpServers(list);
    rowEl.remove();
  }
}

function wireMcpRow(rowEl) {
  const transportSel = rowEl.querySelector('[data-field="transport"]');
  transportSel.addEventListener("change", () => {
    rowEl.dataset.transport = transportSel.value;
  });
  const enabledInput = rowEl.querySelector('[data-field="enabled"]');
  enabledInput.addEventListener("change", async () => {
    rowEl.classList.toggle("is-enabled", enabledInput.checked);
    const list = await loadMcpServers();
    const idx = list.findIndex((s) => s.id === rowEl.dataset.id);
    if (idx >= 0) {
      list[idx].enabled = enabledInput.checked;
      await saveMcpServers(list);
    }
  });
  rowEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    handleMcpRowAction(rowEl, btn.dataset.action).catch((err) =>
      setMcpStatus(rowEl, err.message, "err")
    );
  });
}

async function renderMcpServers() {
  const list = await loadMcpServers();
  const host = document.getElementById("mcpList");
  if (!host) return;
  host.innerHTML = "";
  list.forEach((server) => {
    const row = mcpRowFromTemplate(server);
    wireMcpRow(row);
    host.appendChild(row);
  });
  updateMcpSummary(list);
}

(function initMcp() {
  const addBtn = document.getElementById("mcpAddBtn");
  if (!addBtn) return;
  addBtn.addEventListener("click", async () => {
    const list = await loadMcpServers();
    const server = newMcpServer();
    list.push(server);
    await saveMcpServers(list);
    const row = mcpRowFromTemplate(server);
    wireMcpRow(row);
    document.getElementById("mcpList").appendChild(row);
    row.querySelector('[data-field="name"]').focus();
    row.querySelector('[data-field="name"]').select();
  });
  renderMcpServers().catch(() => {});
})();

/* ---------- Pane switching ---------- */

function activatePane(name) {
  const safe = name || "account";
  document.body.dataset.pane = safe;
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    const active = btn.dataset.target === safe;
    btn.classList.toggle("active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });
  document.querySelectorAll("[data-pane]").forEach((section) => {
    section.classList.toggle("active", section.dataset.pane === safe);
  });
}
document.getElementById("sidebarNav").addEventListener("click", (e) => {
  const btn = e.target.closest(".nav-btn");
  if (!btn) return;
  activatePane(btn.dataset.target);
});
activatePane("account");

/* ---------- Help modal: per-tool usage instructions ---------- */

const HELP_CONTENT = {
  slack: {
    title: "Slack — incoming webhook",
    html: `
      <h4>What it does</h4>
      <p>Posts a formatted message to a Slack channel after each automation run. Webhooks don't accept files, so screenshots are mentioned by count, not attached.</p>
      <h4>Get the webhook URL</h4>
      <ol>
        <li>Open <a href="https://api.slack.com/apps" target="_blank" rel="noopener">api.slack.com/apps</a> and click <strong>Create New App → From scratch</strong>.</li>
        <li>Pick the workspace, then <strong>Incoming Webhooks → Activate</strong>.</li>
        <li>Click <strong>Add New Webhook to Workspace</strong>, choose the destination channel, and copy the URL (starts with <code>https://hooks.slack.com/services/…</code>).</li>
      </ol>
      <h4>Set it up here</h4>
      <ol>
        <li>Paste the URL into <strong>Webhook URL</strong>.</li>
        <li>Click <strong>Save</strong>, then <strong>Test</strong> — a confirmation message should appear in the channel.</li>
      </ol>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Open the side panel and run an automation (Mode: <strong>Automation</strong>, Autopilot on or off).</li>
        <li>When the run finishes, the <strong>Share run</strong> row appears at the top of the panel.</li>
        <li>Pick <strong>Slack</strong> from the dropdown and click <strong>Send</strong>. The summary lands in the channel.</li>
      </ol>
      <div class="help-tip">Use a private channel if your runs include sensitive page content.</div>`
  },
  trello: {
    title: "Trello — card per run",
    html: `
      <h4>What it does</h4>
      <p>Creates a card in a target list. Screenshots are uploaded as card attachments.</p>
      <h4>Get credentials</h4>
      <ol>
        <li>Visit <a href="https://trello.com/app-key" target="_blank" rel="noopener">trello.com/app-key</a> to get your <strong>API key</strong>.</li>
        <li>On the same page, click "Token" to generate a <strong>token</strong> (read+write).</li>
        <li>Open the destination list in your browser. The <strong>List ID</strong> is in the URL after you append <code>.json</code> to the board URL, or grab it via the Trello API. Easiest: open the list, click <em>Show Menu → Print and Export → Export JSON</em>; the list's <code>id</code> is in there.</li>
      </ol>
      <h4>Set it up here</h4>
      <ol>
        <li>Paste API key, token, and list ID. Save → Test.</li>
        <li>Test creates nothing — it just asks the API for the list to confirm credentials.</li>
      </ol>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation in the side panel.</li>
        <li>When it finishes, the <strong>Share run</strong> row appears. Pick <strong>Trello</strong> and click <strong>Send</strong>.</li>
        <li>A new card lands in your list with the run summary as the description and screenshots attached.</li>
      </ol>`
  },
  asana: {
    title: "Asana — task per run",
    html: `
      <h4>What it does</h4>
      <p>Creates a task in a target project. Screenshots are uploaded as task attachments.</p>
      <h4>Get credentials</h4>
      <ol>
        <li>Open <a href="https://app.asana.com/0/my-apps" target="_blank" rel="noopener">app.asana.com/0/my-apps</a> and create a <strong>Personal access token</strong>.</li>
        <li>For the <strong>Project ID</strong>: open the project in Asana. The number after <code>/0/</code> in the URL is the project gid (e.g. <code>https://app.asana.com/0/<strong>1209876543210987</strong>/list</code>).</li>
      </ol>
      <h4>Set it up here</h4>
      <p>Paste the PAT and project ID. Save → Test (verifies the project is reachable).</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation in the side panel.</li>
        <li>When it finishes, pick <strong>Asana</strong> in the <strong>Share run</strong> row and click <strong>Send</strong>.</li>
        <li>A new task is created in the project with screenshots attached.</li>
      </ol>`
  },
  github: {
    title: "GitHub — issue per run",
    html: `
      <h4>What it does</h4>
      <p>Opens an issue in a repository, labeled <code>setu-automation</code>. The body is plain text; screenshots are referenced by count (GitHub bodies don't render data-URL images).</p>
      <h4>Get a fine-grained PAT</h4>
      <ol>
        <li>Go to <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">github.com/settings/personal-access-tokens/new</a>.</li>
        <li>Give it a name, set an expiration, and select <strong>only the target repository</strong> as the resource.</li>
        <li>Under <strong>Repository permissions → Issues</strong>, set <em>Read and write</em>. Leave everything else at defaults.</li>
        <li>Generate and copy the token (starts with <code>github_pat_…</code>).</li>
      </ol>
      <h4>Set it up here</h4>
      <p>Paste the PAT, the owner (user or org name), and the repo name. Save → Test.</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>GitHub</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — a new issue is opened in <code>owner/repo</code>, labeled <code>setu-automation</code>.</li>
      </ol>
      <div class="help-warning">Fine-grained PATs are scoped to one repo — much safer than classic tokens. Set a short expiration and rotate as needed.</div>`
  },
  jira: {
    title: "Jira Cloud — issue per run",
    html: `
      <h4>What it does</h4>
      <p>Creates a Task in the given project. Screenshots are uploaded as issue attachments.</p>
      <h4>Get an API token</h4>
      <ol>
        <li>Open <a href="https://id.atlassian.com/manage-profile/security/api-tokens" target="_blank" rel="noopener">id.atlassian.com/manage-profile/security/api-tokens</a>.</li>
        <li>Click <strong>Create API token</strong>, give it a label, copy the value.</li>
      </ol>
      <h4>Find the rest</h4>
      <ul>
        <li><strong>Email</strong> — your Atlassian account email.</li>
        <li><strong>Site URL</strong> — your Jira host without scheme: <code>yourteam.atlassian.net</code> (Setu also accepts the full <code>https://…</code> URL).</li>
        <li><strong>Project key</strong> — the short uppercase code shown next to the project name (e.g. <code>QA</code>, <code>ENG</code>).</li>
      </ul>
      <h4>Set it up here</h4>
      <p>Paste all four fields. Save → Test (verifies the project key resolves).</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>Jira Cloud</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — a Task issue is created in your project with screenshots attached.</li>
      </ol>`
  },
  notion: {
    title: "Notion — page per run",
    html: `
      <h4>What it does</h4>
      <p>Creates a page in a target database with the run summary as the body.</p>
      <h4>Create the integration</h4>
      <ol>
        <li>Open <a href="https://www.notion.so/my-integrations" target="_blank" rel="noopener">notion.so/my-integrations</a> → <strong>+ New integration</strong>. Pick "Internal" and your workspace.</li>
        <li>Copy the <strong>Internal Integration Token</strong> (starts with <code>secret_…</code> or <code>ntn_…</code>).</li>
        <li>Open the destination database in Notion. Click the <strong>···</strong> menu → <strong>Connections</strong> → add your integration. The DB stays invisible to the integration until this step.</li>
      </ol>
      <h4>Find the database ID</h4>
      <p>Copy the database URL. The 32-character hex part (with or without dashes) is the database ID:</p>
      <p><code>https://www.notion.so/<strong>2f1a8e7d4b6c4f0e9a3b1c2d3e4f5060</strong>?v=…</code></p>
      <h4>Set it up here</h4>
      <p>Paste the token and database ID. Save → Test.</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>Notion</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — a new page lands in your database with the run summary as the body.</li>
      </ol>`
  },
  linear: {
    title: "Linear — issue per run",
    html: `
      <h4>What it does</h4>
      <p>Files an issue on the chosen team. Description includes the full run summary (truncated at 10 KB).</p>
      <h4>Get an API key</h4>
      <ol>
        <li>Open <a href="https://linear.app/settings/api" target="_blank" rel="noopener">linear.app/settings/api</a>.</li>
        <li>Click <strong>Create key</strong>, name it, and copy the value (starts with <code>lin_api_…</code>).</li>
      </ol>
      <h4>Find the team key</h4>
      <p>Linear team keys are the short uppercase prefix on issue IDs (e.g. <code>ENG-123</code> → team key is <code>ENG</code>).</p>
      <h4>Set it up here</h4>
      <p>Paste API key + team key. Save → Test.</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>Linear</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — a new issue is filed on your team with the run summary as the description.</li>
      </ol>`
  },
  clickup: {
    title: "ClickUp — task per run",
    html: `
      <h4>What it does</h4>
      <p>Creates a task in the target list with the run summary as a markdown description.</p>
      <h4>Get the API token</h4>
      <ol>
        <li>Open <a href="https://app.clickup.com/settings/apps" target="_blank" rel="noopener">app.clickup.com/settings/apps</a>.</li>
        <li>Under <strong>API Token</strong>, click <strong>Generate</strong> and copy the value (starts with <code>pk_…</code>).</li>
      </ol>
      <h4>Find the list ID</h4>
      <p>Open the list in ClickUp. The numeric ID is at the end of the URL:</p>
      <p><code>https://app.clickup.com/0/v/li/<strong>901234567</strong></code></p>
      <h4>Set it up here</h4>
      <p>Paste token + list ID. Save → Test.</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>ClickUp</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — a new task lands in your list with the markdown summary.</li>
      </ol>`
  },
  teams: {
    title: "Microsoft Teams — channel webhook",
    html: `
      <h4>What it does</h4>
      <p>Posts a MessageCard to a channel via Incoming Webhook. Webhooks don't accept files — screenshots are referenced by count.</p>
      <h4>Create the webhook</h4>
      <ol>
        <li>In Teams, hover the destination channel → <strong>···</strong> → <strong>Workflows</strong> (or "Connectors" on legacy tenants).</li>
        <li>Pick <strong>"Post to a channel when a webhook request is received"</strong>.</li>
        <li>Sign in, name the workflow, and copy the generated URL (host ends in <code>webhook.office.com</code>).</li>
      </ol>
      <div class="help-tip">Microsoft is sunsetting the older O365 Connectors. The Workflows-based webhook above is the current way; both URL formats are supported.</div>
      <h4>Set it up here</h4>
      <p>Paste the URL. Save → Test (sends a hello message to the channel).</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>Microsoft Teams</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — a MessageCard posts to the channel with the summary.</li>
      </ol>`
  },
  discord: {
    title: "Discord — channel webhook",
    html: `
      <h4>What it does</h4>
      <p>Posts an embed to the channel and uploads up to 8 screenshots as file attachments.</p>
      <h4>Create the webhook</h4>
      <ol>
        <li>In Discord, open the destination channel → <strong>Edit Channel</strong> (gear icon).</li>
        <li><strong>Integrations → Webhooks → New Webhook</strong>.</li>
        <li>Optional: rename, set an avatar. Click <strong>Copy Webhook URL</strong> (starts with <code>https://discord.com/api/webhooks/…</code>).</li>
      </ol>
      <h4>Set it up here</h4>
      <p>Paste the URL. Save → Test (posts a confirmation message).</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick <strong>Discord</strong> in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — an embed posts to the channel and up to 8 screenshots attach as files.</li>
      </ol>`
  },
  webhook: {
    title: "Custom webhook — JSON POST",
    html: `
      <h4>What it does</h4>
      <p>POSTs a JSON payload to any HTTPS endpoint. Use it for Zapier, n8n, internal log services, or any custom receiver.</p>
      <h4>Payload shape</h4>
      <p>The body is JSON of the form:</p>
      <pre style="background:#f5f4ee;padding:10px;border-radius:6px;font-size:11.5px;overflow-x:auto;"><code>{
  "type": "setu.automation_run",
  "task": "...",
  "reason": "...",
  "timestamp": 1714000000000,
  "summary_markdown": "...",
  "logs": ["...", "..."],
  "memory": { "...": "..." },
  "screenshot_count": 3
}</code></pre>
      <h4>Set it up here</h4>
      <ol>
        <li><strong>Label</strong> — any name; appears in the share dropdown.</li>
        <li><strong>URL</strong> — must be <code>https://</code>.</li>
        <li><strong>Auth header</strong> (optional) — sent verbatim as the <code>Authorization</code> header (e.g. <code>Bearer abc123</code>).</li>
      </ol>
      <p>Save → Test sends a one-line ping payload (<code>type: "setu.ping"</code>) so you can verify your endpoint without polluting the real run log.</p>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Run an automation. When it finishes, pick your webhook label in the <strong>Share run</strong> row.</li>
        <li>Click <strong>Send</strong> — Setu POSTs the full <code>setu.automation_run</code> payload to your endpoint.</li>
      </ol>`
  },
  mcp: {
    title: "Model Context Protocol (MCP) servers",
    html: `
      <h4>What is MCP?</h4>
      <p>MCP is an open standard that lets external servers expose <strong>tools</strong> to a language model. When you add an MCP server here, its tools appear to Claude and GPT during chat — the model can decide to call them, and Setu routes the call, returns the result, and lets the model continue.</p>
      <h4>Two transports</h4>
      <ul>
        <li><strong>HTTP / SSE</strong> — a remote server reachable over HTTPS. Setu calls it directly. <em>This works end-to-end inside the extension today.</em></li>
        <li><strong>stdio (local command)</strong> — a server you launch on your machine. Chrome extensions cannot spawn local processes, so Setu saves the configuration but the Setu desktop runner is needed to actually launch it.</li>
      </ul>
      <h4>Add an HTTP server</h4>
      <ol>
        <li>Click <strong>Add server</strong>.</li>
        <li>Give it a friendly <strong>name</strong> (e.g. "Internal docs API").</li>
        <li>Set transport to <strong>HTTP / SSE</strong>.</li>
        <li>Paste the <strong>Server URL</strong>. Examples: <code>https://mcp.example.com/v1</code>, <code>https://your-host.fly.dev/mcp</code>.</li>
        <li>If the server needs authentication, paste an <strong>Auth header</strong> (e.g. <code>Bearer your_token</code>) — sent verbatim as the <code>Authorization</code> header.</li>
        <li>Toggle <strong>Enabled</strong> on, click <strong>Save</strong>, then <strong>Test</strong> — Setu sends MCP <code>initialize</code> + <code>tools/list</code> and reports how many tools the server exposes.</li>
      </ol>
      <h4>How tools surface to the model</h4>
      <p>Each tool is registered with the model under a namespaced name: <code>mcp_&lt;shortServerId&gt;_&lt;toolName&gt;</code>. During a chat turn, the model can request up to 6 rounds of tool calls before producing the final response.</p>
      <div class="help-tip">Looking for ready-made MCP servers? See <a href="https://modelcontextprotocol.io/servers" target="_blank" rel="noopener">modelcontextprotocol.io/servers</a> for the official directory and reference implementations.</div>
      <h4>Use it from the side panel</h4>
      <ol>
        <li>Open the side panel and pick a model that supports tool use (any Claude or GPT-4-class model in the dropdown).</li>
        <li>Set Mode to <strong>Chat</strong>.</li>
        <li>Type a prompt that needs the server's capability — for example, with a filesystem MCP server: <em>"Read README.md from the project root and summarize it."</em></li>
        <li>The model will request the tool, Setu calls the MCP server, returns the result, and the model continues the answer in the same chat turn. You'll see the final answer inline; no extra clicks needed.</li>
      </ol>
      <h4>Where it runs</h4>
      <p>Currently MCP tools are wired into <strong>chat mode</strong>. Autopilot still uses the structured-plan path; MCP-in-autopilot is on the roadmap.</p>
      <div class="help-warning">Only add servers you trust. The model can pass any context — including data from other tabs — into a tool call.</div>`
  }
};

const helpBackdrop = document.getElementById("helpModalBackdrop");
const helpTitle = document.getElementById("helpModalTitle");
const helpBody = document.getElementById("helpModalBody");
const helpClose = document.getElementById("helpModalClose");

function openHelpModal(key) {
  const entry = HELP_CONTENT[key];
  if (!entry) return;
  helpTitle.textContent = entry.title;
  helpBody.innerHTML = entry.html;
  helpBackdrop.classList.add("open");
  helpClose.focus();
}
function closeHelpModal() {
  helpBackdrop.classList.remove("open");
}

document.addEventListener("click", (e) => {
  const btn = e.target.closest(".help-btn");
  if (!btn) return;
  e.preventDefault();
  const helpKey = btn.dataset.help;
  if (helpKey === "tool") {
    const card = btn.closest(".integration-card");
    const tool = card?.dataset.tool;
    if (tool) openHelpModal(tool);
  } else if (helpKey) {
    openHelpModal(helpKey);
  }
});
helpClose.addEventListener("click", closeHelpModal);
helpBackdrop.addEventListener("click", (e) => {
  if (e.target === helpBackdrop) closeHelpModal();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && helpBackdrop.classList.contains("open")) closeHelpModal();
});

(async () => {
  await loadAccount();
  await renderIntegrations();
})();
loadSettings().catch((err) => setStatus(`Failed to load settings: ${err.message}`, true));
