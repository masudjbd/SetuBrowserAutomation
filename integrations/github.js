// GitHub integration — fine-grained PAT + owner + repo.
// https://docs.github.com/en/rest/issues/issues#create-an-issue
// v1 limitation: GitHub issue body doesn't render data-URL images. The body
// notes that N screenshots were captured; a v2 could POST them to a gist
// and embed gist image URLs.

import { formatSummaryShort } from "../setu-integrations.js";

const BASE = "https://api.github.com";

export async function connect(config) {
  const pat = (config?.pat || "").trim();
  const owner = (config?.owner || "").trim();
  const repo = (config?.repo || "").trim();
  if (!pat) throw new Error("GitHub personal access token is required.");
  if (!owner) throw new Error("Owner (user or org) is required.");
  if (!repo) throw new Error("Repository name is required.");
  return { pat, owner, repo };
}

export async function test(config) {
  const response = await fetch(
    `${BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}`,
    {
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${config.pat}`,
        "x-github-api-version": "2022-11-28"
      }
    }
  );
  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(`GitHub rejected credentials (${response.status})${text ? `: ${text.slice(0, 160)}` : ""}`);
  }
  return { ok: true };
}

export async function upload({ summary, screenshots = [], config, task, reason, logs }) {
  const title = `Setu run: ${task || "automation"}${reason ? ` — ${reason}` : ""}`.slice(0, 250);
  let body = summary || formatSummaryShort({ task, reason, logs });
  if (screenshots.length) {
    body += `\n\n_${screenshots.length} screenshot${screenshots.length === 1 ? "" : "s"} captured in the extension but not attached — GitHub issue bodies don't render data-URL images._`;
  }

  const response = await fetch(
    `${BASE}/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}/issues`,
    {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${config.pat}`,
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json"
      },
      body: JSON.stringify({ title, body, labels: ["setu-automation"] })
    }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data?.html_url) {
    throw new Error(data?.message || `GitHub issue create failed (${response.status}).`);
  }
  return { url: data.html_url };
}
