import { sha256DomainHex, sha256FallbackHex } from "./sha256-fallback.ts";

export const ANON_DEVICE_ID_STORAGE_KEY = "taskero_anon_device_id_v1";

type StorageLike = Pick<Storage, "getItem" | "setItem"> & {
  removeItem?: (key: string) => void;
};

const HEX_64_RE = /^[0-9a-f]{64}$/i;
let memoryFallbackId: string | null = null;

function safeStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom !== undefined) return custom;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function generateRandomHex32Bytes(): string {
  const cryptoObj = globalThis.crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const bytes = new Uint8Array(32);
    cryptoObj.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  const seed = `${Date.now()}:${Math.random()}:${Math.random()}`;
  return sha256FallbackHex(new TextEncoder().encode(seed));
}

/**
 * Returns a persistent random 32-byte hex install ID stored locally under
 * `taskero_anon_device_id_v1` (never exported in backups; wiped on full reset).
 */
export function getOrCreateAnonDeviceId(custom?: StorageLike | null): string {
  const store = safeStorage(custom);
  try {
    const existing = store?.getItem(ANON_DEVICE_ID_STORAGE_KEY)?.trim() ?? "";
    if (HEX_64_RE.test(existing)) {
      return existing.toLowerCase();
    }
  } catch {
    // Fall back to in-memory install ID when storage is unavailable
  }

  if (custom === undefined && memoryFallbackId) {
    return memoryFallbackId;
  }

  const next = generateRandomHex32Bytes();
  if (custom === undefined) {
    memoryFallbackId = next;
  }
  try {
    store?.setItem(ANON_DEVICE_ID_STORAGE_KEY, next);
  } catch {
    // Ignore restricted WebView storage errors
  }
  return next;
}

/**
 * Returns the 64-char lowercase hex SHA-256 hash of the random install ID
 * for anonymous opt-in feedback rate-limiting without any Taskero account.
 */
export async function getOrCreateAnonDeviceHash(
  custom?: StorageLike | null,
): Promise<string> {
  const id = getOrCreateAnonDeviceId(custom);
  return sha256DomainHex(`anon-device:${id}`);
}

/** Removes the local anonymous install ID from storage and memory. */
export function clearAnonDeviceId(custom?: StorageLike | null): void {
  if (custom === undefined) {
    memoryFallbackId = null;
  }
  try {
    safeStorage(custom)?.removeItem?.(ANON_DEVICE_ID_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
