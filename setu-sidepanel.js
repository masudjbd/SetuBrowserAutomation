import { CLAUDE_CURATED, OPENAI_CURATED, prettifyModelName } from "./setu-models.js";
import { parseStepsText, validateStepsText } from "./setu-steps.js";

const SUPPORT_URL = "https://www.setucare.com/support/submit-ticket?from=extension";

function inferStatusAction(message, code) {
  const c = String(code || "").toLowerCase();
  const m = String(message || "").toLowerCase();
  if (c === "auth_required" || c === "auth_expired" || m.includes("sign in") || m.includes("session has expired") || m.includes("signed out")) {
    return { label: "Open settings", url: "options.html" };
  }
  if (c === "forbidden" || c === "not_found" || m.includes("contact support") || m.includes("support@setucare")) {
    return { label: "Contact support", url: SUPPORT_URL };
  }
  return null;
}

function setStatus(message, isError = false, opts = null) {
  const statusEl = document.getElementById("status");
  if (!statusEl) return;
  statusEl.innerHTML = "";
  statusEl.style.color = isError ? "#c62828" : "#2e7d32";
  if (!message) return;
  const text = document.createElement("span");
  text.textContent = message;
  statusEl.appendChild(text);
  const action = (opts && opts.action) || (isError ? inferStatusAction(message, opts && opts.code) : null);
  if (action && action.label && action.url) {
    statusEl.appendChild(document.createTextNode(" "));
    const link = document.createElement("a");
    link.href = action.url;
    link.target = "_blank";
    link.rel = "noreferrer";
    link.textContent = action.label;
    link.style.color = "var(--c-primary, #0B87C0)";
    link.style.fontWeight = "500";
    link.style.textDecoration = "underline";
    statusEl.appendChild(link);
  }
}

let chatItems = [];
let lastGeneratedPlan = null;

const ADVANCED_STICKY_KEY = "setuAdvancedSticky";
const ADVANCED_OPEN_KEY = "setuAdvancedOpen";

const progressState = {
  stepNodes: new Map(),
  currentIteration: 0,
  lastTask: "",
  lastMaxIterations: 100,
  lastRetryCount: 1,
  autoScroll: true,
  memory: new Map()
};

function renderMemoryPane() {
  const pane = document.getElementById("memoryPane");
  if (!pane) return;
  const countEl = document.getElementById("memoryCount");
  if (countEl) {
    countEl.textContent = progressState.memory.size ? ` (${progressState.memory.size})` : "";
  }
  if (progressState.memory.size === 0) {
    pane.innerHTML = '<div style="color:#6b7280">No memory captured yet.</div>';
    return;
  }
  const rows = [];
  for (const [key, entry] of progressState.memory) {
    const preview = entry.preview || "";
    const size = entry.size ? ` (${entry.size} chars)` : "";
    rows.push(
      `<div class="memory-entry"><div class="k">${key}${size}</div><div class="v">${preview.replace(/</g, "&lt;")}</div></div>`
    );
  }
  pane.innerHTML = rows.join("");
}

const PANEL_STATE_KEY = "setu.panelStates";
const PANEL_REMEMBER_KEY = "setu.rememberLayout";
const PANEL_DEFAULTS = { memory: "collapsed", steps: "expanded", history: "expanded" };

function rememberLayout() {
  try { return localStorage.getItem(PANEL_REMEMBER_KEY) !== "0"; } catch (_e) { return true; }
}

function loadPanelStates() {
  if (!rememberLayout()) return { ...PANEL_DEFAULTS };
  try {
    const raw = localStorage.getItem(PANEL_STATE_KEY);
    if (!raw) return { ...PANEL_DEFAULTS };
    const parsed = JSON.parse(raw);
    return { ...PANEL_DEFAULTS, ...(parsed && typeof parsed === "object" ? parsed : {}) };
  } catch (_e) {
    return { ...PANEL_DEFAULTS };
  }
}

function savePanelStates(states) {
  if (!rememberLayout()) return;
  try { localStorage.setItem(PANEL_STATE_KEY, JSON.stringify(states)); } catch (_e) {}
}

function applyPanelState(panelName, state) {
  const panel = document.querySelector(`.sub-panel[data-panel="${panelName}"]`);
  if (!panel) return;
  if (state === "collapsed") panel.classList.add("collapsed");
  else panel.classList.remove("collapsed");
}

function initPanels() {
  const states = loadPanelStates();
  Object.entries(states).forEach(([name, st]) => applyPanelState(name, st));
  document.getElementById("rememberLayout").checked = rememberLayout();
  document.querySelectorAll(".sub-panel-toggle").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.target;
      const panel = document.querySelector(`.sub-panel[data-panel="${target}"]`);
      if (!panel) return;
      panel.classList.toggle("collapsed");
      const current = loadPanelStates();
      current[target] = panel.classList.contains("collapsed") ? "collapsed" : "expanded";
      savePanelStates(current);
    });
  });
  document.querySelectorAll("[data-scroll-bottom]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const id = btn.dataset.scrollBottom;
      const el = document.getElementById(id);
      if (!el) return;
      const scroller = el.closest(".sub-panel-body") || el;
      scroller.scrollTop = scroller.scrollHeight;
      if (id === "progressBody") progressState.autoScroll = true;
    });
  });
  document.getElementById("rememberLayout").addEventListener("change", (e) => {
    try { localStorage.setItem(PANEL_REMEMBER_KEY, e.target.checked ? "1" : "0"); } catch (_err) {}
    if (e.target.checked) {
      const current = {};
      Object.keys(PANEL_DEFAULTS).forEach((name) => {
        const panel = document.querySelector(`.sub-panel[data-panel="${name}"]`);
        current[name] = panel && panel.classList.contains("collapsed") ? "collapsed" : "expanded";
      });
      savePanelStates(current);
    }
  });
}

function showMemoryPane() {
  const panel = document.querySelector('.sub-panel[data-panel="memory"]');
  if (panel) panel.classList.remove("collapsed");
  if (rememberLayout()) {
    const states = loadPanelStates();
    states.memory = "expanded";
    savePanelStates(states);
  }
}

function setAdvancedOpen(open, persist = false) {
  const panel = document.getElementById("advanced");
  const toggle = document.getElementById("advancedToggle");
  if (open) {
    panel.classList.add("open");
    toggle.classList.add("open");
  } else {
    panel.classList.remove("open");
    toggle.classList.remove("open");
  }
  if (persist) {
    try { localStorage.setItem(ADVANCED_OPEN_KEY, open ? "1" : "0"); } catch (_e) {}
  }
}

