const SALT_KEY = "setuCryptoSalt";
const ITERATIONS = 250000;
const ALGO = "AES-GCM";
const PAYLOAD_VERSION = "v1";

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function getOrCreateSalt() {
  const stored = await chrome.storage.local.get([SALT_KEY]);
  const existing = stored[SALT_KEY];
  if (Array.isArray(existing) && existing.length === 16) {
    return new Uint8Array(existing);
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  await chrome.storage.local.set({ [SALT_KEY]: Array.from(salt) });
  return salt;
}

async function deriveKey() {
  const idMaterial = new TextEncoder().encode(`${chrome.runtime.id}|setu-v1`);
  const baseKey = await crypto.subtle.importKey(
    "raw",
    idMaterial,
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  const salt = await getOrCreateSalt();
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: ITERATIONS, hash: "SHA-256" },
    baseKey,
    { name: ALGO, length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export function isEncrypted(value) {
  return typeof value === "string" && value.startsWith(`${PAYLOAD_VERSION}.`);
}

export async function encryptString(plaintext) {
  if (!plaintext) return "";
  const key = await deriveKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = new TextEncoder().encode(plaintext);
  const cipher = await crypto.subtle.encrypt({ name: ALGO, iv }, key, encoded);
  return `${PAYLOAD_VERSION}.${bytesToBase64(iv)}.${bytesToBase64(new Uint8Array(cipher))}`;
}

export async function decryptString(payload) {
  if (!payload) return "";
  if (!isEncrypted(payload)) {
    // Backward compatibility: treat as plaintext (pre-encryption values).
    return payload;
  }
  const parts = payload.split(".");
  if (parts.length !== 3) return "";
  try {
    const iv = base64ToBytes(parts[1]);
    const cipher = base64ToBytes(parts[2]);
    const key = await deriveKey();
    const plain = await crypto.subtle.decrypt({ name: ALGO, iv }, key, cipher);
    return new TextDecoder().decode(plain);
  } catch (_err) {
    return "";
  }
}
