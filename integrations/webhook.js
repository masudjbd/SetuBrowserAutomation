// Generic webhook integration — POSTs a JSON payload to any HTTPS endpoint.
//
// Use this for custom receivers, Zapier hooks, n8n, custom internal services,
// etc. Optional auth header (e.g. `Bearer <token>`) is added verbatim.

import { formatSummary } from "../setu-integrations.js";

export async function connect(config) {
  const url = (config?.url || "").trim();
  if (!/^https:\/\//i.test(url)) throw new Error("Webhook URL must start with https://");
  return {
    url,
    authHeader: (config?.authHeader || "").trim(),
    label: (config?.label || "").trim() || "Webhook"
  };
}

export async function test(config) {
  const res = await fetch(config.url, {
    method: "POST",
    headers: buildHeaders(config),
    body: JSON.stringify({ type: "setu.ping", message: "Setu webhook test" })
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Webhook returned ${res.status}${t ? `: ${t}` : ""}`);
  }
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs, memory, timestamp }) {
  const body = {
    type: "setu.automation_run",
    task: task || "",
    reason: reason || "",
    timestamp: timestamp || Date.now(),
    summary_markdown: summary || formatSummary({ task, logs, reason, memory, timestamp }),
    logs: (logs || []).slice(-60),
    memory: memory || {},
    screenshot_count: (screenshots || []).length
  };
  const res = await fetch(config.url, {
    method: "POST",
    headers: buildHeaders(config),
    body: JSON.stringify(body)
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Webhook returned ${res.status}${t ? `: ${t}` : ""}`);
  }
  const location = res.headers.get("location");
  return { url: location || null };
}

function buildHeaders(config) {
  const headers = { "content-type": "application/json" };
  if (config.authHeader) headers["authorization"] = config.authHeader;
  return headers;
}
