// Shared helpers for Setu tool integrations (Slack, Trello, Asana, GitHub, Jira).
//
// Each adapter under ./integrations/<tool>.js exports:
//   connect(config)  -> Promise<void>   (validate fields & persist, no network)
//   test(config)     -> Promise<{ok}>   (hit the tool to confirm credentials)
//   upload({summary, screenshots, config}) -> Promise<{url?}>  (send the run)
//
// Credentials are stored encrypted in chrome.storage.local under the key
// `setuIntegration<Tool>Enc`. The list view reads only { connected: bool, at }.

import { encryptString, decryptString, isEncrypted } from "./setu-crypto.js";

export const TOOLS = [
  "slack", "trello", "asana", "github", "jira",
  "notion", "linear", "clickup", "teams", "discord", "webhook"
];

export const TOOL_META = {
  slack:   { name: "Slack",           attachments: false },
  trello:  { name: "Trello",          attachments: true  },
  asana:   { name: "Asana",           attachments: true  },
  github:  { name: "GitHub",          attachments: false },
  jira:    { name: "Jira Cloud",      attachments: true  },
  notion:  { name: "Notion",          attachments: false },
  linear:  { name: "Linear",          attachments: false },
  clickup: { name: "ClickUp",         attachments: false },
  teams:   { name: "Microsoft Teams", attachments: false },
  discord: { name: "Discord",         attachments: true  },
  webhook: { name: "Webhook",         attachments: false }
};

function storageKey(tool) {
  return `setuIntegration${tool[0].toUpperCase()}${tool.slice(1)}Enc`;
}

export async function saveConfig(tool, config) {
  const json = JSON.stringify(config || {});
  const enc = await encryptString(json);
  await chrome.storage.local.set({
    [storageKey(tool)]: enc,
    [`${storageKey(tool)}_at`]: Date.now()
  });
}

export async function loadConfig(tool) {
  const key = storageKey(tool);
  const data = await chrome.storage.local.get([key]);
  const blob = data[key];
  if (!blob) return null;
  const plain = isEncrypted(blob) ? await decryptString(blob) : blob;
  if (!plain) return null;
  try {
    return JSON.parse(plain);
  } catch (_err) {
    return null;
  }
}

export async function clearConfig(tool) {
  const key = storageKey(tool);
  await chrome.storage.local.remove([key, `${key}_at`]);
}

export async function listIntegrations() {
  const keys = TOOLS.flatMap((t) => [storageKey(t), `${storageKey(t)}_at`]);
  const data = await chrome.storage.local.get(keys);
  return TOOLS.map((tool) => {
    const at = Number(data[`${storageKey(tool)}_at`]) || 0;
    return {
      tool,
      name: TOOL_META[tool].name,
      attachments: TOOL_META[tool].attachments,
      connected: Boolean(data[storageKey(tool)]),
      connected_at: at || null
    };
  });
}

/**
 * Turn an autopilot run into a human-readable markdown summary.
 * Matches the shape produced by runAutopilot in service-worker.js:
 *   { task, logs: string[], reason?: string, memory?: object, steps?: [...] }
 */
export function formatSummary({ task = "", logs = [], reason = "", memory = {}, timestamp = null } = {}) {
  const when = (timestamp ? new Date(timestamp) : new Date()).toISOString();
  const memoryKeys = Object.keys(memory || {});
  const memoryBlock = memoryKeys.length
    ? memoryKeys
        .map((k) => {
          const v = memory[k];
          const str = typeof v === "string" ? v : JSON.stringify(v);
          return `- **${k}:** ${str.length > 400 ? str.slice(0, 400) + "…" : str}`;
        })
        .join("\n")
    : "_(none)_";

  const logsBlock = (logs || []).slice(-60).map((l) => `- ${l}`).join("\n") || "_(no steps)_";

  return [
    `# Setu automation run`,
    `**Time:** ${when}`,
    task ? `**Task:** ${task}` : "",
    reason ? `**Outcome:** ${reason}` : "",
    "",
    `## Steps`,
    logsBlock,
    "",
    `## Extracted data`,
    memoryBlock,
    "",
    `---`,
    `_Shared from Setu Browser Automation._`
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Shorten the markdown to fit short-message targets (Slack webhook, issue titles, etc).
 */
export function formatSummaryShort({ task = "", reason = "", logs = [] } = {}) {
  const head = task ? `Setu run: ${task}` : "Setu automation run";
  const tail = reason ? ` — ${reason}` : "";
  const lastSteps = (logs || []).slice(-5).map((l) => `• ${l}`).join("\n");
  return `${head}${tail}\n${lastSteps}`.trim();
}

/**
 * Convert data-URL screenshots to blobs for multipart upload endpoints.
 */
export function screenshotsToBlobs(screenshots) {
  return (screenshots || [])
    .map((dataUrl, idx) => {
      const m = String(dataUrl || "").match(/^data:([^;]+);base64,(.*)$/);
      if (!m) return null;
      const mime = m[1];
      const raw = atob(m[2]);
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
      return {
        name: `setu-screenshot-${idx + 1}.${mime.split("/")[1] || "png"}`,
        mime,
        blob: new Blob([bytes], { type: mime })
      };
    })
    .filter(Boolean);
}
