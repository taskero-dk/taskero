import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  buildMissedActionSubmission,
  dispatchMissedActionSubmission,
} from "../src/aula/missed-action-helper.ts";
import {
  ANON_DEVICE_ID_STORAGE_KEY,
  clearAnonDeviceId,
  getOrCreateAnonDeviceHash,
  getOrCreateAnonDeviceId,
} from "../src/auth/anon-device-id.ts";
import {
  APP_VERSION,
  submitBetaFeedback,
} from "../src/auth/beta-feedback-api.ts";
import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import { MissedActionModal } from "../src/components/MissedActionModal.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { TaskeroAccountCard } from "../src/components/TaskeroAccountCard.tsx";
import { performWipeAllReset } from "../src/controller-action-helpers.ts";
import { buildLocalBackupPayload } from "../src/local-backup-helper.ts";
import {
  dispatchQuickActionFlag,
  sendBetaBundleReport,
} from "../src/noise-feedback-reports.ts";
import { isAccountEntitled } from "../src/useTaskeroAccount.ts";
import { createMemStorage } from "./learning-telemetry-fixtures.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";
import { withFakeDom } from "./ux-noise-dom-helper.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-13";
const noop = () => undefined;
const noopAsync = async () => undefined;

describe("Taskero 1B + 2C free mobile app (zero-account startup, anonymous feedback & optional account)", () => {
  it("starts directly in Overblik/Aula experience without AccountGateScreen when accountToken is null", async () => {
    expect(isAccountEntitled(null)).toBe(true);

    const appSrc = readFileSync(resolve(MOBILE_ROOT, "src/App.tsx"), "utf8");
    expect(appSrc).not.toContain("AccountGateScreen");
    expect(appSrc).not.toContain("AccountExpiredCard");
    expect(appSrc).not.toContain("SchoolPioneerCard");

    await withFakeDom(async (root, _fire, flush) => {
      render(h(App, {}), root as unknown as Element);
      await flush();
      await new Promise((r) => setTimeout(r, 20));
      await flush();

      const text = root.txt();
      expect(text).toContain("Forbind Aula");
      expect(text).toContain("Overblik");
      expect(text).toContain("Indstillinger");
      expect(text).not.toContain("Log ind med Taskero-konto for rigtig Aula");
      expect(text).not.toContain("Adgang udløbet");
    });
  });

  it("submits anonymous feedback with X-Taskero-Device-Hash + deviceHash and zero Bearer token across all feedback paths", async () => {
    const store = createMemStorage();
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = store;
    clearAnonDeviceId();

    try {
      const requests: HttpBridgeRequest[] = [];
      const base = createBrowserFallbackBridge();
      const bridge: TaskeroBridge = {
        ...base,
        isAndroid: () => true,
        aulaHttpRequest: async (req) => {
          requests.push(req);
          return {
            status: 201,
            body: JSON.stringify({ ok: true, reportId: "anon-rep-001" }),
          };
        },
      };

      const expectedHash = await getOrCreateAnonDeviceHash();
      expect(expectedHash).toMatch(/^[a-f0-9]{64}$/);
      expect(store.getItem(ANON_DEVICE_ID_STORAGE_KEY)).toMatch(
        /^[a-f0-9]{64}$/,
      );

      // 1. Direct submitBetaFeedback with null token -> anonymous deviceHash
      const directRes = await submitBetaFeedback(bridge, null, {
        appVersion: APP_VERSION,
        itemKind: "action",
        reasonCode: "wrong_date",
        assignedChild: "Barn 1",
        expectedChild: null,
        note: "Test anonym rapport",
        payload: { anonymized: true },
      });
      expect(directRes).toEqual({ ok: true, reportId: "anon-rep-001" });
      expect(requests[0]?.headers?.Authorization).toBeUndefined();
      expect(requests[0]?.headers?.["X-Taskero-Device-Hash"]).toBe(
        expectedHash,
      );
      expect(JSON.parse(requests[0]?.body ?? "{}").deviceHash).toBe(
        expectedHash,
      );

      // 2. Signed-in submitBetaFeedback -> Bearer token, no X-Taskero-Device-Hash
      const signedInRes = await submitBetaFeedback(bridge, "tok-opt-123", {
        appVersion: APP_VERSION,
        itemKind: "action",
        reasonCode: "noise",
        assignedChild: null,
        expectedChild: null,
        note: null,
        payload: { anonymized: true },
      });
      expect(signedInRes.ok).toBe(true);
      expect(requests[1]?.headers?.Authorization).toBe("Bearer tok-opt-123");
      expect(requests[1]?.headers?.["X-Taskero-Device-Hash"]).toBeUndefined();

      // 3. dispatchQuickActionFlag, sendBetaBundleReport & dispatchMissedActionSubmission all work with accountToken: null
      const state = buildDemoState(TODAY);
      const flaggedIds: string[] = [];
      const firstAction = state.actions[0];
      expect(firstAction).toBeDefined();
      if (firstAction) {
        const quickOk = await dispatchQuickActionFlag({
          bridge,
          accountToken: null,
          quickFlaggedIds: [],
          action: firstAction,
          reasonCode: "noise",
          reportState: state,
          excludePrivateThreads: true,
          silentError: false,
          setBannerError: noop,
          markQuickFlagged: (id) => flaggedIds.push(id),
        });
        expect(quickOk).toBe(true);
        expect(flaggedIds).toEqual([firstAction.id]);
      }

      const bundleRes = await sendBetaBundleReport({
        bridge,
        state,
        todayIso: TODAY,
        accountToken: null,
        anonymize: true,
        reasonCode: "benchmark_capture",
        excludePrivate: true,
        note: "Anonym pakke",
      });
      expect(bundleRes.ok).toBe(true);

      const missedSub = buildMissedActionSubmission({
        state,
        title: "Husk regntøj",
        child: "Fælles",
        dateIso: TODAY,
        itemType: "husk",
        channel: "ugeplan",
        sourceKey: "",
        extraNote: "Stod i ugeplanen",
        anonymize: true,
        addToChecklist: false,
        sendToBeta: true,
      });
      const missedRes = await dispatchMissedActionSubmission({
        bridge,
        state,
        todayIso: TODAY,
        accountToken: null,
        demoPreview: false,
        updateState: noop,
        submission: missedSub,
      });
      expect(missedRes.ok).toBe(true);
      expect(missedRes.reportId).toBe("anon-rep-001");

      // 4. UI modals do NOT disable feedback when accountToken is null
      const missedHtml = renderToString(
        h(MissedActionModal, {
          open: true,
          state,
          defaultDateIso: TODAY,
          accountToken: null,
          onClose: noop,
          onSubmit: async () => ({ ok: true, addedLocal: false }),
        }),
      );
      expect(missedHtml).toContain("Send også anonymiseret hint til Beta-log");
      expect(missedHtml).not.toContain("kræver Taskero-login");
      expect(missedHtml).not.toMatch(
        /<input[^>]*type="checkbox"[^>]*disabled[^>]*>/,
      );

      const reportHtml = renderToString(
        h(BetaReportModal, {
          target: {
            itemKind: "action",
            title: "Husk madpakke",
            assignedChild: "Emil",
            itemData: { title: "Husk madpakke" },
          },
          childrenList: state.children,
          accountToken: null,
          bridge,
          onClose: noop,
        }),
      );
      expect(reportHtml).toContain("Send til Beta-log");
      expect(reportHtml).toContain("kræver ingen konto");
    } finally {
      clearAnonDeviceId();
      if (prevLs === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevLs;
      }
    }
  });

  it("wipes taskero_anon_device_id_v1 on performWipeAllReset and excludes it from local JSON backups", async () => {
    const store = createMemStorage();
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage;
    (globalThis as { localStorage?: Storage }).localStorage = store;
    clearAnonDeviceId();

    try {
      const idBefore = getOrCreateAnonDeviceId();
      const hashBefore = await getOrCreateAnonDeviceHash();
      expect(store.getItem(ANON_DEVICE_ID_STORAGE_KEY)).toBe(idBefore);

      // Local JSON backup must NEVER contain the install ID or hash
      const state = buildDemoState(TODAY);
      const backupJson = JSON.stringify(
        buildLocalBackupPayload({ state, nowIso: `${TODAY}T12:00:00Z` }),
      );
      expect(backupJson).not.toContain(ANON_DEVICE_ID_STORAGE_KEY);
      expect(backupJson).not.toContain(idBefore);
      expect(backupJson).not.toContain(hashBefore);
      expect(backupJson).not.toContain("deviceHash");

      // performWipeAllReset wipes the anonymous install ID cleanly
      const { bridge } = createFakeAulaBridge();
      const logoutAccount = vi.fn(async () => undefined);
      await performWipeAllReset({
        bridge,
        todayIso: TODAY,
        logoutAccount,
        setNeedsReauth: noop,
        setLoginSuccessNotice: noop,
        applyState: noop,
      });
      expect(logoutAccount).toHaveBeenCalledTimes(1);
      expect(store.getItem(ANON_DEVICE_ID_STORAGE_KEY)).toBeNull();

      // Next hash is rotated to a fresh random install ID
      const hashAfter = await getOrCreateAnonDeviceHash();
      expect(hashAfter).toMatch(/^[a-f0-9]{64}$/);
      expect(hashAfter).not.toBe(hashBefore);
    } finally {
      clearAnonDeviceId();
      if (prevLs === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      } else {
        (globalThis as { localStorage?: Storage }).localStorage = prevLs;
      }
    }
  });

  it("renders optional Taskero account as a collapsed foldout in PrivacyAndEngineTab and hides Play/iOS beta-APK copy", () => {
    const { bridge } = createFakeAulaBridge();
    const state = buildDemoState(TODAY);
    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        mode: "demo",
        session: state.session,
        needsReauth: false,
        childrenCount: 2,
        syncing: false,
        diagnostics: state.diagnostics,
        onRefreshAccount: noopAsync,
        onLogoutAccount: noopAsync,
        onLoginMitId: noopAsync,
        onSyncNow: noop,
        onLogout: noopAsync,
        onSwitchToDemo: noop,
        onWipeLocalData: noopAsync,
        onRemoveNoiseRule: noop,
        onResetNoiseFilter: noop,
      }),
    );

    expect(tabHtml).toContain('id="taskero-optional-account"');
    expect(tabHtml).toContain("Valgfri Taskero-konto (ikke påkrævet)");
    expect(tabHtml).not.toMatch(
      /<details[^>]*id="taskero-optional-account"[^>]*open/,
    );
    expect(tabHtml).not.toMatch(
      /abonnement|prøveperiode|skole-pioner|lemon\s*squeezy/i,
    );

    const playCard = renderToString(
      h(TaskeroAccountCard, {
        account: null,
        isIos: false,
        isPlayChannel: true,
        defaultOpen: true,
        onRefreshAccount: noopAsync,
        onLogoutAccount: noopAsync,
        onOpenExternalUrl: noop,
      }),
    );
    expect(playCard).not.toContain("Android beta-opdateringer");
    expect(playCard).not.toContain("taskero.dk");

    const signedInCard = renderToString(
      h(TaskeroAccountCard, {
        account: {
          token: "tok-1",
          email: "valgfri@eksempel.dk",
          plan: "free",
          planLabel: "Gratis",
          expiresAt: "2099-12-31T23:59:59.000Z",
          expiresAtMs: Date.parse("2099-12-31T23:59:59.000Z"),
          active: true,
          checkedAtMs: Date.now(),
        },
        defaultOpen: true,
        onRefreshAccount: noopAsync,
        onLogoutAccount: noopAsync,
        onDeleteAccount: async () => true,
      }),
    );
    expect(signedInCard).toContain("valgfri@eksempel.dk");
    expect(signedInCard).toContain("Gratis konto");
    expect(signedInCard).toContain("Slet min konto");
  });
});