function initAdvanced() {
  const sticky = localStorage.getItem(ADVANCED_STICKY_KEY) === "1";
  document.getElementById("advancedSticky").checked = sticky;
  const wasOpen = sticky && localStorage.getItem(ADVANCED_OPEN_KEY) === "1";
  setAdvancedOpen(wasOpen);
}

function onAdvancedToggleClick() {
  const panel = document.getElementById("advanced");
  const nextOpen = !panel.classList.contains("open");
  const sticky = document.getElementById("advancedSticky").checked;
  setAdvancedOpen(nextOpen, sticky);
}

function onAdvancedStickyChange(e) {
  const sticky = e.target.checked;
  try { localStorage.setItem(ADVANCED_STICKY_KEY, sticky ? "1" : "0"); } catch (_e) {}
  if (sticky && document.getElementById("advanced").classList.contains("open")) {
    try { localStorage.setItem(ADVANCED_OPEN_KEY, "1"); } catch (_e) {}
  }
}

function progressBody() {
  return document.getElementById("progressBody");
}

function showProgress() {
  document.getElementById("progress").classList.add("active");
  document.body.classList.add("progress-active");
}

function scrollProgressToBottom() {
  if (!progressState.autoScroll) return;
  const body = progressBody();
  const scroller = body.closest(".sub-panel-body") || body;
  scroller.scrollTop = scroller.scrollHeight;
}

function resetProgress(task) {
  progressState.stepNodes = new Map();
  progressState.currentIteration = 0;
  progressState.memory = new Map();
  progressBody().innerHTML = "";
  renderMemoryPane();
  const head = task ? `Autopilot — ${task.slice(0, 80)}${task.length > 80 ? "…" : ""}` : "Autopilot";
  document.getElementById("progressHead").textContent = head;
  showProgress();
}

function stepKey(iteration, index) {
  return `${iteration}:${index}`;
}

function addIterationHeader(iteration, pageInfo) {
  const body = progressBody();
  const head = document.createElement("div");
  head.className = "progress-iter";
  head.textContent = `Iter ${iteration}`;
  if (pageInfo?.url) head.title = pageInfo.url;
  body.appendChild(head);
  scrollProgressToBottom();
}

function renderStepNode(state, iteration, index, label, detail) {
  const body = progressBody();
  const key = stepKey(iteration, index);
  let node = progressState.stepNodes.get(key);
  if (!node) {
    node = document.createElement("div");
    node.className = "progress-step";
    node.innerHTML = `
      <div class="icon"></div>
      <div class="body">
        <div class="title"></div>
        <div class="detail"></div>
        <div class="shot"></div>
      </div>
    `;
    body.appendChild(node);
    progressState.stepNodes.set(key, node);
  }
  node.className = `progress-step state-${state}`;
  const icon = { running: "⏳", done: "✅", error: "❌", retry: "⚠️", skipped: "⏭️" }[state] || "•";
  node.querySelector(".icon").textContent = icon;
  const titleText = `${index + 1}. ${label}`;
  const titleEl = node.querySelector(".title");
  titleEl.textContent = titleText;
  const detailEl = node.querySelector(".detail");
  if (detail) detailEl.textContent = detail;
  node.title = detail ? `${titleText}\n${detail}` : titleText;
  scrollProgressToBottom();
  return node;
}

function attachScreenshot(node, dataUrl) {
  if (!dataUrl) return;
  const shot = node.querySelector(".shot");
  if (!shot) return;
  shot.innerHTML = "";
  const img = document.createElement("img");
  img.src = dataUrl;
  img.addEventListener("load", () => scrollProgressToBottom());
  img.addEventListener("click", () => {
    img.classList.toggle("zoomed");
    scrollProgressToBottom();
  });
  shot.appendChild(img);
}

function handleAutopilotEvent(event) {
  if (!event) return;
  switch (event.kind) {
    case "start":
      resetProgress(event.task);
      progressState.lastTask = event.task || progressState.lastTask;
      if (event.maxIterations) progressState.lastMaxIterations = event.maxIterations;
      progressState.memory = new Map();
      renderMemoryPane();
      break;
    case "memory_set":
      progressState.memory.set(event.key, { preview: event.preview || "", size: event.size || 0 });
      renderMemoryPane();
      showMemoryPane();
      break;
    case "iter_start":
      progressState.currentIteration = event.iteration;
      addIterationHeader(event.iteration, event.pageInfo);
      break;
    case "plan_ready":
      (event.steps || []).forEach((step, index) => {
        const label = step?.label || `${step?.action || "step"} ${index + 1}`;
        renderStepNode("running", event.iteration, index, label, "queued");
      });
      break;
    case "step_start":
      renderStepNode("running", event.iteration, event.index, event.label, `running (${event.action})`);
      break;
    case "step_retry":
      renderStepNode("retry", event.iteration, event.index, event.label, `retry ${event.attempt + 1}: ${event.error}`);
      break;
    case "step_done": {
      const node = renderStepNode("done", event.iteration, event.index, event.label, event.log || "done");
      if (event.screenshot) attachScreenshot(node, event.screenshot);
      break;
    }
    case "step_error":
      renderStepNode("error", event.iteration, event.index, event.label, event.error || "failed");
      break;
    case "step_skipped":
      renderStepNode("skipped", event.iteration, event.index, event.label, event.reason || "skipped");
      break;
    case "plan_error": {
      const body = progressBody();
      const div = document.createElement("div");
      div.className = "progress-step state-error";
      div.innerHTML = `<div class="icon">❌</div><div class="body"><div class="title">Plan error</div><div class="detail">${event.error || ""}</div></div>`;
      body.appendChild(div);
      scrollProgressToBottom();
      break;
    }
    case "no_steps": {
      const body = progressBody();
      const div = document.createElement("div");
      div.className = "progress-step state-retry";
      div.innerHTML = `<div class="icon">⏹</div><div class="body"><div class="title">No steps generated</div><div class="detail">iteration ${event.iteration}</div></div>`;
      body.appendChild(div);
      scrollProgressToBottom();
      break;
    }
    case "stuck": {
      const body = progressBody();
      const div = document.createElement("div");
      div.className = "progress-step state-retry";
      div.innerHTML = `<div class="icon">⏹</div><div class="body"><div class="title">Stopped — no progress for ${event.stuckStreak} iterations</div><div class="detail">iteration ${event.iteration}</div></div>`;
      body.appendChild(div);
      scrollProgressToBottom();
      break;
    }
    case "max_iterations": {
      const body = progressBody();
      const div = document.createElement("div");
      div.className = "progress-step state-retry";
      const btnId = `continueBtn-${Date.now()}`;
      div.innerHTML = `<div class="icon">⏹</div><div class="body"><div class="title">Max iterations reached (${event.iteration})</div><div class="detail">Autopilot paused. <button id="${btnId}" class="mini-btn" type="button">Continue from here</button></div></div>`;
      body.appendChild(div);
      scrollProgressToBottom();
      const btn = document.getElementById(btnId);
      if (btn) {
        btn.addEventListener("click", () => {
          btn.disabled = true;
          btn.textContent = "Continuing...";
          const task = event.task || progressState.lastTask;
          const maxIterations = progressState.lastMaxIterations || 25;
          const retryCount = progressState.lastRetryCount || 1;
          chrome.runtime.sendMessage({
            type: "SETU_AUTOPILOT_TASK",
            payload: {
              task,
              maxIterations,
              retryCount,
              history: chatItems.filter((item) => !item.id.startsWith("pending-")).slice(-30)
            }
          }).then(() => loadHistory()).catch((err) => setStatus(err.message, true));
        });
      }
      break;
    }
    case "done": {
      const body = progressBody();
      const div = document.createElement("div");
      div.className = "progress-step state-done";
      div.innerHTML = `<div class="icon">🏁</div><div class="body"><div class="title">Task complete</div><div class="detail">${event.reason || ""}</div></div>`;
      body.appendChild(div);
      scrollProgressToBottom();
      break;
    }
    case "finished":
      document.getElementById("progressHead").textContent = `Autopilot finished${event.reason ? ` — ${event.reason}` : ""}`;
      break;
    default:
      break;
  }
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "SETU_AUTOPILOT_EVENT") {
    handleAutopilotEvent(message.event);
  }
});

