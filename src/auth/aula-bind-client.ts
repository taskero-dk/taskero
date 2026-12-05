import { isNativeBridge, type TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, TaskeroAccountState } from "../types.ts";
import { sha256DomainHex } from "./sha256-fallback.ts";
import { TASKERO_API_BASE } from "./taskero-account-api.ts";

export { sha256DomainHex };

export const AULA_BIND_CACHE_KEY = "taskero_aula_bind_v1";
export const AULA_BIND_OVERLAP_KEY = "taskero_aula_overlap_v1";
export const MAX_AULA_CHILD_HASHES = 20;

export type AulaBindOverlapStatus = "matched" | "none" | "pending_owner";
export interface AulaBindPayload {
  guardianHash: string;
  childHashes: string[];
}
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
interface BindOptions {
  bridge: TaskeroBridge;
  guardianUserId: string;
  children: readonly AulaChild[];
  baseUrl?: string;
  storage?: StorageLike | null;
}

export class AulaGuardianMismatchError extends Error {
  readonly code = "guardian_hash_mismatch";
  constructor(message: string) {
    super(message);
    this.name = "AulaGuardianMismatchError";
  }
}

const DEFAULT_MISMATCH_MSG =
  "Denne Taskero-konto er allerede låst til en anden Aula-konto (MitID-værge) og kan ikke deles mellem familier.";

/** Collects non-empty domain-prefixed child IDs (profile -> user -> inst), deduped and capped at 20. */
export function collectDomainPrefixedChildIds(
  children: readonly AulaChild[],
): string[] {
  const out = new Set<string>();
  const add = (prefix: string, raw: string | undefined) => {
    const clean = raw?.trim();
    if (clean) out.add(`${prefix}:${clean}`);
  };
  for (const c of children) add("profile", c.profileId);
  for (const c of children) add("user", c.userId);
  for (const c of children) add("inst", c.id);
  return Array.from(out).slice(0, MAX_AULA_CHILD_HASHES);
}

/** Builds Zero-PII SHA-256 payload for POST /api/auth/aula-bind, skipping empty IDs. */
export async function buildAulaBindPayload(
  guardianUserId: string,
  children: readonly AulaChild[],
): Promise<AulaBindPayload | null> {
  const cleanGuardian = guardianUserId.trim();
  if (!cleanGuardian) return null;
  const guardianHash = await sha256DomainHex(`guardian:${cleanGuardian}`);
  const hashed = await Promise.all(
    collectDomainPrefixedChildIds(children).map((id) => sha256DomainHex(id)),
  );
  return {
    guardianHash,
    childHashes: Array.from(new Set(hashed)).slice(0, MAX_AULA_CHILD_HASHES),
  };
}

function safeStorage(custom?: StorageLike | null): StorageLike | null {
  if (custom !== undefined) return custom;
  try {
    return typeof localStorage !== "undefined" ? localStorage : null;
  } catch {
    return null;
  }
}

function readCachedKey(store: StorageLike | null): string | null {
  try {
    return store?.getItem(AULA_BIND_CACHE_KEY) ?? null;
  } catch {
    return null;
  }
}

async function postAulaBindRequest(
  bridge: TaskeroBridge,
  token: string,
  payload: AulaBindPayload,
  baseUrl: string,
): Promise<{ status: number; body: string }> {
  const url = `${baseUrl.replace(/\/+$/, "")}/api/auth/aula-bind`;
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };
  const body = JSON.stringify(payload);
  try {
    if (isNativeBridge(bridge)) {
      const res = await bridge.aulaHttpRequest({
        url,
        method: "POST",
        headers,
        body,
        attachAulaToken: false,
      });
      return { status: res.status, body: res.body };
    }
    const res = await fetch(url, { method: "POST", headers, body });
    return { status: res.status, body: await res.text() };
  } catch {
    return { status: 0, body: "" };
  }
}

export function readStoredAulaOverlapStatus(
  custom?: StorageLike | null,
): AulaBindOverlapStatus | null {
  try {
    const raw = safeStorage(custom)?.getItem(AULA_BIND_OVERLAP_KEY);
    return raw === "matched" || raw === "none" || raw === "pending_owner"
      ? raw
      : null;
  } catch {
    return null;
  }
}

export function clearAulaBindState(custom?: StorageLike | null): void {
  try {
    const store = safeStorage(custom);
    store?.removeItem?.(AULA_BIND_CACHE_KEY);
    store?.removeItem?.(AULA_BIND_OVERLAP_KEY);
  } catch {}
}

/**
 * Binds hashed Aula guardian & child IDs to the Taskero account (Option A).
 * Skips POST on matching cache, fails open on offline/503, and flags `403 guardian_hash_mismatch`.
 */
export async function bindAulaAccount(
  params: BindOptions & { account: TaskeroAccountState },
): Promise<AulaBindResult> {
  if (!params.account.token) return { ok: true, skipped: true };
  const payload = await buildAulaBindPayload(
    params.guardianUserId,
    params.children,
  );
  if (!payload) return { ok: true, skipped: true };

  const store = safeStorage(params.storage);
  const scope =
    params.account.email.trim().toLowerCase() || params.account.token.trim();
  const cacheKey = await sha256DomainHex(
    `${scope}|${payload.guardianHash}|${[...payload.childHashes].sort().join(",")}`,
  );
  if (readCachedKey(store) === cacheKey) return { ok: true, cached: true };

  const res = await postAulaBindRequest(
    params.bridge,
    params.account.token,
    payload,
    params.baseUrl?.trim() || TASKERO_API_BASE,
  );
  let data: {
    ok?: boolean;
    code?: string;
    error?: string;
    overlapStatus?: AulaBindOverlapStatus;
  } = {};
  try {
    data = JSON.parse(res.body) as typeof data;
  } catch {
    data = {};
  }

  if (res.status >= 200 && res.status < 300 && data.ok !== false) {
    try {
      store?.setItem(AULA_BIND_CACHE_KEY, cacheKey);
      if (
        data.overlapStatus === "matched" ||
        data.overlapStatus === "none" ||
        data.overlapStatus === "pending_owner"
      ) {
        store?.setItem(AULA_BIND_OVERLAP_KEY, data.overlapStatus);
      }
    } catch {}
    return {
      ok: true,
      cached: false,
      ...(data.overlapStatus ? { overlapStatus: data.overlapStatus } : {}),
    };
  }
  if (res.status === 403 && data.code === "guardian_hash_mismatch") {
    return {
      ok: false,
      mismatch: true,
      error: data.error?.trim() || DEFAULT_MISMATCH_MSG,
    };
  }
  return { ok: true, skipped: true };
}

/** Runs Zero-PII Aula binding after live bootstrap; throws only on guardian mismatch. */
export async function enforceAulaHouseholdBinding(
  params: BindOptions & { account?: TaskeroAccountState | null },
): Promise<AulaBindResult> {
  const account =
    params.account !== undefined
      ? params.account
      : await params.bridge.getTaskeroAccount().catch(() => null);
  if (!account?.token) return { ok: true, skipped: true };
  const res = await bindAulaAccount({ ...params, account });
  if (!res.ok && res.mismatch) {
    throw new AulaGuardianMismatchError(res.error ?? DEFAULT_MISMATCH_MSG);
  }
  return res;
}
