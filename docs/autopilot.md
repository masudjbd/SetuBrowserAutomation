# Autopilot

Autopilot runs a task completely autonomously. You describe what you want done; the AI observes the browser, plans actions, executes them, and loops until the task is complete.

---

## How it works

Each iteration of the loop:

1. **Capture page context** — the current page URL, title, list of clickable elements, input fields with labels and values, iframes, and a text snippet are collected
2. **Take a screenshot** — attached as an image to the LLM prompt so the AI can see the visual state
3. **Call the LLM** — the task prompt, page context, accumulated memory, and recent step log are sent to the configured provider (Claude, GPT, or local LLM)
4. **Parse the plan** — the LLM returns a JSON object: `{"steps": [...]}` for actions to take, or `{"done": true, "reason": "..."}` when complete
5. **Execute steps** — each step is injected into the page via `chrome.scripting.executeScript` and run as a content script
6. **Update memory** — any `extract` steps with `storeAs` save their result into the memory map
7. **Repeat** — the updated page state feeds back into the next iteration

---

## Step execution

Steps are executed by a content script injected into the active tab. The script resolves elements using two strategies in priority order:

**1. `selectors[]` — CSS / XPath / `:has-text()`**

The most reliable path. Each entry is tried in order:

```json
{
  "action": "click",
  "selectors": [
    "[data-testid='submit-btn']",
    "button[type='submit']",
    "button:has-text('Sign in')"
  ],
  "target": "Sign in"
}
```

Supported selector formats:
- CSS: `#id`, `.class`, `[aria-label*="..."]`, `input[type="email"]`, `[name="q"]`
- Text match: `button:has-text("Submit")`, `a:has-text("Next")`
- XPath: `//button[contains(text(),'Login')]`
- Attribute substring: `[placeholder*="search" i]`

**2. `target` — plain-English fuzzy match**

Fallback when selectors are absent or all fail. The runtime scores every candidate element on the page by how well its visible text, `aria-label`, `placeholder`, `title`, or `value` matches the target string.

```json
{"action": "click", "target": "Data safety"}
```

---

## Memory

Use `extract` + `storeAs` to save a value, then reference it in any later step with `{{memory.KEY}}`:

```json
[
  {"action": "extract", "target": "Total price", "storeAs": "price"},
  {"action": "type",    "target": "Notes",       "text": "Total was {{memory.price}}"}
]
```

The `note` action stores a value directly without touching the DOM:

```json
{"action": "note", "storeAs": "status", "text": "Order submitted"}
```

---

## Safety limits

| Limit | Default | Behaviour when hit |
|---|---|---|
| `AUTOPILOT_MAX_ITERATIONS` | 100 | Run aborts, final status shown |
| `AUTOPILOT_STUCK_THRESHOLD` | 6 | Run aborts with "stuck" message |
| `AUTOPILOT_PLAN_RETRY_LIMIT` | 5 | Iteration retried then skipped |
| `AUTOPILOT_NO_STEPS_LIMIT` | 3 | Run aborts if LLM keeps returning empty plans |

**Stuck detection**: the loop counts consecutive iterations where no real browser action was executed (only notes or skipped steps). If this exceeds `AUTOPILOT_STUCK_THRESHOLD`, the run stops.

**Premature done rejection**: if the LLM emits `{"done": true}` but the most recent steps were all skipped or notes, the runtime rejects it and forces another iteration.

---

## Blockers

Some actions cannot be automated from a browser extension:

- OS file pickers (`<input type="file">`)
- OS print dialogs
- Camera / microphone permission prompts
- Native Save-As dialogs
- 2FA prompts that require a physical device

When the AI hits a true blocker, it emits `{"done": true, "reason": "..."}` with a description of what stopped it.

---

## Enabling autopilot

1. Select **Automation** mode in the side panel
2. Check the **Autopilot** checkbox
3. Type your task and press Send

A red animated border appears on the side panel while autopilot is armed as a visual warning that autonomous execution is active.

---

## Tips

- **Be specific** in your prompt. "Go to my GitHub repo masudjbd/MyProject, open the Issues tab, and create a new issue titled 'Bug: login fails on mobile'" works better than "create a GitHub issue".
- **Use memory** for multi-step tasks that span pages: `extract the order number and save it, then navigate to the support page and fill it in`.
- **Autopilot handles navigation automatically** — if the task requires going to a different site, just describe it and the AI will navigate there.
- **File uploads are not automatable** — if your task involves uploading a local file, use the Share integrations after the run instead.
