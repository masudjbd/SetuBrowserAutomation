export const CLAUDE_CURATED = [
  "claude-opus-4-7",
  "claude-opus-4-6",
  "claude-sonnet-4-6",
  "claude-haiku-4-5-20251001",
  "claude-opus-4-1",
  "claude-sonnet-4",
  "claude-3-7-sonnet-latest",
  "claude-3-5-sonnet-latest",
  "claude-3-5-haiku-latest",
  "claude-3-opus-latest"
];

export const OPENAI_CURATED = [
  "gpt-5",
  "gpt-5-mini",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4o",
  "gpt-4o-mini",
  "o4-mini",
  "o3",
  "o3-mini",
  "o1",
  "o1-mini"
];

export const LOCAL_LLM_CURATED = [
  "llama3.2",
  "llama3.1",
  "llama3",
  "mistral",
  "mistral-nemo",
  "gemma2",
  "gemma3",
  "qwen2.5",
  "qwen2.5-coder",
  "phi4",
  "phi3",
  "deepseek-r1",
  "deepseek-coder-v2",
  "codellama",
  "llava",
  "moondream"
];

export function prettifyModelName(id) {
  if (!id) return "";
  const s = String(id).trim();
  let m = s.match(/^claude-(opus|sonnet|haiku)-(\d+)-(\d+)(?:-\d+)?$/i);
  if (m) {
    const tier = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
    return `Claude ${tier} ${m[2]}.${m[3]}`;
  }
  m = s.match(/^claude-(\d+)-(\d+)-(opus|sonnet|haiku)-(.+)$/i);
  if (m) {
    const tier = m[3][0].toUpperCase() + m[3].slice(1).toLowerCase();
    const tag = /^latest$/i.test(m[4]) ? "" : ` ${m[4]}`;
    return `Claude ${tier} ${m[1]}.${m[2]}${tag}`;
  }
  m = s.match(/^claude-(\d+)-(opus|sonnet|haiku)-(.+)$/i);
  if (m) {
    const tier = m[2][0].toUpperCase() + m[2].slice(1).toLowerCase();
    const tag = /^latest$/i.test(m[3]) ? "" : ` ${m[3]}`;
    return `Claude ${tier} ${m[1]}${tag}`;
  }
  m = s.match(/^gpt-([\w.]+?)(?:-(mini|turbo|nano))?$/i);
  if (m) {
    const base = m[1].replace(/-/g, " ");
    const suffix = m[2] ? ` ${m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()}` : "";
    return `GPT-${base}${suffix}`;
  }
  m = s.match(/^o(\d+)(?:-(mini|pro))?$/i);
  if (m) {
    const suffix = m[2] ? ` ${m[2][0].toUpperCase() + m[2].slice(1).toLowerCase()}` : "";
    return `o${m[1]}${suffix}`;
  }
  return s;
}

export function providerForModel(id) {
  if (!id) return "anthropic";
  const s = String(id).toLowerCase();
  if (s.startsWith("claude")) return "anthropic";
  if (s.startsWith("gpt") || /^o\d/.test(s)) return "openai";
  return "anthropic";
}
