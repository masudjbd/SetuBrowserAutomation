// Trello integration — API key + token + list id.
// https://developer.atlassian.com/cloud/trello/rest/
// POST /1/cards to create a card, then POST /1/cards/:id/attachments per screenshot.

import { screenshotsToBlobs, formatSummaryShort } from "../setu-integrations.js";

const BASE = "https://api.trello.com/1";

export async function connect(config) {
  const apiKey = (config?.apiKey || "").trim();
  const token = (config?.token || "").trim();
  const listId = (config?.listId || "").trim();
  if (!apiKey) throw new Error("Trello API key is required.");
  if (!token) throw new Error("Trello token is required.");
  if (!listId) throw new Error("Trello list ID is required.");
  return { apiKey, token, listId };
}

export async function test(config) {
  const url = `${BASE}/lists/${encodeURIComponent(config.listId)}?key=${config.apiKey}&token=${config.token}`;
  const response = await fetch(url);
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Trello rejected credentials (${response.status})${text ? `: ${text.slice(0, 160)}` : ""}`);
  }
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const title = `Setu run: ${task || "automation"}${reason ? ` — ${reason}` : ""}`.slice(0, 200);
  const desc = summary || formatSummaryShort({ task, reason, logs });

  const createUrl = `${BASE}/cards?key=${config.apiKey}&token=${config.token}`;
  const createResponse = await fetch(createUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ idList: config.listId, name: title, desc })
  });
  const card = await createResponse.json().catch(() => ({}));
  if (!createResponse.ok || !card?.id) {
    throw new Error(card?.message || `Trello card create failed (${createResponse.status}).`);
  }

  for (const file of screenshotsToBlobs(screenshots)) {
    const form = new FormData();
    form.append("file", file.blob, file.name);
    form.append("name", file.name);
    const attachUrl = `${BASE}/cards/${card.id}/attachments?key=${config.apiKey}&token=${config.token}`;
    // Best-effort: attachment failures don't fail the whole run.
    await fetch(attachUrl, { method: "POST", body: form }).catch(() => null);
  }

  return { url: card.shortUrl || card.url || null };
}
