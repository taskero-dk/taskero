import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  AULA_BIND_CACHE_KEY,
  AulaGuardianMismatchError,
  bindAulaAccount,
  buildAulaBindPayload,
  enforceAulaHouseholdBinding,
  MAX_AULA_CHILD_HASHES,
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
    plan: "beta_founder",
    planLabel: "Beta Founder",
    expiresAt: "2027-07-31T23:59:59.000Z",
    expiresAtMs: Date.parse("2027-07-31T23:59:59.000Z"),
    quotedProRataDkk: 0,
    active: true,
    checkedAtMs: Date.parse("2026-11-26T12:00:00.000Z"),
    isBetaFounder: true,
  };
}

describe("Zero-PII Option A aula-bind client", () => {
  it("hashes domain-prefixed non-empty IDs with Web Crypto + fallback parity, skips blanks, and caps at 20", async () => {
    const payload = await buildAulaBindPayload("  guardian-42 ", [
      mkChild("1001", "u-1", "p-1", "Emil"),
      mkChild("", " ", "", "Tomt"),
      mkChild("1002", "u-1", "p-1", "Emil SFO"),
    ]);
    expect(payload).not.toBeNull();
    expect(payload?.guardianHash).toBe(sha256Ref("guardian:guardian-42"));
    expect(payload?.childHashes).toEqual([
      sha256Ref("profile:p-1"),
      sha256Ref("user:u-1"),
      sha256Ref("inst:1001"),
      sha256Ref("inst:1002"),
    ]);

    const emptyHash = sha256Ref("");
    for (const hHex of payload?.childHashes ?? []) {
      expect(hHex).not.toBe(emptyHash);
      expect(hHex).toMatch(/^[a-f0-9]{64}$/);
    }
    expect(
      await buildAulaBindPayload("   ", [mkChild("1", "2", "3")]),
    ).toBeNull();

    const manyKids = Array.from({ length: 10 }, (_, idx) =>
      mkChild(`i-${idx}`, `u-${idx}`, `p-${idx}`, `B${idx}`),
    );
    const capped = await buildAulaBindPayload("g-big", manyKids);
    expect(capped?.childHashes).toHaveLength(MAX_AULA_CHILD_HASHES);
    expect(capped?.childHashes[0]).toBe(sha256Ref("profile:p-0"));
    expect(capped?.childHashes[10]).toBe(sha256Ref("user:u-0"));

    const sample = "guardian:fallback-check-æøå";
    expect(sha256FallbackHex(new TextEncoder().encode(sample))).toBe(
      sha256Ref(sample),
    );
    expect(await sha256DomainHex(sample)).toBe(sha256Ref(sample));
  });

  it("caches binding per user+guardian+children, accepts Option A overlapStatus='none', fails open on 503/offline, and detects 403 mismatch", async () => {
    const store = createMemStorage();
    const { bridge: base } = createFakeAulaBridge();
    const posts: HttpBridgeRequest[] = [];
    let nextStatus = 200;
    let nextBody = JSON.stringify({
      ok: true,
      bound: true,
      overlapStatus: "none",
    });

    const bridge: TaskeroBridge = {
      ...base,
      isAndroid: () => true,
      aulaHttpRequest: async (req) => {
        if (req.url === `${TASKERO_API_BASE}/api/auth/aula-bind`) {
          posts.push(req);
          return { status: nextStatus, body: nextBody };
        }
        return base.aulaHttpRequest(req);
      },
    };

    const acctA = mkAccount("mor@eksempel.dk", "tok-a");
    const kids = [mkChild("2001", "u-emil", "p-emil", "Emil")];

    const first = await bindAulaAccount({
      bridge,
      account: acctA,
      guardianUserId: "guardian-1",
      children: kids,
      storage: store,
    });
    expect(first).toEqual({
      ok: true,
      cached: false,
      overlapStatus: "none",
    });
    expect(posts).toHaveLength(1);
    expect(posts[0]?.attachAulaToken).toBe(false);
    expect(posts[0]?.headers?.Authorization).toBe("Bearer tok-a");
    const cachedRaw = store.getItem(AULA_BIND_CACHE_KEY);
    expect(cachedRaw).toMatch(/^[a-f0-9]{64}$/);
    expect(cachedRaw).not.toContain("mor@eksempel.dk");
    expect(cachedRaw).not.toContain("guardian-1");

    const second = await bindAulaAccount({
      bridge,
      account: acctA,
      guardianUserId: "guardian-1",
      children: kids,
      storage: store,
    });
    expect(second).toEqual({ ok: true, cached: true });
    expect(posts).toHaveLength(1);

    nextBody = JSON.stringify({
      ok: true,
      bound: true,
      overlapStatus: "matched",
    });
    const acctB = mkAccount("far@eksempel.dk", "tok-b");
    const switched = await bindAulaAccount({
      bridge,
      account: acctB,
      guardianUserId: "guardian-1",
      children: kids,
      storage: store,
    });
    expect(switched).toEqual({
      ok: true,
      cached: false,
      overlapStatus: "matched",
    });
    expect(posts).toHaveLength(2);

    nextStatus = 503;
    nextBody = JSON.stringify({ error: "Service unavailable" });
    const srvDown = await bindAulaAccount({
      bridge,
      account: acctA,
      guardianUserId: "guardian-2",
      children: kids,
      storage: store,
    });
    expect(srvDown).toEqual({ ok: true, skipped: true });
    expect(posts).toHaveLength(3);

    nextStatus = 0;
    nextBody = "";
    const offline = await bindAulaAccount({
      bridge,
      account: acctA,
      guardianUserId: "guardian-2",
      children: kids,
      storage: store,
    });
    expect(offline).toEqual({ ok: true, skipped: true });
    expect(posts).toHaveLength(4);

    nextStatus = 403;
    nextBody = JSON.stringify({
      error:
        "Denne Taskero-konto er allerede låst til en anden Aula/MitID-værge og kan ikke deles mellem familier.",
      code: "guardian_hash_mismatch",
    });
    const mismatch = await bindAulaAccount({
      bridge,
      account: acctA,
      guardianUserId: "guardian-foreign",
      children: kids,
      storage: store,
    });
    expect(mismatch.ok).toBe(false);
    expect(mismatch.mismatch).toBe(true);
    expect(mismatch.error).toContain(
      "allerede låst til en anden Aula/MitID-værge",
    );

    await expect(
      enforceAulaHouseholdBinding({
        bridge,
        account: acctA,
        guardianUserId: "guardian-foreign",
        children: kids,
        storage: store,
      }),
    ).rejects.toBeInstanceOf(AulaGuardianMismatchError);
  });

  it("binds inside live syncLiveAula after discoverAndBootstrapAula and throws on 403 guardian_hash_mismatch", async () => {
    const store = createMemStorage();
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = store;
    try {
      const { bridge: base } = createFakeAulaBridge();
      const bindCalls: string[] = [];
      let bindStatus = 200;
      const acct = mkAccount("sync@eksempel.dk", "tok-sync");

      const bridge: TaskeroBridge = {
        ...base,
        getTaskeroAccount: async () => acct,
        aulaHttpRequest: async (req) => {
          if (req.url === `${TASKERO_API_BASE}/api/auth/aula-bind`) {
            bindCalls.push(req.body ?? "");
            if (bindStatus === 403) {
              return {
                status: 403,
                body: JSON.stringify({
                  code: "guardian_hash_mismatch",
                  error:
                    "Denne Taskero-konto er allerede låst til en anden Aula/MitID-værge.",
                }),
              };
            }
            return {
              status: 200,
              body: JSON.stringify({
                ok: true,
                overlapStatus: "pending_owner",
              }),
            };
          }
          return base.aulaHttpRequest(req);
        },
      };

      const synced = await syncLiveAula(
        buildDemoState("2026-11-26"),
        bridge,
        "2026-11-26",
      );
      expect(synced.mode).toBe("live");
      expect(bindCalls).toHaveLength(1);
      expect(JSON.parse(bindCalls[0] ?? "{}").guardianHash).toBe(
        sha256Ref("guardian:guardian-1"),
      );

      await syncLiveAula(synced, bridge, "2026-11-26");
      expect(bindCalls).toHaveLength(1);

      store.clear();
      bindStatus = 403;
      await expect(
        syncLiveAula(buildDemoState("2026-11-26"), bridge, "2026-11-26"),
      ).rejects.toThrow(/allerede låst til en anden Aula\/MitID-værge/);
    } finally {
      if (prevLs === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevLs;
      }
    }
  });
});
