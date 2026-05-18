// Plain-steps DSL parser — no LLM required.
//
// Step object shape matches the existing automation step format used by
// executeAutomationStep / executeAutomationPlan in service-worker.js:
//   { action, target, url, text, ms, tabId, tabIndex, tabTitle, tabUrl,
//     selector, selectors, label, storeAs, from, x, y }
//
// Supported syntax (one step per line; blank lines and # / // comments ignored):
//
//   TAB CONTROL
//   open new tab [<url>]
//   close tab
//   switch to tab 2            (1-based index)
//   switch to tab "Gmail"      (by title — partial match)
//   switch to tab with url google.com
//   use existing tab           (no-op, stays on current tab)
//
//   NAVIGATION
//   go to https://example.com
//   navigate to example.com
//
//   CLICKING
//   click Login
//   click on "Sign in"
//   click at 450 300           (pixel coords — Sikuli-style)
//
//   TYPING
//   type john@example.com into email
//   fill password with hunter2
//   enter john@example.com in username
//
//   WAITING
//   wait 2s / wait 500ms / wait 2 seconds
//   wait for idle / wait for page to load
//
//   SCROLLING
//   scroll down [400]
//   scroll up [400]
//   scroll to top / scroll to bottom
//   scroll to "Next" button
//
//   DATA
//   extract from price         store as price
//   get text from body         as pageText
//   screenshot
//
//   MEMORY
//   note "order complete"      as orderDone
//   remember {{memory.price}}  as savedPrice

// --- helpers ----------------------------------------------------------------

function unquote(s) {
  s = (s || "").trim();
  if (s.length >= 2) {
    const f = s[0], l = s[s.length - 1];
    if ((f === '"' && l === '"') || (f === "'" && l === "'")) return s.slice(1, -1);
  }
  return s;
}

function parseDurationMs(s) {
  s = (s || "").trim();
  const m = s.match(/^(\d+(?:\.\d+)?)\s*(ms|milliseconds?|s|seconds?|sec)?$/i);
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = (m[2] || "ms").toLowerCase();
  return unit.startsWith("s") ? Math.round(n * 1000) : Math.round(n);
}

function stripStoreAs(s) {
  const m = s.match(/\s+(?:store\s+as|as)\s+([^\s]+)\s*$/i);
  if (!m) return { text: s.trim(), storeAs: null };
  return { text: s.slice(0, m.index).trim(), storeAs: m[1] };
}

// --- single-line parser -----------------------------------------------------

