// Linear integration — creates an issue via GraphQL.
//
// Requires a personal API key (lin_api_…) from Linear > Settings > API and the
// target team ID or team key (e.g. "ENG").

import { formatSummary, formatSummaryShort } from "../setu-integrations.js";

const ENDPOINT = "https://api.linear.app/graphql";

export async function connect(config) {
  const apiKey = (config?.apiKey || "").trim();
  const teamKey = (config?.teamKey || "").trim().toUpperCase();
  if (!apiKey) throw new Error("Linear API key is required.");
  if (!teamKey) throw new Error("Linear team key (e.g. ENG) is required.");
  return { apiKey, teamKey };
}

export async function test(config) {
  const data = await gql(config, {
    query: `query($key: String!) { team(id: $key) { id name key } }`,
    variables: { key: config.teamKey }
  });
  // The `team(id:)` accepts team key too in Linear's API. If empty, try a broader lookup.
  if (!data?.team) {
    const fallback = await gql(config, {
      query: `query { teams(first: 50) { nodes { id key name } } }`
    });
    const match = (fallback?.teams?.nodes || []).find((t) => t.key === config.teamKey);
    if (!match) throw new Error(`Linear: team "${config.teamKey}" not found for this API key.`);
  }
  return { ok: true };
}

export async function upload({ summary, config, task, reason, logs, memory, timestamp }) {
  const title = task ? `Setu run: ${task}` : "Setu automation run";
  const description = summary || formatSummary({ task, logs, reason, memory, timestamp });
  const teamId = await resolveTeamId(config);
  const data = await gql(config, {
    query: `mutation($input: IssueCreateInput!) {
      issueCreate(input: $input) { success issue { id url identifier } }
    }`,
    variables: {
      input: {
        teamId,
        title: title.slice(0, 250),
        description: description.slice(0, 10000)
      }
    }
  });
  if (!data?.issueCreate?.success) throw new Error("Linear: issueCreate returned failure.");
  return { url: data.issueCreate.issue?.url || null };
}

async function resolveTeamId(config) {
  const data = await gql(config, {
    query: `query { teams(first: 50) { nodes { id key } } }`
  });
  const match = (data?.teams?.nodes || []).find((t) => t.key === config.teamKey);
  if (!match) throw new Error(`Linear: team "${config.teamKey}" not found.`);
  return match.id;
}

async function gql(config, body) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "authorization": config.apiKey
    },
    body: JSON.stringify(body)
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.errors) {
    const msg = json.errors?.[0]?.message || `HTTP ${res.status}`;
    throw new Error(`Linear: ${msg}`);
  }
  return json.data;
}
