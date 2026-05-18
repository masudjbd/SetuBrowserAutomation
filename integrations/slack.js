// Slack integration — incoming webhook.
//
// v1 limitation: incoming webhooks don't support file uploads, so we post a
// text message only. The full markdown summary goes in the message body;
// screenshots are mentioned by count and skipped. To support images, a future
// v2 would switch to a bot token + files.uploadV2.

import { formatSummaryShort } from "../setu-integrations.js";

const WEBHOOK_RE = /^https:\/\/hooks\.slack\.com\/services\/[A-Z0-9/]+$/;

export async function connect(config) {
  const url = (config?.webhookUrl || "").trim();
  if (!WEBHOOK_RE.test(url)) {
    throw new Error("Enter a valid Slack incoming webhook URL (https://hooks.slack.com/services/...).");
  }
  return { webhookUrl: url };
}

export async function test(config) {
  await post(config.webhookUrl, {
    text: "✅ Setu Browser Automation connected. You'll receive automation run summaries here."
  });
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const short = formatSummaryShort({ task, reason, logs });
  const body = summary || short;
  const screenshotCount = screenshots.length;
  const payload = {
    text: short,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: short } },
      { type: "divider" },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: body.length > 2800 ? body.slice(0, 2800) + "\n\n_(truncated)_" : body
        }
      },
      ...(screenshotCount
        ? [{
            type: "context",
            elements: [{ type: "mrkdwn", text: `📎 ${screenshotCount} screenshot${screenshotCount === 1 ? "" : "s"} captured (not attached — webhooks don't support files).` }]
          }]
        : [])
    ]
  };
  await post(config.webhookUrl, payload);
  return { url: null };
}

async function post(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Slack webhook returned ${response.status}${text ? `: ${text}` : ""}`);
  }
}
