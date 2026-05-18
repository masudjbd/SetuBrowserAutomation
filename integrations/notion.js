// Notion integration — creates a page in a target database.
//
// Requires an integration token (secret_…) from https://www.notion.so/my-integrations
// and the target database's ID. Share the database with the integration first or
// API calls will 404/403.

import { formatSummary, formatSummaryShort } from "../setu-integrations.js";

const NOTION_VERSION = "2022-06-28";
const BASE = "https://api.notion.com/v1";

export async function connect(config) {
  const token = (config?.token || "").trim();
  const databaseId = (config?.databaseId || "").trim().replace(/-/g, "");
  if (!token) throw new Error("Notion integration token is required.");
  if (!/^[a-f0-9]{32}$/i.test(databaseId)) {
    throw new Error("Enter a valid Notion database ID (32-char hex, with or without dashes).");
  }
  return { token, databaseId };
}

export async function test(config) {
  const res = await fetch(`${BASE}/databases/${config.databaseId}`, {
    headers: notionHeaders(config)
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Notion: ${res.status} ${t}`);
  }
  return { ok: true };
}

export async function upload({ summary, config, task, reason, logs, memory, timestamp }) {
  const title = task ? `Setu run: ${task}` : "Setu automation run";
  const body = summary || formatSummary({ task, logs, reason, memory, timestamp });
  const blocks = markdownToBlocks(body);

  const res = await fetch(`${BASE}/pages`, {
    method: "POST",
    headers: notionHeaders(config),
    body: JSON.stringify({
      parent: { database_id: config.databaseId },
      properties: {
        Name: { title: [{ text: { content: title.slice(0, 200) } }] }
      },
      children: blocks
    })
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Notion upload failed: ${data?.message || res.status}`);
  }
  return { url: data?.url || null };
}

function notionHeaders(config) {
  return {
    "authorization": `Bearer ${config.token}`,
    "notion-version": NOTION_VERSION,
    "content-type": "application/json"
  };
}

function markdownToBlocks(text) {
  // Minimal markdown → Notion blocks conversion. Good enough for summaries.
  const lines = String(text || "").split("\n");
  const blocks = [];
  for (const line of lines) {
    if (!line.trim()) { blocks.push(paragraph("")); continue; }
    const h1 = line.match(/^#\s+(.+)$/);
    const h2 = line.match(/^##\s+(.+)$/);
    const h3 = line.match(/^###\s+(.+)$/);
    const li = line.match(/^[-*]\s+(.+)$/);
    if (h1) blocks.push({ object: "block", type: "heading_1", heading_1: rich(h1[1]) });
    else if (h2) blocks.push({ object: "block", type: "heading_2", heading_2: rich(h2[1]) });
    else if (h3) blocks.push({ object: "block", type: "heading_3", heading_3: rich(h3[1]) });
    else if (li) blocks.push({ object: "block", type: "bulleted_list_item", bulleted_list_item: rich(li[1]) });
    else blocks.push(paragraph(line));
    if (blocks.length >= 95) break; // Notion caps children per request at 100.
  }
  return blocks;
}

function paragraph(content) {
  return { object: "block", type: "paragraph", paragraph: rich(content) };
}

function rich(content) {
  return { rich_text: [{ type: "text", text: { content: String(content).slice(0, 2000) } }] };
}
