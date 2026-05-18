// SetuCare central-auth client for the Setu Browser Automation extension.
//
// IMPORTANT: this extension is a dedicated portal on the auth hub identified by
// the string `setu_browser_automation`. The hub's portal-middleware only admits
// JWTs whose `portal` claim is `setu_browser_automation` or `www`, so:
//   * Password login MUST send { portal: "setu_browser_automation" }.
//   * Google SSO MUST use /login/setu-browser-automation (not /login/patient).
// Sending portal:"patient" or landing on a patient-only cookie will be rejected.
//
// Talks to these hub endpoints (hub remains the authority on tokens):
//   POST https://auth.setucare.com/api/auth/login
//   POST https://auth.setucare.com/api/auth/refresh
//   POST https://auth.setucare.com/api/auth/logout
//   GET  https://auth.setucare.com/api/auth/session
//   GET  https://auth.setucare.com/login/setu-browser-automation   (Google SSO entry)
//
// Cookies (setucare_session, setucare_refresh, setucare_session_context) are
// HttpOnly on .setucare.com. Only MV3 service-worker fetches with
// credentials:"include" can set/read those cookies, so every call here must
// run in the service worker.

import { encryptString, decryptString } from "./setu-crypto.js";

export const AUTH_BASE = "https://auth.setucare.com";
export const AUTH_PORTAL = "setu_browser_automation";
const GOOGLE_SSO_PATH = "/login/setu-browser-automation";
const COOKIE_DOMAIN_URL = "https://auth.setucare.com";
const SESSION_COOKIE = "setucare_session";
const REFRESH_SKEW_MS = 60_000;

const STORAGE = {
  tokenEnc: "setuAuthTokenEnc",
  expiresAt: "setuAuthExpiresAt",
  user: "setuAuthUser",
  schema: "setuAuthSchema"
};

const ERROR_COPY = {
  invalid_credentials: "Invalid email/phone or password.",
  identifier_taken: "That email or phone is already in use.",
  not_a_physician: "This SetuCare account isn't authorized for the physician portal.",
  rate_limited: "Too many attempts, try again in a minute.",
  missing_identifier: "Enter an email or phone number.",
  missing_password: "Enter your password.",
  session_expired: "Your session expired. Please sign in again."
};

function friendlyError(code, fallback) {
  if (code && ERROR_COPY[code]) return ERROR_COPY[code];
  return fallback || "Something went wrong. Please try again.";
}

function classifyIdentifier(identifier) {
  const value = (identifier || "").trim();
  if (!value) return { code: "missing_identifier" };
  if (value.includes("@")) return { field: "email", value };
  return { field: "phone", value };
}

function decodeJwtExp(jwt) {
  try {
    const parts = (jwt || "").split(".");
    if (parts.length < 2) return null;
    let payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (payload.length % 4) payload += "=";
    const json = JSON.parse(atob(payload));
    if (typeof json?.exp === "number") return json.exp * 1000;
    return null;
  } catch (_err) {
    return null;
  }
}

function sanitizeUser(raw) {
  if (!raw || typeof raw !== "object") return null;
  const { id, sub, email, phone, name, image, role, roles } = raw;
  return {
    id: id || sub || null,
    email: email || null,
    phone: phone || null,
    name: name || null,
    image: image || null,
    role: role || null,
    roles: Array.isArray(roles) ? roles : role ? [role] : []
  };
}

async function persistSession({ accessToken, expiresAt, user }) {
  const payload = { [STORAGE.schema]: 1 };
  if (accessToken) payload[STORAGE.tokenEnc] = await encryptString(accessToken);
  if (typeof expiresAt === "number") payload[STORAGE.expiresAt] = expiresAt;
  if (user) payload[STORAGE.user] = sanitizeUser(user);
  await chrome.storage.local.set(payload);
}

async function clearSession() {
  await chrome.storage.local.remove([
    STORAGE.tokenEnc,
    STORAGE.expiresAt,
    STORAGE.user
  ]);
}

async function readStoredToken() {
  const data = await chrome.storage.local.get([
    STORAGE.tokenEnc,
    STORAGE.expiresAt,
    STORAGE.user
  ]);
  const token = data[STORAGE.tokenEnc]
    ? await decryptString(data[STORAGE.tokenEnc])
    : "";
  return {
    accessToken: token || "",
    expiresAt: Number(data[STORAGE.expiresAt]) || 0,
    user: sanitizeUser(data[STORAGE.user])
  };
}

async function readSessionCookie() {
  try {
    const cookie = await chrome.cookies.get({
      url: COOKIE_DOMAIN_URL,
      name: SESSION_COOKIE
    });
    return cookie?.value || "";
  } catch (_err) {
    return "";
  }
}

async function removeAllAuthCookies() {
  const names = ["setucare_session", "setucare_refresh", "setucare_session_context"];
  await Promise.all(
    names.map((name) =>
      chrome.cookies.remove({ url: COOKIE_DOMAIN_URL, name }).catch(() => null)
    )
  );
}