function renderPlanTable(plan) {
  const wrap = document.getElementById("planTableWrap");
  const tbody = document.querySelector("#planTable tbody");
  tbody.innerHTML = "";
  if (!Array.isArray(plan?.steps) || !plan.steps.length) {
    wrap.style.display = "none";
    return;
  }
  wrap.style.display = "block";
  plan.steps.forEach((step, idx) => {
    const tr = document.createElement("tr");
    tr.dataset.index = String(idx);
    const selectorList = Array.isArray(step.selectors)
      ? step.selectors.join(" | ")
      : (step.selector || "");
    const textOrUrl = step.url || step.text || "";
    tr.innerHTML = `
      <td><input data-field="action" value="${step.action || ""}" list="setuActionList" /></td>
      <td><input data-field="selectors" value="${selectorList}" placeholder=".btn | #submit" /></td>
      <td><input data-field="textOrUrl" value="${textOrUrl}" /></td>
      <td><input data-field="ms" value="${step.ms || ""}" /></td>
      <td><input data-field="tabId" value="${step.tabId || ""}" /></td>
      <td><input data-field="label" value="${step.label || ""}" /></td>
      <td>
        <button class="mini-btn" data-row-action="up" type="button">Up</button>
        <button class="mini-btn" data-row-action="down" type="button">Down</button>
        <button class="mini-btn" data-row-action="dup" type="button">Duplicate</button>
        <button class="mini-btn" data-row-action="del" type="button">Delete</button>
      </td>
    `;
    tbody.appendChild(tr);
  });
}

function planFromTable() {
  const rows = Array.from(document.querySelectorAll("#planTable tbody tr"));
  const steps = rows.map((row) => {
    const get = (field) => row.querySelector(`[data-field="${field}"]`)?.value?.trim() || "";
    const action = get("action");
    const selectors = get("selectors")
      .split("|")
      .map((s) => s.trim())
      .filter(Boolean);
    const textOrUrl = get("textOrUrl");
    const ms = get("ms");
    const tabId = get("tabId");
    const label = get("label");

    const step = { action };
    if (selectors.length === 1) {
      step.selector = selectors[0];
    } else if (selectors.length > 1) {
      step.selectors = selectors;
    }
    if (action === "navigate" || action === "new_tab") {
      if (textOrUrl) step.url = textOrUrl;
    } else if (textOrUrl) {
      step.text = textOrUrl;
    }
    if (ms) step.ms = Number(ms) || 0;
    if (tabId) step.tabId = Number(tabId) || 0;
    if (label) step.label = label;
    return step;
  }).filter((step) => step.action);

  return { steps };
}

function defaultStep() {
  return {
    action: "wait",
    ms: 1000,
    label: "new step"
  };
}

function syncTableToJsonSilently() {
  const plan = planFromTable();
  lastGeneratedPlan = plan;
  document.getElementById("planEditor").value = JSON.stringify(plan, null, 2);
}

function moveStep(steps, fromIdx, toIdx) {
  if (toIdx < 0 || toIdx >= steps.length) {
    return steps;
  }
  const copy = [...steps];
  const [item] = copy.splice(fromIdx, 1);
  copy.splice(toIdx, 0, item);
  return copy;
}

function renderHistory(items) {
  const historyEl = document.getElementById("history");
  historyEl.innerHTML = "";

  if (!items.length) {
    historyEl.textContent = "Start a conversation with Setu.";
    return;
  }

  items.forEach((item) => {
    const wrapper = document.createElement("div");
    wrapper.className = `item ${item.role === "user" ? "item-user" : "item-assistant"}`;

    const meta = document.createElement("div");
    meta.className = "meta";
    const sender = item.role === "user" ? "You" : "Setu";
    meta.textContent = `${sender} • ${new Date(item.createdAt).toLocaleString()}`;

    const content = document.createElement("div");
    content.className = "block";
    content.textContent = item.content;

    wrapper.appendChild(meta);
    wrapper.appendChild(content);
    historyEl.appendChild(wrapper);
  });

  historyEl.scrollTop = historyEl.scrollHeight;
}

async function loadHistory() {
  const result = await chrome.runtime.sendMessage({ type: "SETU_GET_CHAT_HISTORY" });
  if (!result?.ok) {
    setStatus(result?.error || "Failed to load history", true);
    return;
  }
  chatItems = result.items || [];
  renderHistory(chatItems);
}

async function sendSteps() {
  const ta = document.getElementById("stepsInput");
  const stepsText = ta.value.trim();
  if (!stepsText) {
    setStatus("Enter at least one step.", true);
    return;
  }
  const parsed = parseStepsText(stepsText);
  if (!parsed.length) {
    setStatus("No recognizable steps. Check syntax — e.g. 'go to https://...', 'click Login'.", true);
    return;
  }
  const retryCount = Number(document.getElementById("retryCount").value) || 0;
  setStatus(`Running ${parsed.length} step${parsed.length === 1 ? "" : "s"}…`);
  progressState.lastTask = `Steps (${parsed.length})`;
  progressState.lastMaxIterations = 1;
  document.getElementById("stepsValidation").textContent = "";

  const result = await chrome.runtime.sendMessage({
    type: "SETU_RUN_STEPS",
    payload: { stepsText, retryCount }
  });

  if (!result?.ok) {
    setStatus(result?.error || "Steps run failed.", true);
    return;
  }
  setStatus(`Done — ${parsed.length} step${parsed.length === 1 ? "" : "s"} run.`);
  lastAutopilotRun = {
    task: `Steps run:\n${stepsText}`,
    reason: "steps complete",
    logs: result.logs || [],
    memory: result.memory || {},
    screenshots: [],
    timestamp: Date.now()
  };
  await refreshShareRow();
  await loadHistory();
}

