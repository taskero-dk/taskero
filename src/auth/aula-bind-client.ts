import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, TaskeroAccountState } from "../types.ts";
import { sha256DomainHex } from "./sha256-fallback.ts";

export { sha256DomainHex };

export const AULA_BIND_CACHE_KEY = "taskero_aula_bind_v1";
export const AULA_BIND_OVERLAP_KEY = "taskero_aula_overlap_v1";
export const MAX_AULA_CHILD_HASHES = 20;

export type AulaBindOverlapStatus = "matched" | "none" | "pending_owner";

export interface AulaBindResult {
  ok: boolean;
  cached?: boolean;
  skipped?: boolean;
  mismatch?: boolean;
  overlapStatus?: AulaBindOverlapStatus;
  error?: string;
}

type StorageLike = Pick<Storage, "getItem" | "setItem"> & {
  removeItem?: (key: string) => void;
};

function safeStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom !== undefined) return custom;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

/** Legacy storage cleanup helper for retired Gate C household-bind keys. */
export function clearAulaBindState(custom?: StorageLike | null): void {
  try {
    const store = safeStorage(custom);
    store?.removeItem?.(AULA_BIND_CACHE_KEY);
    store?.removeItem?.(AULA_BIND_OVERLAP_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/** Retired in 1B+2C: always returns null (no household lock). */
export function readStoredAulaOverlapStatus(): AulaBindOverlapStatus | null {
  return null;
}

/** Retired in 1B+2C: zero-network no-op (Taskero is 100 % free without household locks). */
export async function bindAulaAccount(_params: {
  bridge: TaskeroBridge;
  guardianUserId: string;
  children: readonly AulaChild[];
  account: TaskeroAccountState;
  baseUrl?: string;
  storage?: StorageLike | null;
}): Promise<AulaBindResult> {
  return { ok: true, skipped: true };
}

/** Retired in 1B+2C: zero-network no-op (never blocks Aula sync). */
export async function enforceAulaHouseholdBinding(_params: {
  bridge: TaskeroBridge;
  guardianUserId: string;
  children: readonly AulaChild[];
  account?: TaskeroAccountState | null;
  baseUrl?: string;
  storage?: StorageLike | null;
}): Promise<AulaBindResult> {
  return { ok: true, skipped: true };
}
