import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import {
  AulaAuthExpiredError,
  discoverAndBootstrapAula,
} from "../src/aula/aula-api.ts";
import { retryAulaRequest } from "../src/aula/aula-retry.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  bindAulaAccount,
  clearAulaBindState,
  readStoredAulaOverlapStatus,
} from "../src/auth/aula-bind-client.ts";
import { refreshTaskeroEntitlement } from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { OptionalAccountAuthPanel } from "../src/components/OptionalAccountAuthPanel.tsx";
import { SyncProgressBanner } from "../src/components/SyncProgressBanner.tsx";
import {
  TaskeroAccountCard,
  type TaskeroCardAccount,
} from "../src/components/TaskeroAccountCard.tsx";
import { TopHeader } from "../src/components/TopHeader.tsx";
import {
  consumeAndMergeNativeCheckedIds,
  sendTestPackNotification,
} from "../src/controller-action-helpers.ts";
import { handleAulaSyncFailure } from "../src/sync-controller-helpers.ts";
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
      "1/3 Finder børn og skoler -> 2/3 Henter ugeplaner &amp; beskeder -> 3/3 Analyserer lokalt",
    );
    expect(html).not.toContain("20-60 sek.");
    expect(html).toContain("Trin 2/3");
    expect(html).toContain("Aula har travlt - prøver igen om få sek.");
    expect(html).not.toContain("animate-spin");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("animate-pulse");

    const step3FirstSyncHtml = renderToString(
      h(SyncProgressBanner, {
        syncing: true,
        isFirstSync: true,
        syncStep: 3,
        syncStatusText: "3/3 Analyserer lokalt…",
      }),
    );
    expect(step3FirstSyncHtml).toContain("Trin 3/3");
    expect(step3FirstSyncHtml).not.toContain("text-amber-ink");

    const appSrc = readFileSync(resolve(MOBILE_ROOT, "src/App.tsx"), "utf8");
    expect(appSrc).toContain("isEntitled={!c.syncing}");
    expect(appSrc).toContain("c.bannerError && !c.needsReauth");
  });

  it("deduplicates sync spinners to strictly 1 across TopHeader + SyncProgressBanner and emits clean step 3 copy", async () => {
    const noop = () => {};
    const demo = buildDemoState(TODAY);
    const liveHeaderHtml = renderToString(
      h(TopHeader, {
        mode: "live",
        session: {
          connected: true,
          authMode: "oauth",
          expiresAt: null,
          lastApiVersion: 23,
        },
        lastSyncAt: "2026-11-26T08:15:00+01:00",
        syncing: true,
        childrenList: demo.children,
        selectedChild: "ALL",
        showTomorrow: false,
        isDark: false,
        activeTab: "overblik",
        todayIso: TODAY,
        isOnline: true,
        onSelectChild: noop,
        onToggleTomorrow: noop,
        onSyncNow: noop,
        onToggleTheme: noop,
      }),
    );
    const liveBannerHtml = renderToString(
      h(SyncProgressBanner, {
        syncing: true,
        isFirstSync: false,
        syncStep: 3,
        syncStatusText: "3/3 Analyserer lokalt…",
      }),
    );

    const combinedLive = `${liveHeaderHtml}${liveBannerHtml}`;
    expect(combinedLive.match(/animate-spin/g) ?? []).toHaveLength(1);
    expect(liveHeaderHtml).toContain('aria-busy="true"');
    expect(liveHeaderHtml).toContain('aria-label="Synkroniserer Aula"');
    expect(liveHeaderHtml).toContain("08:15");
    expect(liveHeaderHtml).not.toContain(">Synkroniserer<");
    expect(liveBannerHtml).not.toContain("animate-spin");
    expect(liveBannerHtml).toContain("animate-pulse");
    expect(liveBannerHtml).toContain('aria-hidden="true"');
    expect(liveBannerHtml).toContain("3/3 Analyserer lokalt…");
    expect(liveBannerHtml).not.toContain("20-60");

    const progressLabels: Array<[number, string]> = [];
    const { bridge } = createFakeAulaBridge();
    await syncLiveAula(demo, bridge, TODAY, {
      skipPersist: true,
      onProgress: (step, label) => progressLabels.push([step, label]),
    });
    expect(progressLabels).toContainEqual([3, "3/3 Analyserer lokalt…"]);
    expect(progressLabels.some(([, label]) => label.includes("20-60"))).toBe(
      false,
    );
  });

  it("handles Aula auth expiry cleanly and retires Gate C household bind", async () => {
    const bridge = createBrowserFallbackBridge();
    let banner: string | null = null;
    let reauth = false;
    const states: Array<{ connected: boolean }> = [];
    const res = await handleAulaSyncFailure({
      err: new AulaAuthExpiredError(),
      bridge,
      isLiveMode: true,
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
    expect(res.isAuthExpired).toBe(true);
    expect(reauth).toBe(true);
    expect(banner).toBeNull();
    expect(states[0]?.connected).toBe(false);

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
      bridge,
      account: mkAccount(),
      guardianUserId: "u-1",
      children: buildDemoState(TODAY).children,
      storage,
    });
    expect(bindRes).toEqual({ ok: true, skipped: true });
    expect(readStoredAulaOverlapStatus()).toBeNull();
    clearAulaBindState(storage);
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

describe("P0-5 & P0-10: OptionalAccountAuthPanel & Free TaskeroAccountCard", () => {
  it("hides iOS/Play links, keeps optional free account without subscription/household copy, and preserves GDPR delete", async () => {
    const androidHtml = renderToString(
      h(OptionalAccountAuthPanel, {
        isIos: false,
        isPlayChannel: false,
        initialAuthView: "password",
        busy: false,
        error: "Forkert e-mail eller adgangskode",
        onLogin: async () => {},
        onOpenExternalUrl: () => {},
      }),
    );
    expect(androidHtml).toContain("Åbn konto på taskero.dk");

    const iosHtml = renderToString(
      h(OptionalAccountAuthPanel, {
        isIos: true,
        busy: false,
        error: null,
        onLogin: async () => {},
        onOpenExternalUrl: () => {},
      }),
    );
    expect(iosHtml.toLowerCase()).not.toContain("taskero.dk");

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
            plan: "free",
            planLabel: "Gratis",
            expiresAt: "2099-12-31T23:59:59.000Z",
          },
        }),
      }),
    };
    const ent = await refreshTaskeroEntitlement(entBridge, mkAccount());
    expect(ent?.active).toBe(true);
    expect(ent?.plan).toBe("free");

    const signedInCard = renderToString(
      h(TaskeroAccountCard, {
        account: mkAccount(),
        isIos: true,
        defaultOpen: true,
        onRefreshAccount: async () => {},
        onLogoutAccount: async () => {},
        onDeleteAccount: async () => true,
      }),
    );
    expect(signedInCard).toContain("Valgfri Taskero-konto (ikke påkrævet)");
    expect(signedInCard).toContain("Gratis konto");
    expect(signedInCard).toContain("Slet min konto");
    expect(signedInCard.toLowerCase()).not.toContain("taskero.dk");
    expect(signedInCard.toLowerCase()).not.toContain("abonnement");
    expect(signedInCard).not.toContain("Invitér partner");
  });
});