async function sendPrompt() {
  const mode = document.getElementById("mode").value;

  if (mode === "steps") {
    await sendSteps();
    return;
  }

  const promptEl = document.getElementById("prompt");
  let prompt = promptEl.value.trim();
  if (!prompt) {
    setStatus("Enter a prompt first.", true);
    return;
  }

  // Single-line "send to X" against an existing run → just share.
  if (lastAutopilotRun) {
    const resolved = parseShareIntent(prompt);
    if (resolved) {
      promptEl.value = "";
      setStatus("");
      handleShareTo(resolved);
      return;
    }
  }

  // Multi-line prompts with a trailing share instruction (e.g. "...When it
  // finishes, send to jira") get pre-parsed: strip the share line, run the
  // task, auto-fire the share when the run completes. Only meaningful in
  // automation mode — chat replies aren't a "run" we can share.
  pendingShareTool = null;
  if (mode === "automation") {
    await loadConnectedTools();
    const { cleanPrompt, tool } = extractTrailingShareIntent(prompt, connectedTools);
    if (tool) {
      pendingShareTool = tool;
      prompt = cleanPrompt;
      const meta = connectedTools.find((t) => t.tool === tool);
      setShareStatus(`Will auto-share to ${meta?.name || tool} when this run finishes.`);
    }
  }
  const autopilot = document.getElementById("autopilot").checked;
  const approveEachStep = !autopilot && document.getElementById("approveEachStep").checked;
  const showPlanEditor = !autopilot && document.getElementById("showPlanEditor").checked;
  const retryCount = Number(document.getElementById("retryCount").value) || 0;
  const maxIterations = Number(document.getElementById("autopilotIterations").value) || 100;
  const planEditor = document.getElementById("planEditor");
  setStatus(mode === "automation" ? "Planning + executing automation..." : "Sending request...");
  const pendingUser = {
    id: `pending-user-${Date.now()}`,
    role: "user",
    content: prompt,
    createdAt: new Date().toISOString()
  };
  const pendingAssistant = {
    id: `pending-assistant-${Date.now()}`,
    role: "assistant",
    content: "Thinking...",
    createdAt: new Date().toISOString()
  };
  chatItems = [...chatItems, pendingUser, pendingAssistant];
  renderHistory(chatItems);

  const payload = {
    history: chatItems.filter((item) => !item.id.startsWith("pending-")).slice(-30)
  };

  let result;
  const sticky = document.getElementById("advancedSticky").checked;
  if (!sticky) setAdvancedOpen(false);

  if (mode === "automation" && autopilot) {
    progressState.lastTask = prompt;
    progressState.lastMaxIterations = maxIterations;
    progressState.lastRetryCount = retryCount;
    result = await chrome.runtime.sendMessage({
      type: "SETU_AUTOPILOT_TASK",
      payload: { ...payload, task: prompt, retryCount, maxIterations }
    });
    if (result?.ok) {
      lastAutopilotRun = {
        task: result.task || prompt,
        reason: result.reason || "",
        logs: result.logs || [],
        memory: result.memory || {},
        screenshots: result.screenshots || [],
        timestamp: Date.now()
      };
      if (!pendingShareTool) setShareStatus("");
      await refreshShareRow();
      await dispatchPendingShare();
    }
  } else if (mode === "automation") {
    const planResult = await chrome.runtime.sendMessage({
      type: "SETU_PLAN_TASK",
      payload: { ...payload, task: prompt }
    });
    if (!planResult?.ok) {
      chatItems = chatItems.filter((item) => !item.id.startsWith("pending-"));
      renderHistory(chatItems);
      setStatus(planResult?.error || "Failed to generate plan", true);
      return;
    }

    let plan = planResult.plan;
    lastGeneratedPlan = plan;
    planEditor.value = JSON.stringify(plan, null, 2);
    renderPlanTable(plan);
    if (showPlanEditor) {
      try {
        plan = JSON.parse(planEditor.value);
      } catch (_err) {
        chatItems = chatItems.filter((item) => !item.id.startsWith("pending-"));
        renderHistory(chatItems);
        setStatus("Invalid JSON in plan editor.", true);
        return;
      }
    }
    if (!Array.isArray(plan?.steps) || !plan.steps.length) {
      chatItems = chatItems.filter((item) => !item.id.startsWith("pending-"));
      renderHistory(chatItems);
      setStatus("Plan has no executable steps.", true);
      return;
    }

    if (approveEachStep) {
      const logs = [];
      let context = {};
      for (let i = 0; i < plan.steps.length; i += 1) {
        const step = plan.steps[i];
        const action = step?.action || "unknown";
        const label = step?.label || `${action} step ${i + 1}`;
        const proceed = window.confirm(`Execute step ${i + 1}/${plan.steps.length}?\n${label}`);
        if (!proceed) {
          logs.push(`⏹️ ${label}: skipped by user`);
          break;
        }
        const stepResult = await chrome.runtime.sendMessage({
          type: "SETU_EXECUTE_STEP",
          payload: { step, context }
        });
        if (!stepResult?.ok) {
          logs.push(`❌ ${label}: ${stepResult?.error || "Step failed"}`);
          break;
        }
        context = { ...(stepResult.result?.currentTabId ? { currentTabId: stepResult.result.currentTabId } : context) };
        logs.push(`✅ ${label}: ${stepResult.result?.log || "Done"}`);
      }

      result = {
        ok: true,
        logs,
        summary: `Automation Plan Executed:\n\n${logs.join("\n")}`
      };
      await chrome.runtime.sendMessage({
        type: "SETU_SAVE_AUTOMATION_RESULT",
        payload: { task: prompt, logs }
      });
    } else {
      result = await chrome.runtime.sendMessage({
        type: "SETU_EXECUTE_PLAN",
        payload: { ...payload, task: prompt, plan, retryCount }
      });
    }
  } else {
    result = await chrome.runtime.sendMessage({
      type: "SETU_CLAUDE_MESSAGE",
      payload: { ...payload, prompt }
    });
  }

  if (!result?.ok) {
    chatItems = chatItems.filter((item) => !item.id.startsWith("pending-"));
    renderHistory(chatItems);
    if (result?.reason === "auth_required") {
      renderSession(null);
      setAuthStatus(result.error || "Please sign in to continue.");
      setStatus("");
      return;
    }
    setStatus(result?.error || "Request failed", true);
    return;
  }

  promptEl.value = "";
  setStatus(mode === "automation" ? "Automation run finished." : "Done.");

  // Non-autopilot automation didn't populate lastAutopilotRun yet. If the user
  // asked to auto-share, build a minimal run record so the share path works.
  if (mode === "automation" && pendingShareTool && !lastAutopilotRun) {
    lastAutopilotRun = {
      task: prompt,
      reason: "",
      logs: Array.isArray(result?.logs) ? result.logs : [],
      memory: result?.memory || {},
      screenshots: Array.isArray(result?.screenshots) ? result.screenshots : [],
      timestamp: Date.now()
    };
    await refreshShareRow();
  }
  if (mode === "automation") {
    await dispatchPendingShare();
  }
  await loadHistory();
}

