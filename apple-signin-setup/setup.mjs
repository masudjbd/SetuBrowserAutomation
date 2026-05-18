import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PROFILE_DIR = path.join(__dirname, ".profile");
const DOWNLOAD_DIR = path.join(__dirname, "downloads");
const SCREENSHOT_DIR = path.join(__dirname, "screenshots");
const STATE_FILE = path.join(__dirname, "state.json");
const CONFIG_FILE = path.join(__dirname, "config.json");

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith("--")));
const positional = args.filter((a) => !a.startsWith("--"));
const INTERACTIVE = flags.has("--interactive");
const HEADLESS = flags.has("--headless");

const ALL_STEPS = ["app-id", "services-id", "key", "team-id", "summary"];
const STEPS = positional.length ? positional : ALL_STEPS;

for (const s of STEPS) {
  if (!ALL_STEPS.includes(s)) {
    console.error(`unknown step: ${s}`);
    console.error(`valid: ${ALL_STEPS.join(", ")}`);
    process.exit(1);
  }
}

await fs.mkdir(PROFILE_DIR, { recursive: true });
await fs.mkdir(DOWNLOAD_DIR, { recursive: true });
await fs.mkdir(SCREENSHOT_DIR, { recursive: true });

const config = JSON.parse(await fs.readFile(CONFIG_FILE, "utf8"));
const state = await loadState();

async function loadState() {
  try {
    return JSON.parse(await fs.readFile(STATE_FILE, "utf8"));
  } catch {
    return {};
  }
}

async function saveState(patch) {
  Object.assign(state, patch);
  await fs.writeFile(STATE_FILE, JSON.stringify(state, null, 2));
}

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, res));
const pause = async (msg) => {
  console.log(`\n[pause] ${msg}`);
  if (INTERACTIVE) await ask("press Enter to continue... ");
};

const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
  headless: HEADLESS,
  acceptDownloads: true,
  viewport: { width: 1400, height: 950 },
});
const page = ctx.pages()[0] || (await ctx.newPage());

async function shot(name) {
  const file = path.join(SCREENSHOT_DIR, `${Date.now()}-${name}.png`);
  await page.screenshot({ path: file, fullPage: true }).catch(() => {});
  return file;
}

async function ensureLoggedIn() {
  console.log("checking Apple Developer login...");
  await page.goto("https://developer.apple.com/account/", { waitUntil: "domcontentloaded" });
  for (let i = 0; i < 60; i++) {
    const url = page.url();
    if (url.includes("/account") && !url.includes("idmsa.apple.com") && !/sign[-_ ]?in/i.test(url)) {
      const visible = await page.locator("text=/Certificates, IDs|Membership|Account/i").first().isVisible().catch(() => false);
      if (visible) {
        console.log("logged in.");
        return;
      }
    }
    if (i === 0) {
      console.log("\n*** sign in to Apple Developer in the open browser (incl. 2FA). this prompt will resume automatically. ***");
    }
    await page.waitForTimeout(5000);
  }
  throw new Error("timed out waiting for Apple Developer login");
}