export function parseOneLine(raw) {
  const line = raw.trim();
  if (!line || line.startsWith("#") || line.startsWith("//")) return null;

  // collapse inner whitespace for matching but keep original for values
  const s = line.replace(/\s+/g, " ").trim();
  let m;

  // ── use existing tab (no-op) ──────────────────────────────────────────────
  if (/^use\s+(?:the\s+)?(?:current|existing|active)\s+tab\b/i.test(s)) {
    return { action: "noop", label: "use existing tab" };
  }

  // ── open new tab [url] ────────────────────────────────────────────────────
  if (/^(?:open\s+(?:a\s+)?new\s+tab|new\s+tab|open\s+tab)\b/i.test(s)) {
    const rest = unquote(s.replace(/^(?:open\s+(?:a\s+)?new\s+tab|new\s+tab|open\s+tab)\s*/i, "").trim());
    const url = rest && (rest.startsWith("http") || rest.includes(".")) ? (rest.startsWith("http") ? rest : `https://${rest}`) : "";
    return { action: "new_tab", url, label: url ? `open tab ${url}` : "open new tab" };
  }

  // ── close tab [tabId] ─────────────────────────────────────────────────────
  if (/^close\s+(?:current\s+|this\s+|the\s+)?tab\b/i.test(s)) {
    const rest = s.replace(/^close\s+(?:current\s+|this\s+|the\s+)?tab\s*/i, "").trim();
    const tabId = rest ? (parseInt(rest, 10) || 0) : 0;
    return { action: "close_tab", ...(tabId ? { tabId } : {}), label: "close tab" };
  }

  // ── switch / use / focus tab ─────────────────────────────────────────────
  if (/^(?:switch\s+(?:to\s+)?tab|use\s+tab|focus\s+tab)\b/i.test(s)) {
    const rest = s.replace(/^(?:switch\s+(?:to\s+)?tab|use\s+tab|focus\s+tab)\s*/i, "").trim();
    const unq = unquote(rest);

    // by url: "switch to tab with url ..."
    m = unq.match(/^with\s+url\s+(.+)$/i);
    if (m) {
      const tabUrl = unquote(m[1].trim());
      return { action: "switch_tab", tabUrl, label: `switch to tab with url "${tabUrl}"` };
    }
    // by title: "switch to tab with title ..." or "switch to tab 'Gmail'"
    m = unq.match(/^(?:with\s+title\s+|with\s+name\s+)?(.+)$/i);
    const asNum = parseInt(unq.replace(/^#/, ""), 10);
    if (!isNaN(asNum)) {
      return { action: "switch_tab", tabIndex: asNum, label: `switch to tab ${asNum}` };
    }
    if (m && m[1]) {
      const tabTitle = unquote(m[1].trim());
      return { action: "switch_tab", tabTitle, label: `switch to tab "${tabTitle}"` };
    }
    return null;
  }

  // ── navigate ──────────────────────────────────────────────────────────────
  if (/^(?:go\s+to|navigate(?:\s+to)?|open|visit)\s+\S/i.test(s)) {
    let rest = unquote(s.replace(/^(?:go\s+to|navigate(?:\s+to)?|open|visit)\s+/i, "").trim());
    if (rest && !rest.startsWith("http")) rest = `https://${rest}`;
    return { action: "navigate", url: rest, label: `go to ${rest}` };
  }

  // ── click at x y (Sikuli-style coordinate click) ─────────────────────────
  m = s.match(/^click\s+at\s+(\d+)[,\s]+(\d+)\s*$/i);
  if (m) {
    return { action: "click_at", x: parseInt(m[1], 10), y: parseInt(m[2], 10), label: `click at (${m[1]}, ${m[2]})` };
  }
  m = s.match(/^click\s+coord(?:inate)?s?\s+(\d+)[,\s]+(\d+)\s*$/i);
  if (m) {
    return { action: "click_at", x: parseInt(m[1], 10), y: parseInt(m[2], 10), label: `click at (${m[1]}, ${m[2]})` };
  }

  // ── click [on] <target> ───────────────────────────────────────────────────
  if (/^(?:click(?:\s+on)?|tap|press)\s+\S/i.test(s)) {
    const target = unquote(s.replace(/^(?:click(?:\s+on)?|tap|press)\s+/i, "").trim());
    return { action: "click", target, label: `click "${target}"` };
  }

  // ── fill <target> with <text> ─────────────────────────────────────────────
  m = s.match(/^fill\s+(.+?)\s+with\s+(.+)$/i);
  if (m) {
    const target = unquote(m[1].trim());
    const { text, storeAs } = stripStoreAs(unquote(m[2].trim()));
    return { action: "type", target, text, ...(storeAs ? { storeAs } : {}), label: `fill "${target}" with "${text}"` };
  }

  // ── type <text> [into/in <target>] ────────────────────────────────────────
  m = s.match(/^(?:type|enter|input)\s+(.+?)\s+(?:into?|in)\s+(.+)$/i);
  if (m) {
    const text = unquote(m[1].trim());
    const target = unquote(m[2].trim());
    return { action: "type", text, target, label: `type "${text}" into "${target}"` };
  }
  m = s.match(/^(?:type|enter|input)\s+(.+)$/i);
  if (m) {
    const text = unquote(m[1].trim());
    return { action: "type", text, label: `type "${text}"` };
  }

  // ── wait for idle/loaded ──────────────────────────────────────────────────
  if (/^(?:wait|pause)\s+(?:for\s+)?(?:idle|page|load(?:ed)?|complete)\b/i.test(s)) {
    return { action: "wait", target: "idle", label: "wait for page to load" };
  }

  // ── wait <duration> ───────────────────────────────────────────────────────
  m = s.match(/^(?:wait|pause|sleep)\s+(.+)$/i);
  if (m) {
    const ms = parseDurationMs(m[1].trim());
    if (ms !== null) return { action: "wait", ms, label: `wait ${m[1].trim()}` };
  }

  // ── screenshot ────────────────────────────────────────────────────────────
  if (/^(?:take\s+|capture\s+)?screenshot\b/i.test(s)) {
    return { action: "screenshot", label: "screenshot" };
  }

  // ── scroll to top / bottom ────────────────────────────────────────────────
  if (/^scroll\s+to\s+top\b/i.test(s)) return { action: "scroll", text: "top", label: "scroll to top" };
  if (/^scroll\s+to\s+bottom\b/i.test(s)) return { action: "scroll", text: "bottom", label: "scroll to bottom" };

  // ── scroll up/down [px] ───────────────────────────────────────────────────
  m = s.match(/^scroll\s+(up|down)\s*(\d+)?\s*(?:px)?$/i);
  if (m) {
    const dir = m[1].toLowerCase();
    const ms = m[2] ? parseInt(m[2], 10) : 600;
    return { action: "scroll", text: dir, ms, label: `scroll ${dir}${m[2] ? ` ${m[2]}px` : ""}` };
  }
  if (/^scroll\s+(up|down)\b/i.test(s)) {
    const dir = /up/i.test(s) ? "up" : "down";
    return { action: "scroll", text: dir, label: `scroll ${dir}` };
  }

  // ── scroll to <element target> ────────────────────────────────────────────
  m = s.match(/^scroll\s+to\s+(.+)$/i);
  if (m) {
    const target = unquote(m[1].trim());
    return { action: "scroll", target, label: `scroll to "${target}"` };
  }

  // ── extract / get text ────────────────────────────────────────────────────
  m = s.match(/^(?:extract|get\s+text|grab|read)\s+(.+)$/i);
  if (m) {
    const { text: afterStore, storeAs } = stripStoreAs(m[1].trim());
    const fromMatch = afterStore.match(/^(?:from\s+)?(.+)$/i);
    const target = fromMatch ? unquote(fromMatch[1].trim()) : "";
    return {
      action: "extract",
      ...(target ? { target } : {}),
      ...(storeAs ? { storeAs } : {}),
      label: target ? `extract from "${target}"` : "extract page text"
    };
  }

  // ── note / remember ───────────────────────────────────────────────────────
  m = s.match(/^(?:note|remember|store|save)\s+(.+)$/i);
  if (m) {
    const { text, storeAs } = stripStoreAs(m[1].trim());
    return {
      action: "note",
      text: unquote(text),
      ...(storeAs ? { storeAs } : {}),
      label: `note "${unquote(text).slice(0, 50)}"`
    };
  }

  // unrecognised
  return null;
}

// Parse a multi-line steps text into an array of step objects.
export function parseStepsText(text) {
  return (text || "")
    .split(/\r?\n/)
    .map(parseOneLine)
    .filter(Boolean)
    .filter((s) => s.action !== "noop");
}

// Return an array of { line, text, reason } for lines that could not be parsed.
export function validateStepsText(text) {
  const errors = [];
  (text || "").split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) return;
    const parsed = parseOneLine(raw);
    if (!parsed) errors.push({ line: i + 1, text: line, reason: "unrecognized step" });
  });
  return errors;
}
