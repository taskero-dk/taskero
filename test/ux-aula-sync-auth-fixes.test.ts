import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  AulaAuthExpiredError,
  discoverAndBootstrapAula,
} from "../src/aula/aula-api.ts";
import { retryAulaRequest } from "../src/aula/aula-retry.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  AulaGuardianMismatchError,
  bindAulaAccount,
  clearAulaBindState,
  readStoredAulaOverlapStatus,
} from "../src/auth/aula-bind-client.ts";
import { refreshTaskeroEntitlement } from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { SyncProgressBanner } from "../src/components/SyncProgressBanner.tsx";
import {
  TaskeroAccountCard,
  type TaskeroCardAccount,
} from "../src/components/TaskeroAccountCard.tsx";
import {
  consumeAndMergeNativeCheckedIds,
  sendTestPackNotification,
} from "../src/controller-action-helpers.ts";
import {
  GUARDIAN_MISMATCH_GUIDANCE,
  handleAulaSyncFailure,
} from "../src/sync-controller-helpers.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-26";

function mkAccount(
  overrides: Partial<TaskeroCardAccount> = {},
): TaskeroCardAccount {
  return {
    token: "tok-123",
    email: "foraelder@eksempel.dk",
    plan: "family",
    planLabel: "Familie",
    expiresAt: "2027-06-30T23:59:59.000Z",
    expiresAtMs: Date.parse("2027-06-30T23:59:59.000Z"),
    quotedProRataDkk: 0,
    active: true,
    checkedAtMs: Date.now(),
    isBetaFounder: false,
    isLifetime: false,
    mustChangePassword: false,
    ...overrides,
  };
}

describe("P0-12: sync auth isolation & 429/599 retry", () => {
  it("retries 429/599 and survives single-institution 403 sub-channel", async () => {
    const notes: string[] = [];
    let tries = 0;
    const retried = await retryAulaRequest(
      async () => {
        tries += 1;
        return tries < 3
          ? { status: 429, body: "" }
          : { status: 200, body: "{}" };
      },
      { delaysMs: [1, 1], onRetry: (_, msg) => notes.push(msg) },
    );
    expect(retried.status).toBe(200);
    expect(notes).toContain("Aula har travlt - prøver igen om få sek.");

    const { bridge } = createFakeAulaBridge();
    const partialDenied: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async (req) => {
        if (
          req.url.includes("posts.getAllPosts") &&
          req.url.includes("grp-0a")
        ) {
          return { status: 403, body: "" };
        }
        return bridge.aulaHttpRequest(req);
      },
    };
    const next = await syncLiveAula(
      buildDemoState(TODAY),
      partialDenied,
      TODAY,
      {
        skipPersist: true,
      },
    );
    expect(next.mode).toBe("live");
    expect(next.children.length).toBeGreaterThan(0);

    const fatalBootstrap: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async () => ({ status: 401, body: "" }),
    };
    await expect(discoverAndBootstrapAula(fatalBootstrap)).rejects.toThrow(
      AulaAuthExpiredError,
    );
  });
});

