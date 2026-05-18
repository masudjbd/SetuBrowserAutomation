// ClickUp integration — creates a task in a target list.
//
// Requires a personal API token (pk_…) from ClickUp > Settings > Apps and the
// numeric list ID from the target list's URL.

import { formatSummary } from "../setu-integrations.js";

const BASE = "https://api.clickup.com/api/v2";

export async function connect(config) {
  const token = (config?.token || "").trim();
  const listId = (config?.listId || "").trim();
  if (!token) throw new Error("ClickUp API token is required.");
  if (!/^\d+$/.test(listId)) throw new Error("ClickUp list ID must be numeric.");
  return { token, listId };
}

export async function test(config) {
  const res = await fetch(`${BASE}/list/${config.listId}`, {
    headers: { "authorization": config.token }
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`ClickUp: ${res.status} ${t}`);
  }
  return { ok: true };
}

export async function upload({ summary, config, task, reason, logs, memory, timestamp }) {
  const name = (task ? `Setu run: ${task}` : "Setu automation run").slice(0, 250);
  const description = summary || formatSummary({ task, logs, reason, memory, timestamp });
  const res = await fetch(`${BASE}/list/${config.listId}/task`, {
    method: "POST",
    headers: {
      "authorization": config.token,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      name,
      markdown_description: description.slice(0, 8000)
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`ClickUp upload failed: ${data?.err || data?.ECODE || res.status}`);
  }
  return { url: data?.url || null };
}
