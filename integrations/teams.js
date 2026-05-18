// Microsoft Teams integration — incoming webhook (MessageCard / Adaptive Card).
//
// Teams "Incoming Webhook" connector: add one to a channel and paste the URL.
// Screenshots aren't supported via this transport (Teams webhooks don't accept
// file uploads); they're referenced by count.

import { formatSummary, formatSummaryShort } from "../setu-integrations.js";

const WEBHOOK_RE = /^https:\/\/([\w-]+\.)?webhook\.office\.com\/webhookb2\/[^\s]+$/i;

export async function connect(config) {
  const url = (config?.webhookUrl || "").trim();
  if (!WEBHOOK_RE.test(url)) {
    throw new Error("Enter a valid Teams incoming webhook URL (https://*.webhook.office.com/webhookb2/...).");
  }
  return { webhookUrl: url };
}

export async function test(config) {
  await post(config.webhookUrl, {
    text: "Setu Browser Automation connected. You'll receive automation run summaries in this channel."
  });
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const short = formatSummaryShort({ task, reason, logs });
  const body = summary || short;
  const truncated = body.length > 3500 ? body.slice(0, 3500) + "\n\n_(truncated)_" : body;
  const screenshotCount = screenshots.length;
  const payload = {
    "@type": "MessageCard",
    "@context": "https://schema.org/extensions",
    summary: short.slice(0, 250),
    themeColor: "0B87C0",
    title: task ? `Setu run: ${task}`.slice(0, 250) : "Setu automation run",
    text: truncated,
    sections: screenshotCount
      ? [{ text: `📎 ${screenshotCount} screenshot${screenshotCount === 1 ? "" : "s"} captured (not attached — Teams webhooks don't support files).` }]
      : undefined
  };
  await post(config.webhookUrl, payload);
  return { url: null };
}

async function post(url, payload) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    const t = await res.text().catch(() => "");
    throw new Error(`Teams webhook returned ${res.status}${t ? `: ${t}` : ""}`);
  }
}