describe("P0: first sync banner, guardian mismatch, test-pack & auto-sync", () => {
  it("renders 3-step first sync progress & hides DemoConnectBanner in App.tsx", () => {
    const html = renderToString(
      h(SyncProgressBanner, {
        syncing: true,
        isFirstSync: true,
        syncStep: 2,
        syncStatusText: "Aula har travlt - prøver igen om få sek.",
      }),
    );
    expect(html).toContain(
      "1/3 Finder børn og skoler -> 2/3 Henter ugeplaner &amp; beskeder -> 3/3 Analyserer lokalt (kan tage 20-60 sek.)",
    );
    expect(html).toContain("Trin 2/3");
    expect(html).toContain("Aula har travlt - prøver igen om få sek.");

    const appSrc = readFileSync(resolve(MOBILE_ROOT, "src/App.tsx"), "utf8");
    expect(appSrc).toContain("isEntitled={acct.isEntitled && !c.syncing}");
    expect(appSrc).toContain("c.bannerError && !c.needsReauth");
  });

  it("clears rejected native session on guardian mismatch when not live & stores overlapStatus", async () => {
    const wipe = vi.fn(async () => {});
    const bridge = {
      ...createBrowserFallbackBridge(),
      logoutAulaAndWipeSession: wipe,
    };
    let banner: string | null = null;
    let reauth = true;
    const states: Array<{ connected: boolean }> = [];
    await handleAulaSyncFailure({
      err: new AulaGuardianMismatchError("mismatch"),
      bridge,
      isLiveMode: false,
      todayIso: TODAY,
      setNeedsReauth: (v) => {
        reauth = v;
      },
      setBannerError: (m) => {
        banner = m;
      },
      updateState: (fn) => {
        const n = fn(buildDemoState(TODAY));
        states.push({ connected: n.session.connected });
      },
    });
    expect(wipe).toHaveBeenCalledTimes(1);
    expect(reauth).toBe(false);
    expect(banner).toContain(
      "Log ud af Taskero-konto og brug din egen gratis partner-invitation på taskero.dk",
    );
    expect(states[0]?.connected).toBe(false);

    wipe.mockClear();
    await handleAulaSyncFailure({
      err: new AulaGuardianMismatchError("mismatch"),
      bridge,
      isLiveMode: true,
      todayIso: TODAY,
      setNeedsReauth: () => {},
      setBannerError: () => {},
      updateState: () => {},
    });
    expect(wipe).not.toHaveBeenCalled();

    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    const bindRes = await bindAulaAccount({
      bridge: {
        ...createBrowserFallbackBridge(),
        isAndroid: () => true,
        aulaHttpRequest: async () => ({
          status: 200,
          body: JSON.stringify({ ok: true, overlapStatus: "pending_owner" }),
        }),
      },
      account: mkAccount(),
      guardianUserId: "u-1",
      children: buildDemoState(TODAY).children,
      storage,
    });
    expect(bindRes.overlapStatus).toBe("pending_owner");
    expect(readStoredAulaOverlapStatus(storage)).toBe("pending_owner");
    clearAulaBindState(storage);
    expect(GUARDIAN_MISMATCH_GUIDANCE.length).toBeGreaterThan(20);
  });

  it("uses synthetic test-pack id and resets auto-sync cooldown on failure", async () => {
    const posted: Array<{ id: string; actionId?: string }> = [];
    const checked: string[] = [];
    const bridge: TaskeroBridge = {
      ...createBrowserFallbackBridge(),
      postPackNotification: async (p) => {
        posted.push({ id: p.id, actionId: p.actionId });
        return { ok: true };
      },
      consumeNativeCheckedIds: async () => ["test-pack", "real-act-1"],
    };
    await sendTestPackNotification(bridge, buildDemoState(TODAY));
    expect(posted[0]).toEqual({ id: "test-pack", actionId: "test-pack" });
    await consumeAndMergeNativeCheckedIds(bridge, (fn) => {
      checked.push(...fn(buildDemoState(TODAY)).checkedActionIds);
    });
    expect(checked).toContain("real-act-1");
    expect(checked).not.toContain("test-pack");

    const bgSrc = readFileSync(
      resolve(MOBILE_ROOT, "src/useAutoAndBackgroundSync.ts"),
      "utf8",
    );
    expect(bgSrc).toMatch(
      /if\s*\(\s*ok\s*===\s*false\s*\)\s*\{\s*lastAutoAttemptMsRef\.current\s*=\s*0;/,
    );
    expect(bgSrc).toContain('if (ackId === "test-pack") return;');
  });
});

describe("P0-5 & P0-10: AccountGateScreen & Household TaskeroAccountCard", () => {
  it("routes Android CTA to /beta-velkommen, hides iOS links, maps household & renders partner notice", async () => {
    const androidHtml = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: false,
        initialAuthView: "password",
        busy: false,
        error: "Forkert e-mail eller adgangskode",
        onLogin: async () => {},
        onRefresh: async () => null,
        onLogout: async () => {},
        onOpenExternalUrl: () => {},
        onOpenDemoPreview: () => {},
      }),
    );
    expect(androidHtml).toContain("Aktivér adgangskode på taskero.dk");
    const gateSrc = readFileSync(
      resolve(MOBILE_ROOT, "src/components/AccountGateScreen.tsx"),
      "utf8",
    );
    expect(gateSrc).toMatch(
      /onOpenExternalUrl\("https:\/\/taskero\.dk\/beta-velkommen"\)[\s\S]*Opret på taskero\.dk/,
    );
    expect(gateSrc).toContain("https://taskero.dk/beta-velkommen");

    const iosExpired = renderToString(
      h(AccountGateScreen, {
        account: mkAccount({
          active: false,
          expiresAt: "2026-10-01T00:00:00.000Z",
          expiresAtMs: 1,
        }),
        isEntitled: false,
        isIos: true,
        busy: false,
        error: null,
        onLogin: async () => {},
        onRefresh: async () => null,
        onLogout: async () => {},
        onOpenExternalUrl: () => {},
        onOpenDemoPreview: () => {},
      }),
    );
    expect(iosExpired.toLowerCase()).not.toContain("taskero.dk");
    expect(iosExpired).toContain("Slet min konto");

    const entBridge: TaskeroBridge = {
      ...createBrowserFallbackBridge(),
      isAndroid: () => true,
      getTaskeroAccount: async () => mkAccount(),
      saveTaskeroAccount: async () => {},
      aulaHttpRequest: async () => ({
        status: 200,
        body: JSON.stringify({
          ok: true,
          entitlement: {
            email: "foraelder@eksempel.dk",
            active: true,
            plan: "family",
            planLabel: "Familie",
            expiresAt: "2027-06-30T00:00:00.000Z",
            quotedProRataDkk: 0,
            householdRole: "partner",
            householdOwnerEmail: "ejer@eksempel.dk",
            canInvitePartner: false,
          },
        }),
      }),
    };
    const ent = await refreshTaskeroEntitlement(entBridge, mkAccount());
    expect(ent?.householdRole).toBe("partner");
    expect(ent?.householdOwnerEmail).toBe("ejer@eksempel.dk");

    const partnerCard = renderToString(
      h(TaskeroAccountCard, {
        account: mkAccount({
          householdRole: "partner",
          householdOwnerEmail: "ejer@eksempel.dk",
          canInvitePartner: false,
        }),
        isEntitled: true,
        overlapStatus: "pending_owner",
        onRefreshAccount: async () => {},
        onLogoutAccount: async () => {},
        onOpenAccountGate: () => {},
      }),
    );
    expect(partnerCard).toContain("Husstand: Partner");
    expect(partnerCard).toContain("Delt med ejer@eksempel.dk");
    expect(partnerCard).toContain(
      "Delt abonnement - Pakket ✓ og sedler er lokale pr. telefon (brug fælles kalender til delte aftaler).",
    );
    expect(partnerCard).toContain("Aula-kobling afventer bekræftelse");

    const androidInvite = renderToString(
      h(TaskeroAccountCard, {
        account: mkAccount({ householdRole: "owner", canInvitePartner: true }),
        isEntitled: true,
        isIos: false,
        onRefreshAccount: async () => {},
        onLogoutAccount: async () => {},
        onOpenAccountGate: () => {},
      }),
    );
    expect(androidInvite).toContain("Invitér partner");

    const iosInvite = renderToString(
      h(TaskeroAccountCard, {
        account: mkAccount({ householdRole: "owner", canInvitePartner: true }),
        isEntitled: true,
        isIos: true,
        onRefreshAccount: async () => {},
        onLogoutAccount: async () => {},
        onOpenAccountGate: () => {},
      }),
    );
    expect(iosInvite.toLowerCase()).not.toContain("taskero.dk");
    expect(iosInvite).toContain("webbrowseren");
  });
});