async function clickAddIdentifier() {
  await page.goto("https://developer.apple.com/account/resources/identifiers/list", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  const candidates = [
    page.getByRole("button", { name: /^Add$/i }),
    page.locator('a[title="Register a New Identifier"]'),
    page.locator('a:has-text("Register a New Identifier")'),
    page.locator('button[title*="Add"]'),
    page.locator(".plus, .add, [class*=add-button]").first(),
  ];
  for (const c of candidates) {
    if (await c.first().isVisible().catch(() => false)) {
      await c.first().click();
      return;
    }
  }
  throw new Error('could not find "+" / Register-New-Identifier button on identifiers list');
}

async function continueButton() {
  const btn = page.getByRole("button", { name: /^Continue$/i }).or(page.locator('input[value="Continue"]'));
  await btn.first().click();
}

async function registerButton() {
  const btn = page.getByRole("button", { name: /^Register$/i }).or(page.locator('input[value="Register"]'));
  await btn.first().click();
}

async function saveButton() {
  const btn = page.getByRole("button", { name: /^Save$/i }).or(page.locator('input[value="Save"]'));
  await btn.first().click();
}

async function checkLabeled(labelRe) {
  const row = page.locator(`label:has-text(${JSON.stringify(labelRe.source)}) , tr:has-text(${JSON.stringify(labelRe.source)})`).first();
  const cb = row.locator('input[type=checkbox], input[type=radio]').first();
  await cb.scrollIntoViewIfNeeded().catch(() => {});
  await cb.check({ force: true }).catch(async () => {
    await row.click().catch(() => {});
  });
}

async function stepAppId() {
  console.log("\n=== step: App ID ===");
  await pause("about to create App ID");
  await clickAddIdentifier();

  // wizard: choose App IDs
  const appIdsRadio = page.locator('input[type=radio]').filter({ has: page.locator('xpath=..').filter({ hasText: /App IDs/i }) }).first()
    .or(page.getByLabel(/App IDs/i, { exact: false })).first();
  await appIdsRadio.check({ force: true }).catch(async () => {
    await page.locator('label:has-text("App IDs")').first().click();
  });
  await continueButton();

  // wizard: type App
  await page.locator('label:has-text("App")').first().click().catch(() => {});
  await continueButton();

  // form
  await page.getByLabel(/Description/i).first().fill(config.appId.description);
  // Bundle ID — explicit
  const explicit = page.locator('label:has-text("Explicit")').first();
  if (await explicit.isVisible().catch(() => false)) await explicit.click();
  await page.getByLabel(/Bundle ID/i).first().fill(config.appId.bundleId);

  // Sign In with Apple capability
  const row = page.locator('tr, .capability-row').filter({ hasText: /Sign In with Apple/i }).first();
  await row.scrollIntoViewIfNeeded().catch(() => {});
  await row.locator('input[type=checkbox]').first().check({ force: true }).catch(async () => {
    await row.locator('label, .checkbox').first().click();
  });

  await shot("app-id-form");
  await pause("review the App ID form, then continue");
  await continueButton();
  await shot("app-id-confirm");
  await registerButton();
  await page.waitForLoadState("networkidle").catch(() => {});
  await saveState({ appId: { description: config.appId.description, bundleId: config.appId.bundleId, createdAt: new Date().toISOString() } });
  console.log(`App ID created: ${config.appId.bundleId}`);
}

async function stepServicesId() {
  console.log("\n=== step: Services ID ===");
  await pause("about to create Services ID");
  await clickAddIdentifier();

  await page.locator('label:has-text("Services IDs")').first().click();
  await continueButton();

  await page.getByLabel(/Description/i).first().fill(config.servicesId.description);
  await page.getByLabel(/Identifier/i).first().fill(config.servicesId.identifier);

  await shot("services-id-form");
  await pause("review the Services ID form, then continue");
  await continueButton();
  await shot("services-id-confirm");
  await registerButton();
  await page.waitForLoadState("networkidle").catch(() => {});

  // Configure Sign In with Apple on the just-created services id
  await page.goto("https://developer.apple.com/account/resources/identifiers/list/serviceId", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.locator(`text=${config.servicesId.identifier}`).first().click();

  // Tick "Sign In with Apple" then Configure
  const siaRow = page.locator('tr, .capability-row').filter({ hasText: /Sign In with Apple/i }).first();
  await siaRow.locator('input[type=checkbox]').first().check({ force: true }).catch(async () => {
    await siaRow.locator('label').first().click();
  });
  await page.getByRole("button", { name: /Configure/i }).first().click();

  // Modal: Primary App ID, Domains, Return URLs
  const primarySelect = page.locator('select').first();
  if (await primarySelect.isVisible().catch(() => false)) {
    await primarySelect.selectOption({ label: new RegExp(config.appId.bundleId.replace(/\./g, "\\.")) }).catch(async () => {
      await primarySelect.selectOption({ index: 1 }); // best-effort fallback
    });
  }
  await page.getByLabel(/Domains and Subdomains/i).first().fill(config.servicesId.domain);
  await page.getByLabel(/Return URLs/i).first().fill(config.servicesId.returnUrl);

  await shot("services-id-configure");
  await pause("review the Configure modal, then save");
  // Modal save / next / done
  const next = page.getByRole("button", { name: /^(Next|Done|Save)$/i }).first();
  await next.click();
  // Outer save (form-level) once modal closes
  await page.waitForTimeout(1500);
  if (await page.getByRole("button", { name: /^Save$/i }).first().isVisible().catch(() => false)) {
    await saveButton();
  }
  await page.waitForLoadState("networkidle").catch(() => {});
  await saveState({ servicesId: { ...config.servicesId, configuredAt: new Date().toISOString() } });
  console.log(`Services ID configured: ${config.servicesId.identifier}`);
}

async function stepKey() {
  console.log("\n=== step: Sign In with Apple Key ===");
  await pause("about to create Sign In with Apple key");
  await page.goto("https://developer.apple.com/account/resources/authkeys/list", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});

  const addBtn = page.getByRole("button", { name: /^Add$/i }).or(page.locator('a:has-text("Register a New Key")'));
  await addBtn.first().click();

  await page.getByLabel(/Key Name/i).first().fill(config.key.name);

  const siaRow = page.locator('tr, .capability-row').filter({ hasText: /Sign In with Apple/i }).first();
  await siaRow.locator('input[type=checkbox]').first().check({ force: true }).catch(async () => {
    await siaRow.locator('label').first().click();
  });

  // Configure → choose primary App ID → Save
  await page.getByRole("button", { name: /Configure/i }).first().click();
  const primarySelect = page.locator('select').first();
  if (await primarySelect.isVisible().catch(() => false)) {
    await primarySelect.selectOption({ label: new RegExp(config.appId.bundleId.replace(/\./g, "\\.")) }).catch(async () => {
      await primarySelect.selectOption({ index: 1 });
    });
  }
  await saveButton();
  await page.waitForTimeout(1000);

  await shot("key-form");
  await pause("review key form, then continue");
  await continueButton();
  await shot("key-confirm");
  await registerButton();
  await page.waitForLoadState("networkidle").catch(() => {});

  // Capture Key ID from the page
  const pageText = await page.locator("body").innerText();
  const keyIdMatch = pageText.match(/Key ID\s*[:\n]?\s*([A-Z0-9]{10})/);
  const keyId = keyIdMatch ? keyIdMatch[1] : null;

  // Trigger download
  const downloadPromise = page.waitForEvent("download", { timeout: 60000 });
  await page.getByRole("button", { name: /^Download$/i }).first().click().catch(async () => {
    await page.locator('a:has-text("Download")').first().click();
  });
  const download = await downloadPromise;
  const suggested = download.suggestedFilename(); // AuthKey_XXXXXXXXXX.p8
  const dest = path.join(DOWNLOAD_DIR, suggested);
  await download.saveAs(dest);

  const keyIdFromName = suggested.match(/AuthKey_([A-Z0-9]{10})\.p8/)?.[1] || null;
  await saveState({ key: { name: config.key.name, keyId: keyId || keyIdFromName, p8Path: dest, downloadedAt: new Date().toISOString() } });
  console.log(`key downloaded: ${dest}`);
  console.log(`Key ID: ${keyId || keyIdFromName}`);
}

async function stepTeamId() {
  console.log("\n=== step: Team ID ===");
  await page.goto("https://developer.apple.com/account#MembershipDetailsCard", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("networkidle").catch(() => {});
  const text = await page.locator("body").innerText();
  const m = text.match(/Team ID\s*[:\n]?\s*([A-Z0-9]{10})/);
  const teamId = m ? m[1] : null;
  if (!teamId) {
    await shot("team-id-not-found");
    throw new Error("could not extract Team ID from membership page (see screenshot)");
  }
  await saveState({ teamId, teamIdFetchedAt: new Date().toISOString() });
  console.log(`Team ID: ${teamId}`);
}

function printSummary() {
  console.log("\n=== summary ===");
  console.log(`Services ID (Client ID for Supabase): ${state.servicesId?.identifier || "?"}`);
  console.log(`Team ID:                              ${state.teamId || "?"}`);
  console.log(`Key ID:                               ${state.key?.keyId || "?"}`);
  console.log(`Private key (.p8) path:               ${state.key?.p8Path || "?"}`);
  console.log("\nPaste these into:");
  console.log("  https://supabase.com/dashboard/project/YOUR_SUPABASE_PROJECT_REF/auth/providers → Apple");
}

try {
  await ensureLoggedIn();
  for (const step of STEPS) {
    if (step === "app-id") await stepAppId();
    else if (step === "services-id") await stepServicesId();
    else if (step === "key") await stepKey();
    else if (step === "team-id") await stepTeamId();
    else if (step === "summary") printSummary();
  }
  if (!STEPS.includes("summary")) printSummary();
} catch (err) {
  console.error("\n[error]", err.message);
  const file = await shot("error");
  console.error("screenshot:", file);
  process.exitCode = 1;
} finally {
  rl.close();
  await ctx.close();
}
