// Discord integration — channel webhook.
//
// Create a webhook in the target channel (Edit Channel > Integrations > Webhooks)
// and paste the URL. Screenshots can be uploaded as multipart attachments up to
// 8 MB total per message.

import { formatSummary, formatSummaryShort, screenshotsToBlobs } from "../setu-integrations.js";

const WEBHOOK_RE = /^https:\/\/(?:discord|discordapp)\.com\/api\/webhooks\/\d+\/[\w-]+$/i;

export async function connect(config) {
  const url = (config?.webhookUrl || "").trim();
  if (!WEBHOOK_RE.test(url)) {
    throw new Error("Enter a valid Discord webhook URL (https://discord.com/api/webhooks/...).");
  }
  return { webhookUrl: url };
}

export async function test(config) {
  await postJson(config.webhookUrl, {
    content: "✅ Setu Browser Automation connected. Automation run summaries will post here."
  });
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const short = formatSummaryShort({ task, reason, logs });
  const body = summary || short;
  const truncated = body.length > 1900 ? body.slice(0, 1900) + "\n…(truncated)" : body;
  const payload = {
    embeds: [{
      title: task ? `Setu run: ${task}`.slice(0, 250) : "Setu automation run",
      description: truncated,
      color: 0x0b87c0,
      footer: { text: "Setu Browser Automation" },
      timestamp: new Date().toISOString()
    }]
  };

  const blobs = screenshotsToBlobs(screenshots).slice(0, 8);
  if (!blobs.length) {
    await postJson(config.webhookUrl, payload);
    return { url: null };
  }
  const form = new FormData();
  form.append("payload_json", JSON.stringify(payload));
  blobs.forEach((b, i) => form.append(`files[${i}]`, b.blob, b.name));
  const res = await fetch(config.webhookUrl, { method: "POST", body: form });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Discord webhook returned ${res.status}${t ? `: ${t}` : ""}`);
  }
  return { url: null };
}

async function postJson(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Discord webhook returned ${res.status}${t ? `: ${t}` : ""}`);
  }
}