function setAuthStatus(message, isError = true) {
  const el = document.getElementById("authStatus");
  if (!el) return;
  el.textContent = message || "";
  el.style.color = isError ? "var(--c-error)" : "var(--c-success)";
}

let lastAutopilotRun = null;

function setShareStatus(message, state = "") {
  const el = document.getElementById("shareStatus");
  if (!el) return;
  el.textContent = message || "";
  el.classList.remove("ok", "err");
  if (state === "ok") el.classList.add("ok");
  else if (state === "err") el.classList.add("err");
}

let connectedTools = []; // [{tool, name, connected, ...}]
let pendingShareTool = null; // tool key to auto-share to once the current run finishes

async function loadConnectedTools() {
  try {
    const result = await chrome.runtime.sendMessage({ type: "SETU_INTEGRATIONS_LIST" });
    connectedTools = (result?.items || []).filter((i) => i.connected);
  } catch (_err) {
    connectedTools = [];
  }
  return connectedTools;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function refreshShareRow() {
  const row = document.getElementById("shareRow");
  const chips = document.getElementById("shareChips");
  if (!row || !chips) return;

  if (!lastAutopilotRun) {
    row.classList.add("hidden");
    return;
  }

  try {
    const result = await chrome.runtime.sendMessage({ type: "SETU_INTEGRATIONS_LIST" });
    connectedTools = (result?.items || []).filter((i) => i.connected);
    if (!connectedTools.length) {
      row.classList.add("hidden");
      return;
    }
    chips.innerHTML = connectedTools
      .map((i) => `<button type="button" class="share-chip" data-tool="${escapeHtml(i.tool)}" title="Send run to ${escapeHtml(i.name)}"><span class="chip-dot" aria-hidden="true"></span>${escapeHtml(i.name)}</button>`)
      .join("");
    row.classList.remove("hidden");
  } catch (_err) {
    row.classList.add("hidden");
  }
}

function findChipForTool(tool) {
  return document.querySelector(`#shareChips .share-chip[data-tool="${tool}"]`);
}

async function handleShareTo(tool) {
  if (!lastAutopilotRun) {
    setShareStatus("No automation run to share yet.", "err");
    return;
  }
  if (!tool) return;
  const meta = connectedTools.find((t) => t.tool === tool);
  if (!meta) {
    setShareStatus(`${tool} isn't connected. Open Settings → Integrations to set it up.`, "err");
    return;
  }
  const chip = findChipForTool(tool);
  const allChips = document.querySelectorAll("#shareChips .share-chip");
  allChips.forEach((c) => (c.disabled = true));
  if (chip) {
    chip.classList.remove("done", "error");
    chip.classList.add("sending");
  }
  setShareStatus(`Sharing to ${meta.name}…`);
  try {
    const result = await chrome.runtime.sendMessage({
      type: "SETU_INTEGRATIONS_UPLOAD",
      payload: { tool, ...lastAutopilotRun }
    });
    if (!result?.ok) {
      if (chip) { chip.classList.remove("sending"); chip.classList.add("error"); }
      setShareStatus(result?.error || `${meta.name} share failed.`, "err");
      return;
    }
    if (chip) { chip.classList.remove("sending"); chip.classList.add("done"); }
    const link = result.url ? ` — <a href="${escapeHtml(result.url)}" target="_blank" rel="noopener">open</a>` : "";
    const el = document.getElementById("shareStatus");
    el.innerHTML = `Shared to ${escapeHtml(meta.name)}.${link}`;
    el.classList.remove("err");
    el.classList.add("ok");
  } catch (err) {
    if (chip) { chip.classList.remove("sending"); chip.classList.add("error"); }
    setShareStatus(err.message || `${meta.name} share failed.`, "err");
  } finally {
    allChips.forEach((c) => (c.disabled = false));
  }
}

// Resolve a free-text mention ("slack", "Microsoft Teams", "jira cloud") to a
// connected tool key. Returns null if nothing matches.
function resolveToolFromText(text) {
  if (!text) return null;
  const needle = text.trim().toLowerCase();
  if (!needle) return null;
  for (const t of connectedTools) {
    if (needle === t.tool || needle === t.name.toLowerCase()) return t.tool;
    if (needle.includes(t.tool)) return t.tool;
    if (needle.includes(t.name.toLowerCase())) return t.tool;
  }
  return null;
}

// Match "send to X" / "share to X" / "/share X" with optional articles.
const SHARE_INTENT_RE = /^\s*(?:\/share|share|send|post)(?:\s+(?:run|this|it|last))?(?:\s+(?:to|in|on|via))?\s+(.+?)\s*$/i;

function parseShareIntent(text) {
  if (!text) return null;
  const m = SHARE_INTENT_RE.exec(text);
  if (!m) return null;
  const target = m[1].replace(/\s+(channel|workspace|board)$/i, "").trim();
  return resolveToolFromText(target);
}

// Pull a trailing share instruction out of a multi-line prompt. Returns
// { cleanPrompt, tool } where `tool` is a connected tool key or null.
// Heuristic: scan the last few lines; if any of them mention a share verb
// (or "when it finishes", "after", "then") AND a connected tool name, treat
// everything from that line onward as a share instruction and strip it.
function extractTrailingShareIntent(prompt, tools) {
  if (!prompt || !tools || !tools.length) return { cleanPrompt: prompt, tool: null };

  const lines = prompt.split(/\n/);
  const tailStart = Math.max(0, lines.length - 4);
  const tailLines = lines.slice(tailStart);

  // Build a list of tool tokens (keys + display names) for matching.
  const toolTokens = [];
  for (const t of tools) {
    toolTokens.push({ token: t.tool.toLowerCase(), tool: t.tool });
    if (t.name && t.name.toLowerCase() !== t.tool.toLowerCase()) {
      toolTokens.push({ token: t.name.toLowerCase(), tool: t.tool });
    }
  }
  // Longest first so "Microsoft Teams" wins over a stray "team" mention.
  toolTokens.sort((a, b) => b.token.length - a.token.length);

  const SHARE_VERB_RE = /\b(share|send|post|push|publish|create\s+(?:an?\s+)?(?:task|issue|ticket|card|page|item)|file\s+(?:an?\s+)?(?:issue|ticket))\b/i;
  const TRANSITION_RE = /\b(when\s+(?:it|done|that|you|that's)\s+(?:finishes|finished|done)|after\s+(?:that|it\s+finishes|completion|the\s+run)|once\s+(?:done|finished|complete)|then\s+(?:share|send|post|create))\b/i;

  let stripFromIdx = -1;
  let matchedTool = null;

  for (let i = tailStart; i < lines.length; i += 1) {
    const lineLower = lines[i].toLowerCase();
    const hasShareCue = SHARE_VERB_RE.test(lineLower) || TRANSITION_RE.test(lineLower);
    if (!hasShareCue) continue;
    // Find a tool name within this line OR the lines after it.
    const window = lines.slice(i).join("\n").toLowerCase();
    const hit = toolTokens.find(({ token }) => window.includes(token));
    if (!hit) continue;
    stripFromIdx = i;
    matchedTool = hit.tool;
    break;
  }

  if (stripFromIdx === -1) return { cleanPrompt: prompt, tool: null };

  const cleanPrompt = lines.slice(0, stripFromIdx).join("\n").trim();
  return { cleanPrompt: cleanPrompt || prompt, tool: matchedTool };
}

// Run after lastAutopilotRun is set. If the original prompt requested a share,
// fire it now and clear the pending state.
async function dispatchPendingShare() {
  if (!pendingShareTool || !lastAutopilotRun) return;
  const tool = pendingShareTool;
  pendingShareTool = null;
  // Make sure the chip row is rendered before we click into it.
  await refreshShareRow();
  await handleShareTo(tool);
}

function renderSession(user) {
  const card = document.getElementById("authCard");
  if (user) {
    card.classList.add("hidden");
    document.body.classList.remove("setu-signed-out");
  } else {
    card.classList.remove("hidden");
    document.body.classList.add("setu-signed-out");
  }
}

async function loadSession() {
  try {
    const result = await chrome.runtime.sendMessage({ type: "SETU_AUTH_GET_SESSION" });
    renderSession(result?.user || null);
  } catch (_err) {
    renderSession(null);
  }
}

async function handleGoogleSignIn() {
  setAuthStatus("Opening Google sign-in...", false);
  try {
    const result = await chrome.runtime.sendMessage({
      type: "SETU_AUTH_GOOGLE_SIGN_IN",
      payload: { portal: "patient" }
    });
    if (!result?.ok) {
      setAuthStatus(result?.error || "Google sign-in failed.");
      return;
    }
    setAuthStatus("");
    renderSession(result.user);
  } catch (err) {
    setAuthStatus(err.message || "Google sign-in failed.");
  }
}

async function loadPlaybooks() {
  const select = document.getElementById("playbookSelect");
  const res = await chrome.runtime.sendMessage({ type: "SETU_PLAYBOOK_LIST" });
  if (!res?.ok) {
    setStatus(res?.error || "Failed to load playbooks", true);
    return;
  }
  select.innerHTML = "";
  const items = res.items || [];
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = items.length ? "Select saved playbook" : "No playbooks saved";
  select.appendChild(placeholder);
  items.forEach((p) => {
    const option = document.createElement("option");
    option.value = p.name;
    option.textContent = p.name;
    select.appendChild(option);
  });
}

async function savePlaybook() {
  const name = document.getElementById("playbookName").value.trim();
  const source = document.getElementById("planEditor").value.trim();
  let plan = lastGeneratedPlan;
  try {
    const tablePlan = planFromTable();
    if (tablePlan.steps.length) {
      plan = tablePlan;
    }
  } catch (_err) {
    // Ignore table parse and continue with editor/fallback.
  }
  if (source) {
    try {
      plan = JSON.parse(source);
    } catch (_err) {
      setStatus("Cannot save playbook: invalid plan JSON.", true);
      return;
    }
  }
  const res = await chrome.runtime.sendMessage({
    type: "SETU_PLAYBOOK_SAVE",
    payload: { name, plan }
  });
  if (!res?.ok) {
    setStatus(res?.error || "Failed to save playbook", true);
    return;
  }
  setStatus("Playbook saved.");
  await loadPlaybooks();
}

async function runPlaybook() {
  const select = document.getElementById("playbookSelect");
  const name = select.value;
  if (!name) {
    setStatus("Select a playbook first.", true);
    return;
  }
  const list = await chrome.runtime.sendMessage({ type: "SETU_PLAYBOOK_LIST" });
  if (!list?.ok) {
    setStatus(list?.error || "Failed to load playbook", true);
    return;
  }
  const playbook = (list.items || []).find((p) => p.name === name);
  if (!playbook) {
    setStatus("Playbook not found.", true);
    return;
  }
  const retryCount = Number(document.getElementById("retryCount").value) || 0;
  setStatus("Running playbook...");
  const payload = {
    history: chatItems.filter((item) => !item.id.startsWith("pending-")).slice(-30),
    task: `Playbook: ${name}`,
    plan: playbook.plan,
    retryCount
  };
  const result = await chrome.runtime.sendMessage({ type: "SETU_EXECUTE_PLAN", payload });
  if (!result?.ok) {
    setStatus(result?.error || "Playbook run failed", true);
    return;
  }
  setStatus("Playbook run finished.");
  await loadHistory();
}

async function deletePlaybook() {
  const select = document.getElementById("playbookSelect");
  const name = select.value;
  if (!name) {
    setStatus("Select a playbook to delete.", true);
    return;
  }
  const res = await chrome.runtime.sendMessage({
    type: "SETU_PLAYBOOK_DELETE",
    payload: { name }
  });
  if (!res?.ok) {
    setStatus(res?.error || "Failed to delete playbook", true);
    return;
  }
  setStatus("Playbook deleted.");
  await loadPlaybooks();
}

async function clearHistory() {
  const result = await chrome.runtime.sendMessage({ type: "SETU_CLEAR_CHAT_HISTORY" });
  if (!result?.ok) {
    setStatus(result?.error || "Failed to clear history", true);
    return;
  }
  setStatus("History cleared.");
  chatItems = [];
  renderHistory(chatItems);
}

document.getElementById("sendBtn").addEventListener("click", () => {
  sendPrompt().catch((err) => setStatus(err.message, true));
});
function openConfirmModal({ title, body, confirmText, onConfirm }) {
  const modal = document.getElementById("confirmModal");
  document.getElementById("confirmTitle").textContent = title;
  document.getElementById("confirmBody").textContent = body;
  const okBtn = document.getElementById("confirmOkBtn");
  okBtn.textContent = confirmText;
  const cancelBtn = document.getElementById("confirmCancelBtn");

  const close = () => {
    modal.classList.remove("open");
    okBtn.removeEventListener("click", handleOk);
    cancelBtn.removeEventListener("click", close);
    modal.removeEventListener("click", handleBackdrop);
    document.removeEventListener("keydown", handleKey);
  };
  const handleOk = async () => {
    okBtn.disabled = true;
    try { await onConfirm(); } finally { okBtn.disabled = false; close(); }
  };
  const handleBackdrop = (e) => { if (e.target === modal) close(); };
  const handleKey = (e) => { if (e.key === "Escape") close(); };

  okBtn.addEventListener("click", handleOk);
  cancelBtn.addEventListener("click", close);
  modal.addEventListener("click", handleBackdrop);
  document.addEventListener("keydown", handleKey);
  modal.classList.add("open");
  cancelBtn.focus();
}

document.getElementById("clearHistoryBtn").addEventListener("click", () => {
  openConfirmModal({
    title: "Clear chat history?",
    body: "This removes all saved conversation messages and autopilot summaries from this extension. This cannot be undone.",
    confirmText: "Clear history",
    onConfirm: async () => {
      try {
        await clearHistory();
        setTimeout(() => location.reload(), 150);
      } catch (err) {
        setStatus(err.message, true);
      }
    }
  });
});
document.getElementById("openSettingsBtn").addEventListener("click", () => {
  chrome.runtime.openOptionsPage();
});

async function refreshAutofill() {
  const res = await chrome.runtime.sendMessage({ type: "SETU_AUTOFILL_GET" }).catch(() => null);
  if (!res?.ok) return;
  const summaryEl = document.getElementById("autofillSummary");
  const listEl = document.getElementById("autofillList");
  const otpStatusEl = document.getElementById("autofillOtpStatus");
  const creds = res.credentials || [];
  if (summaryEl) summaryEl.textContent = creds.length ? `(${creds.length} cred${creds.length === 1 ? "" : "s"})` : "(none)";
  if (listEl) {
    listEl.innerHTML = "";
    creds.forEach((c, i) => {
      const row = document.createElement("div");
      row.className = "row";
      row.style.cssText = "font-size:11px; align-items:center; gap:6px; margin-top:4px;";
      const label = document.createElement("span");
      label.style.flex = "1";
      label.textContent = `${i === 0 ? "★ " : ""}${c.username || "(no username)"} ${c.hasPassword ? "•••" : ""}`;
      const del = document.createElement("button");
      del.className = "btn btn-muted";
      del.type = "button";
      del.textContent = "Remove";
      del.addEventListener("click", async () => {
        await chrome.runtime.sendMessage({ type: "SETU_AUTOFILL_DELETE_CRED", payload: { index: i } });
        refreshAutofill();
      });
      row.appendChild(label);
      row.appendChild(del);
      listEl.appendChild(row);
    });
  }
  if (otpStatusEl) {
    const code = res.otp?.code || "";
    const expiresAt = res.otp?.expiresAt;
    if (!code) {
      otpStatusEl.textContent = "No OTP set.";
    } else if (expiresAt && Date.now() > expiresAt) {
      otpStatusEl.textContent = "OTP expired.";
    } else if (expiresAt) {
      const remaining = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
      otpStatusEl.textContent = `OTP set (••• ${code.length} digits, ${remaining}s left).`;
    } else {
      otpStatusEl.textContent = `OTP set (${code.length} digits).`;
    }
  }
}

document.getElementById("autofillSaveBtn").addEventListener("click", async () => {
  const userEl = document.getElementById("autofillUser");
  const passEl = document.getElementById("autofillPass");
  const username = (userEl.value || "").trim();
  const password = passEl.value || "";
  if (!username && !password) {
    setStatus("Enter a username or password first.", true);
    return;
  }
  const res = await chrome.runtime.sendMessage({
    type: "SETU_AUTOFILL_SET_CRED",
    payload: { username, password }
  });
  if (!res?.ok) {
    setStatus(res?.error || "Failed to save credential", true);
    return;
  }
  passEl.value = "";
  setStatus("Credential saved.");
  refreshAutofill();
});

document.getElementById("autofillOtpSaveBtn").addEventListener("click", async () => {
  const otpEl = document.getElementById("autofillOtp");
  const code = (otpEl.value || "").trim();
  if (!code) {
    setStatus("Paste an OTP first.", true);
    return;
  }
  const res = await chrome.runtime.sendMessage({
    type: "SETU_AUTOFILL_SET_OTP",
    payload: { code }
  });
  if (!res?.ok) {
    setStatus(res?.error || "Failed to save OTP", true);
    return;
  }
  otpEl.value = "";
  setStatus("OTP saved (5 min TTL).");
  refreshAutofill();
});

document.getElementById("autofillOtpClearBtn").addEventListener("click", async () => {
  await chrome.runtime.sendMessage({ type: "SETU_AUTOFILL_SET_OTP", payload: { code: "" } });
  refreshAutofill();
});

refreshAutofill();
setInterval(refreshAutofill, 15000);
document.getElementById("showPlanEditor").addEventListener("change", (e) => {
  document.getElementById("planEditor").style.display = e.target.checked ? "block" : "none";
});
document.querySelector("#planTable tbody").addEventListener("click", (e) => {
  const btn = e.target.closest("button[data-row-action]");
  if (!btn) return;

  const row = e.target.closest("tr");
  if (!row) return;
  const idx = Number(row.dataset.index);
  const plan = planFromTable();
  if (!plan.steps[idx]) return;

  const action = btn.dataset.rowAction;
  if (action === "up") {
    plan.steps = moveStep(plan.steps, idx, idx - 1);
  } else if (action === "down") {
    plan.steps = moveStep(plan.steps, idx, idx + 1);
  } else if (action === "dup") {
    plan.steps.splice(idx + 1, 0, { ...plan.steps[idx] });
  } else if (action === "del") {
    plan.steps.splice(idx, 1);
  }

  lastGeneratedPlan = plan;
  renderPlanTable(plan);
  syncTableToJsonSilently();
  setStatus("Updated step table.");
});
document.getElementById("addStepBtn").addEventListener("click", () => {
  const plan = planFromTable();
  plan.steps.push(defaultStep());
  lastGeneratedPlan = plan;
  renderPlanTable(plan);
  syncTableToJsonSilently();
  setStatus("Added new step.");
});
document.getElementById("syncTableToJsonBtn").addEventListener("click", () => {
  const plan = planFromTable();
  if (!plan.steps.length) {
    setStatus("Plan table is empty.", true);
    return;
  }
  lastGeneratedPlan = plan;
  document.getElementById("planEditor").value = JSON.stringify(plan, null, 2);
  setStatus("Synced table to JSON.");
});
document.getElementById("syncJsonToTableBtn").addEventListener("click", () => {
  try {
    const plan = JSON.parse(document.getElementById("planEditor").value || "{}");
    renderPlanTable(plan);
    lastGeneratedPlan = plan;
    setStatus("Synced JSON to table.");
  } catch (_err) {
    setStatus("Invalid JSON; cannot sync to table.", true);
  }
});
document.getElementById("savePlaybookBtn").addEventListener("click", () => {
  savePlaybook().catch((err) => setStatus(err.message, true));
});
document.getElementById("runPlaybookBtn").addEventListener("click", () => {
  runPlaybook().catch((err) => setStatus(err.message, true));
});
document.getElementById("deletePlaybookBtn").addEventListener("click", () => {
  deletePlaybook().catch((err) => setStatus(err.message, true));
});
document.getElementById("clearProgressBtn").addEventListener("click", () => {
  progressBody().innerHTML = "";
  progressState.stepNodes = new Map();
  document.getElementById("progress").classList.remove("active");
  document.body.classList.remove("progress-active");
});

document.getElementById("advancedToggle").addEventListener("click", onAdvancedToggleClick);
document.getElementById("advancedSticky").addEventListener("change", onAdvancedStickyChange);

const progressScroller = progressBody().closest(".sub-panel-body") || progressBody();
progressScroller.addEventListener("scroll", () => {
  const el = progressScroller;
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 20;
  progressState.autoScroll = atBottom;
});

initAdvanced();
initPanels();

document.getElementById("googleSignInBtn").addEventListener("click", () =>
  handleGoogleSignIn().catch((err) => setAuthStatus(err.message))
);

document.getElementById("shareChips").addEventListener("click", (e) => {
  const chip = e.target.closest(".share-chip");
  if (!chip || chip.disabled) return;
  handleShareTo(chip.dataset.tool);
});
function syncAutopilotPill() {
  const el = document.getElementById("autopilotPill");
  const input = document.getElementById("autopilot");
  if (!el || !input) return;
  el.classList.toggle("active", input.checked);
  // Turning Autopilot on implies Automation mode — Autopilot has no meaning
  // for chat replies. Leaving it off does not force a mode switch.
  if (input.checked) {
    const modeEl = document.getElementById("mode");
    if (modeEl && modeEl.value !== "automation") {
      modeEl.value = "automation";
      modeEl.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
  syncAutopilotArmed();
}
function syncAutopilotArmed() {
  const modeEl = document.getElementById("mode");
  const autopilotEl = document.getElementById("autopilot");
  if (!modeEl || !autopilotEl) return;
  const armed = modeEl.value === "automation" && autopilotEl.checked;
  document.body.classList.toggle("autopilot-armed", armed);
}
document.getElementById("autopilot").addEventListener("change", syncAutopilotPill);
function syncStepsMode() {
  const mode = document.getElementById("mode").value;
  document.body.classList.toggle("mode-steps", mode === "steps");
}
document.getElementById("mode").addEventListener("change", () => { syncAutopilotArmed(); syncStepsMode(); });
syncAutopilotPill();
syncAutopilotArmed();
syncStepsMode();

// Live validation for the steps textarea
(function initStepsValidation() {
  const ta = document.getElementById("stepsInput");
  const out = document.getElementById("stepsValidation");
  if (!ta || !out) return;
  let debounce = null;
  ta.addEventListener("input", () => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      const errs = validateStepsText(ta.value);
      if (!errs.length) { out.textContent = ""; return; }
      out.textContent = errs.slice(0, 3).map((e) => `Line ${e.line}: "${e.text}" — unrecognized`).join(" · ");
    }, 500);
  });
})();

function populateModelSelect(select, currentProvider, currentModel) {
  const groups = [
    { label: "Anthropic", provider: "anthropic", models: CLAUDE_CURATED },
    { label: "OpenAI", provider: "openai", models: OPENAI_CURATED }
  ];
  const current = `${currentProvider}::${currentModel}`;
  let html = "";
  let matched = false;
  for (const g of groups) {
    html += `<optgroup label="${g.label}">`;
    for (const m of g.models) {
      const val = `${g.provider}::${m}`;
      const selected = val === current ? " selected" : "";
      if (selected) matched = true;
      html += `<option value="${val}"${selected}>${prettifyModelName(m)}</option>`;
    }
    html += `</optgroup>`;
  }
  if (!matched && currentModel) {
    const val = `${currentProvider}::${currentModel}`;
    html =
      `<optgroup label="Current"><option value="${val}" selected>${prettifyModelName(currentModel)}</option></optgroup>` +
      html;
  }
  select.innerHTML = html;
  select.title = currentModel;
}

async function onModelSelectChange(e) {
  const raw = e.target.value;
  const [provider, model] = raw.split("::");
  if (!provider || !model) return;
  const patch = { defaultProvider: provider };
  if (provider === "openai") patch.openaiDefaultModel = model;
  else patch.claudeDefaultModel = model;
  try {
    await chrome.storage.local.set(patch);
    e.target.title = model;
  } catch (_err) {}
}

async function refreshModelIndicator() {
  const select = document.getElementById("modelSelect");
  if (!select) return;
  try {
    const local = await chrome.storage.local.get([
      "defaultProvider",
      "claudeDefaultModel",
      "openaiDefaultModel"
    ]);
    const provider = local.defaultProvider || "anthropic";
    const model =
      provider === "openai"
        ? local.openaiDefaultModel || "gpt-4o-mini"
        : local.claudeDefaultModel || "claude-sonnet-4-6";
    populateModelSelect(select, provider, model);
  } catch (_err) {
    populateModelSelect(select, "anthropic", "claude-sonnet-4-6");
  }
}

{
  const select = document.getElementById("modelSelect");
  if (select) select.addEventListener("change", onModelSelectChange);
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (
    changes.defaultProvider ||
    changes.claudeDefaultModel ||
    changes.openaiDefaultModel
  ) {
    refreshModelIndicator();
  }
});
refreshModelIndicator();

loadSession();
Promise.all([loadHistory(), loadPlaybooks()]).catch((err) => setStatus(err.message, true));
