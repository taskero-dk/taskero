import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  AULA_BIND_CACHE_KEY,
  AULA_BIND_OVERLAP_KEY,
  bindAulaAccount,
  clearAulaBindState,
  enforceAulaHouseholdBinding,
  readStoredAulaOverlapStatus,
  sha256DomainHex,
} from "../src/auth/aula-bind-client.ts";
import { sha256FallbackHex } from "../src/auth/sha256-fallback.ts";
import { TASKERO_API_BASE } from "../src/auth/taskero-account-api.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type { AulaChild, TaskeroAccountState } from "../src/types.ts";
import { createMemStorage } from "./learning-telemetry-fixtures.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const sha256Ref = (s: string) =>
  createHash("sha256").update(s, "utf8").digest("hex");

function mkChild(
  id: string,
  userId: string,
  profileId: string,
  firstName = "Barn",
): AulaChild {
  return {
    id,
    userId,
    profileId,
    name: `${firstName} Test`,
    firstName,
    institutionName: "Nordskolen",
    institutionCode: "NS01",
    className: "2A",
    classGroupId: "grp-2a",
  };
}

function mkAccount(
  email = "foraelder@eksempel.dk",
  token = "tok-taskero-1",
): TaskeroAccountState {
  return {
    token,
    email,
    plan: "free",
    planLabel: "Gratis",
    expiresAt: "2099-12-31T23:59:59.000Z",
    expiresAtMs: Date.parse("2099-12-31T23:59:59.000Z"),
    quotedProRataDkk: 0,
    active: true,
    checkedAtMs: Date.parse("2026-11-26T12:00:00.000Z"),
  };
}

describe("Retired Gate C aula-bind client (1B + 2C) & SHA-256 fallback parity", () => {
  it("preserves Web Crypto + pure-TS SHA-256 fallback parity and clears legacy bind storage keys", async () => {
    const sample = "anon-device:fallback-check-æøå";
    expect(sha256FallbackHex(new TextEncoder().encode(sample))).toBe(
      sha256Ref(sample),
    );
    expect(await sha256DomainHex(sample)).toBe(sha256Ref(sample));

    const store = createMemStorage();
    store.setItem(AULA_BIND_CACHE_KEY, "legacy-cache");
    store.setItem(AULA_BIND_OVERLAP_KEY, "pending_owner");
    expect(readStoredAulaOverlapStatus()).toBeNull();
    clearAulaBindState(store);
    expect(store.getItem(AULA_BIND_CACHE_KEY)).toBeNull();
    expect(store.getItem(AULA_BIND_OVERLAP_KEY)).toBeNull();
  });

  it("never calls /api/auth/aula-bind or blocks live Aula sync in 1B+2C", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const bindPosts: HttpBridgeRequest[] = [];
    const bridge: TaskeroBridge = {
      ...base,
      isAndroid: () => true,
      getTaskeroAccount: async () => null,
      aulaHttpRequest: async (req) => {
        if (req.url === `${TASKERO_API_BASE}/api/auth/aula-bind`) {
          bindPosts.push(req);
          return {
            status: 403,
            body: JSON.stringify({ code: "guardian_hash_mismatch" }),
          };
        }
        return base.aulaHttpRequest(req);
      },
    };

    const acct = mkAccount();
    const kids = [mkChild("2001", "u-emil", "p-emil", "Emil")];
    expect(
      await bindAulaAccount({
        bridge,
        account: acct,
        guardianUserId: "guardian-1",
        children: kids,
      }),
    ).toEqual({ ok: true, skipped: true });
    expect(
      await enforceAulaHouseholdBinding({
        bridge,
        account: acct,
        guardianUserId: "guardian-foreign",
        children: kids,
      }),
    ).toEqual({ ok: true, skipped: true });

    const synced = await syncLiveAula(
      buildDemoState("2026-11-26"),
      bridge,
      "2026-11-26",
    );
    expect(synced.mode).toBe("live");
    expect(bindPosts).toHaveLength(0);
  });
});
