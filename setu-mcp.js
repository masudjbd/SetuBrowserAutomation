// Minimal MCP (Model Context Protocol) client over HTTP/JSON-RPC.
//
// Speaks the "Streamable HTTP" transport: the client POSTs JSON-RPC 2.0
// requests to the server URL and reads a single JSON-RPC response back.
// Non-streaming (no SSE) — sufficient for request/response tool calls.
//
// This module is loaded only by the service worker. Stdio servers are not
// supported in-extension (the browser can't spawn processes); stdio configs
// are saved for a future desktop runner to consume.

const MCP_STORAGE_KEY = "mcpServers";
const PROTOCOL_VERSION = "2024-11-05";
const TOOL_CACHE_TTL_MS = 5 * 60 * 1000;

const toolsCache = new Map(); // serverId -> { at, tools }
const sessionIds = new Map(); // serverId -> session id from initialize

function rpcId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

async function rpc(server, method, params) {
  if (!server?.url) throw new Error("MCP server missing URL");
  const body = {
    jsonrpc: "2.0",
    id: rpcId(),
    method,
    params: params ?? {}
  };
  const headers = {
    "content-type": "application/json",
    "accept": "application/json, text/event-stream"
  };
  if (server.authHeader) headers["authorization"] = server.authHeader;
  const sid = sessionIds.get(server.id);
  if (sid) headers["mcp-session-id"] = sid;

  const res = await fetch(server.url, {
    method: "POST",
    headers,
    body: JSON.stringify(body)
  });
  const newSid = res.headers.get("mcp-session-id");
  if (newSid) sessionIds.set(server.id, newSid);

  const ct = res.headers.get("content-type") || "";
  let payload;
  if (ct.includes("application/json")) {
    payload = await res.json().catch(() => null);
  } else {
    // SSE response: take the first `data: {...}` line that looks like JSON-RPC.
    const text = await res.text();
    const match = text.match(/^data:\s*(\{[\s\S]*?\})\s*$/m);
    payload = match ? safeParse(match[1]) : null;
  }

  if (!res.ok) {
    const msg = payload?.error?.message || `HTTP ${res.status}`;
    throw new Error(`MCP ${method} failed: ${msg}`);
  }
  if (!payload) throw new Error(`MCP ${method} returned no JSON-RPC payload`);
  if (payload.error) {
    throw new Error(`MCP ${method} error: ${payload.error.message || JSON.stringify(payload.error)}`);
  }
  return payload.result;
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

async function initialize(server) {
  if (sessionIds.get(server.id)) return;
  try {
    await rpc(server, "initialize", {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: "Setu Browser Automation", version: "1.0.0" }
    });
    // The initialized notification is fire-and-forget and has no response id.
    await fetch(server.url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(server.authHeader ? { authorization: server.authHeader } : {}),
        ...(sessionIds.get(server.id) ? { "mcp-session-id": sessionIds.get(server.id) } : {})
      },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })
    }).catch(() => {});
  } catch (err) {
    // Some servers don't require initialize; continue and let tools/list fail if it's really broken.
    if (!/method not found/i.test(err.message)) throw err;
  }
}

export async function loadEnabledHttpServers() {
  const res = await chrome.storage.local.get([MCP_STORAGE_KEY]);
  const list = Array.isArray(res[MCP_STORAGE_KEY]) ? res[MCP_STORAGE_KEY] : [];
  return list.filter((s) => s && s.enabled && s.transport === "http" && typeof s.url === "string" && s.url.trim());
}

export async function listTools(server) {
  const cached = toolsCache.get(server.id);
  if (cached && Date.now() - cached.at < TOOL_CACHE_TTL_MS) return cached.tools;
  await initialize(server);
  const result = await rpc(server, "tools/list", {});
  const tools = Array.isArray(result?.tools) ? result.tools : [];
  toolsCache.set(server.id, { at: Date.now(), tools });
  return tools;
}

export async function callTool(server, name, args) {
  await initialize(server);
  const result = await rpc(server, "tools/call", { name, arguments: args || {} });
  return result;
}

export function invalidateCache(serverId) {
  if (serverId) toolsCache.delete(serverId);
  else toolsCache.clear();
}

/* ---------- Tool naming / schema translation ---------- */

function shortId(serverId) {
  const s = String(serverId || "").replace(/[^a-zA-Z0-9]/g, "");
  return s.slice(-8) || "srv";
}

export function namespacedName(server, toolName) {
  return `mcp_${shortId(server.id)}_${String(toolName).replace(/[^a-zA-Z0-9_]/g, "_")}`;
}

export function parseNamespacedName(name) {
  const m = String(name || "").match(/^mcp_([a-zA-Z0-9]+)_(.+)$/);
  return m ? { serverShortId: m[1], toolName: m[2] } : null;
}

function sanitizeSchema(schema) {
  // Anthropic/OpenAI both want a valid JSON schema object for tool input.
  // Fall back to an empty object schema if the server gave us something weird.
  if (schema && typeof schema === "object" && !Array.isArray(schema)) return schema;
  return { type: "object", properties: {} };
}

export async function buildToolCatalog() {
  const servers = await loadEnabledHttpServers();
  const catalog = []; // { server, tool, nsName }
  for (const server of servers) {
    try {
      const tools = await listTools(server);
      for (const tool of tools) {
        if (!tool?.name) continue;
        catalog.push({
          server,
          tool,
          nsName: namespacedName(server, tool.name)
        });
      }
    } catch (err) {
      // Skip this server but keep going — one bad server shouldn't kill chat.
      console.warn(`[setu-mcp] Failed to list tools for ${server.name}:`, err.message);
    }
  }
  return catalog;
}

export function toAnthropicTools(catalog) {
  return catalog.map(({ server, tool, nsName }) => ({
    name: nsName,
    description: [tool.description, `(via MCP server "${server.name}")`].filter(Boolean).join(" "),
    input_schema: sanitizeSchema(tool.inputSchema)
  }));
}

export function toOpenAITools(catalog) {
  return catalog.map(({ server, tool, nsName }) => ({
    type: "function",
    function: {
      name: nsName,
      description: [tool.description, `(via MCP server "${server.name}")`].filter(Boolean).join(" "),
      parameters: sanitizeSchema(tool.inputSchema)
    }
  }));
}

export function findCatalogEntry(catalog, nsName) {
  return catalog.find((c) => c.nsName === nsName) || null;
}

export function renderToolResult(result) {
  // MCP tools/call returns { content: [{type,text|...}], isError? }
  if (!result) return "";
  if (typeof result === "string") return result;
  const parts = Array.isArray(result.content) ? result.content : [];
  const text = parts
    .map((p) => {
      if (p?.type === "text" && typeof p.text === "string") return p.text;
      if (p?.type === "image" && p.data) return `[image ${p.mimeType || "binary"}]`;
      if (p?.type === "resource" && p.resource?.uri) return `[resource ${p.resource.uri}]`;
      return "";
    })
    .filter(Boolean)
    .join("\n");
  const prefix = result.isError ? "[MCP tool error] " : "";
  return prefix + (text || JSON.stringify(result));
}
