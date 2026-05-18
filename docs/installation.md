# Installation

Setu Browser Automation is not published on the Chrome Web Store. You load it directly from the source code as an **unpacked extension**. This works in Chrome, Chromium, Brave, Edge, and any other Chromium-based browser.

---

## Step 1 — Download the source

**Option A: Clone with git**
```bash
git clone git@github.com:masudjbd/SetuBrowserAutomation.git
```

**Option B: Download ZIP**
1. Go to the repository page on GitHub
2. Click **Code → Download ZIP**
3. Unzip the folder somewhere permanent (e.g. `~/extensions/SetuBrowserAutomation`)

> Do not move or delete the folder after loading — Chrome links to it directly. Moving it will break the extension.

---

## Step 2 — Enable Developer mode

### Chrome / Brave
1. Open a new tab and go to `chrome://extensions/`
2. Toggle **Developer mode** on (top-right corner)

### Microsoft Edge
1. Go to `edge://extensions/`
2. Toggle **Developer mode** on (left sidebar)

### Chromium
Same as Chrome: `chrome://extensions/` → enable **Developer mode**.

---

## Step 3 — Load the extension

1. Click **Load unpacked**
2. In the file picker, navigate to the folder you downloaded/cloned in Step 1
3. Select the folder (the one that contains `manifest.json`) and click **Open** / **Select Folder**

The extension will appear in your extensions list with the name **Setu Browser Automation**.

---

## Step 4 — Pin the extension

1. Click the puzzle-piece icon in the Chrome toolbar (top right)
2. Find **Setu Browser Automation** and click the pin icon

The Setu icon will now appear permanently in your toolbar.

---

## Step 5 — Open the side panel

Click the Setu icon in the toolbar. The side panel opens on the right side of the browser window.

If nothing happens, right-click the icon and select **Open side panel**.

---

## Step 6 — Configure a provider

You need at least one LLM provider API key to use Chat and Automation modes.

1. Click the **gear icon** in the side panel to open Settings
2. Go to the **Anthropic**, **OpenAI**, or **Local LLM** section
3. Paste your API key and select a default model
4. Click **Test connection**

See [../README.md#configuration](../README.md#configuration) for provider-specific setup details.

---

## Updating

When a new version is released:

1. Pull the latest code (or download and replace the folder):
   ```bash
   cd SetuBrowserAutomation
   git pull
   ```
2. Go to `chrome://extensions/`
3. Find Setu Browser Automation and click the **↺ refresh** icon

Your settings and chat history are stored in `chrome.storage.local` and will not be affected by updates.

---

## Troubleshooting

**The extension doesn't appear after loading**
- Make sure you selected the folder that contains `manifest.json`, not a parent folder
- Check for errors: on `chrome://extensions/`, click **Errors** under the extension name

**The side panel doesn't open**
- Try right-clicking the toolbar icon and selecting "Open side panel"
- Make sure you're on a normal web page (not `chrome://` pages, which block extensions)

**"Could not load extension" error**
- Verify Developer mode is enabled
- Make sure the folder path has no special characters or spaces

**Settings page is blank**
- Reload the extension on `chrome://extensions/` using the refresh icon

**API calls fail**
- Double-check your API key in Settings
- Use the **Test connection** button — it shows the exact error returned by the provider
- For local LLM, make sure your server is running before testing
