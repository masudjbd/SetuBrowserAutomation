// Asana integration — personal access token + project id.
// https://developers.asana.com/docs
// POST /tasks to create, POST /tasks/:gid/attachments per screenshot.

import { screenshotsToBlobs, formatSummaryShort } from "../setu-integrations.js";

const BASE = "https://app.asana.com/api/1.0";

export async function connect(config) {
  const pat = (config?.pat || "").trim();
  const projectId = (config?.projectId || "").trim();
  if (!pat) throw new Error("Asana personal access token is required.");
  if (!projectId) throw new Error("Asana project ID is required.");
  return { pat, projectId };
}

export async function test(config) {
  const response = await fetch(`${BASE}/projects/${encodeURIComponent(config.projectId)}`, {
    headers: { authorization: `Bearer ${config.pat}` }
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Asana rejected credentials (${response.status})${text ? `: ${text.slice(0, 160)}` : ""}`);
  }
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const title = `Setu run: ${task || "automation"}${reason ? ` — ${reason}` : ""}`.slice(0, 280);
  const notes = summary || formatSummaryShort({ task, reason, logs });

  const createResponse = await fetch(`${BASE}/tasks`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.pat}`
    },
    body: JSON.stringify({
      data: {
        name: title,
        notes,
        projects: [config.projectId]
      }
    })
  });
  const created = await createResponse.json().catch(() => ({}));
  if (!createResponse.ok || !created?.data?.gid) {
    throw new Error(created?.errors?.[0]?.message || `Asana task create failed (${createResponse.status}).`);
  }

  const gid = created.data.gid;
  for (const file of screenshotsToBlobs(screenshots)) {
    const form = new FormData();
    form.append("parent", gid);
    form.append("file", file.blob, file.name);
    await fetch(`${BASE}/attachments`, {
      method: "POST",
      headers: { authorization: `Bearer ${config.pat}` },
      body: form
    }).catch(() => null);
  }

  return { url: created.data.permalink_url || null };
}