async function parseErrorResponse(response) {
  let body = null;
  try {
    body = await response.json();
  } catch (_err) {
    body = null;
  }
  const code = body?.error || body?.code || null;
  return {
    code,
    message: friendlyError(code, body?.message || `Request failed (${response.status})`)
  };
}

async function fetchSession(accessToken) {
  const response = await fetch(`${AUTH_BASE}/api/auth/session`, {
    method: "GET",
    credentials: "include",
    headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {}
  });
  if (!response.ok) {
    const { message } = await parseErrorResponse(response);
    throw new Error(message);
  }
  const data = await response.json().catch(() => ({}));
  if (!data?.authenticated) throw new Error(friendlyError("session_expired"));
  return sanitizeUser(data);
}

export async function signInWithPassword({ identifier, password } = {}) {
  const classification = classifyIdentifier(identifier);
  if (classification.code) {
    const err = new Error(friendlyError(classification.code));
    err.code = classification.code;
    throw err;
  }
  if (!password) {
    const err = new Error(friendlyError("missing_password"));
    err.code = "missing_password";
    throw err;
  }

  const body = { password, portal: AUTH_PORTAL };
  body[classification.field] = classification.value;

  const response = await fetch(`${AUTH_BASE}/api/auth/login`, {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    const { code, message } = await parseErrorResponse(response);
    const err = new Error(message);
    err.code = code;
    throw err;
  }

  const data = await response.json().catch(() => ({}));
  if (!data?.ok || !data?.access_token) {
    const err = new Error("Sign-in failed. Please try again.");
    err.code = "invalid_response";
    throw err;
  }

  const expiresIn = Number(data.expires_in) || 0;
  const expiresAt = expiresIn
    ? Date.now() + expiresIn * 1000
    : decodeJwtExp(data.access_token) || Date.now() + 30 * 60 * 1000;

  const user = sanitizeUser(data.user);
  await persistSession({ accessToken: data.access_token, expiresAt, user });
  return user;
}

export async function beginGoogleSignIn() {
  const target = `${AUTH_BASE}${GOOGLE_SSO_PATH}`;
  return new Promise(async (resolve, reject) => {
    let tab;
    let settled = false;
    const timeoutId = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { chrome.cookies.onChanged.removeListener(onCookieChange); } catch (_err) {}
      reject(new Error("Google sign-in timed out."));
    }, 5 * 60 * 1000);

    async function finish(err, user) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      try { chrome.cookies.onChanged.removeListener(onCookieChange); } catch (_err) {}
      if (tab?.id) {
        try { await chrome.tabs.remove(tab.id); } catch (_err) {}
      }
      if (err) reject(err);
      else resolve(user);
    }

    async function onCookieChange(info) {
      try {
        if (info?.removed) return;
        const cookie = info?.cookie;
        if (!cookie) return;
        if (cookie.name !== SESSION_COOKIE) return;
        if (!cookie.domain || !cookie.domain.endsWith("setucare.com")) return;

        const token = cookie.value;
        if (!token) return;
        const user = await fetchSession(token).catch(() => null);
        if (!user) return;
        const expiresAt = decodeJwtExp(token) || Date.now() + 30 * 60 * 1000;
        await persistSession({ accessToken: token, expiresAt, user });
        await finish(null, user);
      } catch (err) {
        await finish(err);
      }
    }

    try {
      chrome.cookies.onChanged.addListener(onCookieChange);
      tab = await chrome.tabs.create({ url: target, active: true });
    } catch (err) {
      await finish(err);
    }
  });
}

export async function getSession() {
  const stored = await readStoredToken();
  if (!stored.accessToken || !stored.user) return null;
  return stored.user;
}

export async function ensureSession() {
  const stored = await readStoredToken();
  const now = Date.now();

  if (stored.accessToken && stored.expiresAt && now < stored.expiresAt - REFRESH_SKEW_MS) {
    return stored.user || (await fetchSession(stored.accessToken).catch(() => null));
  }

  // Attempt refresh via HttpOnly cookie.
  try {
    const response = await fetch(`${AUTH_BASE}/api/auth/refresh`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" }
    });
    if (!response.ok) {
      await clearSession();
      return null;
    }
    const data = await response.json().catch(() => ({}));
    if (!data?.ok) {
      await clearSession();
      return null;
    }
  } catch (_err) {
    await clearSession();
    return null;
  }

  const cookieToken = await readSessionCookie();
  if (!cookieToken) {
    await clearSession();
    return null;
  }
  const expiresAt = decodeJwtExp(cookieToken) || Date.now() + 30 * 60 * 1000;
  let user = null;
  try {
    user = await fetchSession(cookieToken);
  } catch (_err) {
    await clearSession();
    return null;
  }
  await persistSession({ accessToken: cookieToken, expiresAt, user });
  return user;
}

export async function signOut() {
  try {
    await fetch(`${AUTH_BASE}/api/auth/logout`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json" }
    });
  } catch (_err) {
    // ignore
  }
  await clearSession();
  await removeAllAuthCookies();
}
