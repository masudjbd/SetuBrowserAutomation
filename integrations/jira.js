// Jira Cloud integration — email + API token + site + project key.
// https://developer.atlassian.com/cloud/jira/platform/rest/v3/
// Basic auth: base64(email:api_token)
// POST /rest/api/3/issue to create, POST /rest/api/3/issue/:key/attachments
// to attach screenshots (requires X-Atlassian-Token: no-check).

import { screenshotsToBlobs, formatSummaryShort } from "../setu-integrations.js";

function normalizeSite(raw) {
  let site = String(raw || "").trim();
  if (!site) return "";
  // Strip surrounding quotes/angle brackets people sometimes paste in.
  site = site.replace(/^[<"'\s]+|[>"'\s]+$/g, "");
  // Drop any scheme the user pasted; we'll force https below.
  site = site.replace(/^[a-z]+:\/\//i, "");
  // Drop any path/query/fragment — we only want the host.
  site = site.split(/[\/?#]/, 1)[0];
  site = site.toLowerCase();
  if (!site) return "";
  if (!/\.atlassian\.net$/i.test(site)) {
    throw new Error(
      `Jira site must be on atlassian.net (got "${site}"). Use the form "yourteam.atlassian.net".`
    );
  }
  return `https://${site}`;
}

function basicAuth(email, token) {
  return "Basic " + btoa(`${email}:${token}`);
}

/**
 * Convert markdown-ish plain text into Atlassian Document Format (ADF).
 * Minimal: one paragraph per line. Keeps formatting simple & safe.
 */
function toADF(text) {
  const lines = String(text || "").split(/\n/);
  return {
    type: "doc",
    version: 1,
    content: lines
      .filter((l) => l.length)
      .map((l) => ({
        type: "paragraph",
        content: [{ type: "text", text: l }]
      }))
  };
}

export async function connect(config) {
  const email = (config?.email || "").trim();
  const apiToken = (config?.apiToken || "").trim();
  const site = normalizeSite(config?.site);
  const projectKey = (config?.projectKey || "").trim().toUpperCase();
  if (!email) throw new Error("Atlassian account email is required.");
  if (!apiToken) throw new Error("Jira API token is required.");
  if (!site) throw new Error('Jira site is required (e.g. "yourteam.atlassian.net").');
  if (!projectKey) throw new Error("Jira project key is required (e.g. QA).");
  return { email, apiToken, site, projectKey };
}

export async function test(config) {
  const url = `${normalizeSite(config.site)}/rest/api/3/project/${encodeURIComponent(config.projectKey)}`;
  const response = await fetch(url, {
    headers: {
      accept: "application/json",
      authorization: basicAuth(config.email, config.apiToken)
    }
  });
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`Jira rejected credentials (${response.status})${text ? `: ${text.slice(0, 160)}` : ""}`);
  }
  return { ok: true };
}

function singleLine(s) {
  // Jira issue summary cannot contain newlines or tabs; collapse all whitespace.
  return String(s || "").replace(/\s+/g, " ").trim();
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const site = normalizeSite(config.site);
  const auth = basicAuth(config.email, config.apiToken);
  const rawTitle = `Setu run: ${task || "automation"}${reason ? ` — ${reason}` : ""}`;
  const title = singleLine(rawTitle).slice(0, 250);
  const body = summary || formatSummaryShort({ task, reason, logs });

  const createResponse = await fetch(`${site}/rest/api/3/issue`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      authorization: auth
    },
    body: JSON.stringify({
      fields: {
        project: { key: config.projectKey },
        summary: title,
        description: toADF(body),
        issuetype: { name: "Task" }
      }
    })
  });
  const created = await createResponse.json().catch(() => ({}));
  if (!createResponse.ok || !created?.key) {
    throw new Error(
      created?.errorMessages?.[0] ||
        created?.errors?.summary ||
        `Jira issue create failed (${createResponse.status}).`
    );
  }

  const issueKey = created.key;
  for (const file of screenshotsToBlobs(screenshots)) {
    const form = new FormData();
    form.append("file", file.blob, file.name);
    await fetch(`${site}/rest/api/3/issue/${issueKey}/attachments`, {
      method: "POST",
      headers: {
        authorization: auth,
        "X-Atlassian-Token": "no-check"
      },
      body: form
    }).catch(() => null);
  }

  return { url: `${site}/browse/${issueKey}` };
}
