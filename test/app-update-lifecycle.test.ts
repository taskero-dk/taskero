import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { h, options, render } from "preact";
import { describe, expect, it, vi } from "vitest";
import {
  APP_VERSION,
  APP_VERSION_CODE,
} from "../src/auth/beta-feedback-api.ts";
import { createBrowserFallbackBridge } from "../src/bridge/native-bridge.ts";
import type { AppUpdateStatus } from "../src/types.ts";
import {
  type AppUpdateController,
  OTA_CHECK_INTERVAL_MS,
  OTA_MODAL_SEEN_STORAGE_KEY,
  readLastSeenModalCode,
  shouldOpenOtaModal,
  useAppUpdate,
  writeLastSeenModalCode,
} from "../src/useAppUpdate.ts";

const MOBILE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("taskero-mobile OTA lifecycle, modal throttle & legal footer", () => {
  it("enforces cold-start check, 5-min throttle, one-shot modal, notification reopen & legal footer", async () => {
    const store = new Map<string, string>();
    const listeners = new Map<string, Set<(e: Event) => void>>();
    const on = (t: string, f: (e: Event) => void) =>
      (listeners.get(t) ?? listeners.set(t, new Set()).get(t))?.add(f);
    const off = (t: string, f: (e: Event) => void) =>
      listeners.get(t)?.delete(f);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    const fire = async (t: string, e: unknown) => {
      for (const fn of listeners.get(t) ?? []) fn(e as Event);
      await flush();
    };
    const g = globalThis as Record<string, unknown>;
    const prev = {
      ls: g.localStorage,
      win: g.window,
      doc: g.document,
      raf: options.requestAnimationFrame,
    };
    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, String(v)),
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    g.document = {
      visibilityState: "visible",
      createTextNode: (d: string) => ({ nodeType: 3, data: d }),
      addEventListener: on,
      removeEventListener: off,
    };
    g.window = { addEventListener: on, removeEventListener: off };

    const availNext: AppUpdateStatus = {
      state: "available",
      currentVersionCode: APP_VERSION_CODE,
      currentVersionName: APP_VERSION,
      availableVersionCode: APP_VERSION_CODE + 1,
      availableVersionName: "0.3.15-beta",
      sizeBytes: 49_650_000,
      bytesDownloaded: 0,
      percent: 0,
      uploadedAt: "2026-11-27T18:00:00.000Z",
      canInstallPackages: true,
      hasDownloadedApk: false,
      error: null,
    };
    const checkAppUpdate = vi.fn(async () => availNext);
    const bridge = {
      ...createBrowserFallbackBridge(),
      isAndroid: () => true,
      isIos: () => false,
      getAppUpdateStatus: vi.fn(async () => ({
        ...availNext,
        state: "idle" as const,
        availableVersionCode: null,
      })),
      checkAppUpdate,
      downloadAndInstallAppUpdate: vi.fn(async () => ({
        ...availNext,
        state: "browser_opened" as const,
      })),
    };
    const root = {
      nodeType: 1,
      childNodes: [] as unknown[],
      insertBefore: (n: unknown) => n,
      removeChild: (n: unknown) => n,
    } as unknown as Element;

    try {
      store.set("taskero-ota-last-check-v1", String(Date.now() - 10_000));
      let ctrl!: AppUpdateController;
      const Harness = () => {
        ctrl = useAppUpdate(bridge, true, true);
        return null;
      };
      render(h(Harness, null), root);
      await flush();
      expect(checkAppUpdate).toHaveBeenCalledTimes(1);
      expect([ctrl.modalOpen, ctrl.bannerDismissed]).toEqual([true, false]);

      ctrl.dismissModal();
      await flush();
      expect([ctrl.modalOpen, ctrl.bannerDismissed]).toEqual([false, false]);
      expect(readLastSeenModalCode()).toBe(APP_VERSION_CODE + 1);
      expect(shouldOpenOtaModal(availNext)).toBe(false);

      await fire("visibilitychange", {});
      expect(checkAppUpdate).toHaveBeenCalledTimes(1);

      store.set(
        "taskero-ota-last-check-v1",
        String(Date.now() - OTA_CHECK_INTERVAL_MS - 1),
      );
      await fire("visibilitychange", {});
      expect(checkAppUpdate).toHaveBeenCalledTimes(2);
      expect(ctrl.modalOpen).toBe(false);

      ctrl.dismissBanner();
      await flush();
      expect(ctrl.bannerDismissed).toBe(true);

      await fire("taskero:native-event", {
        detail: {
          type: "ota_update_progress",
          ...availNext,
          fromNotification: true,
        },
      });
      expect([ctrl.modalOpen, ctrl.bannerDismissed]).toEqual([true, false]);

      await ctrl.downloadAndInstall();
      await flush();
      expect([
        ctrl.modalOpen,
        ctrl.bannerDismissed,
        ctrl.status?.state,
      ]).toEqual([false, false, "browser_opened"]);

      writeLastSeenModalCode(APP_VERSION_CODE);
      expect(store.get(OTA_MODAL_SEEN_STORAGE_KEY)).toBe(
        String(APP_VERSION_CODE + 1),
      );

      const privacyTabSrc = readFileSync(
        join(MOBILE_ROOT, "src/components/PrivacyAndEngineTab.tsx"),
        "utf8",
      );
      expect(privacyTabSrc).toContain("<PrivacyAgplFooter");
      const footerNorm = readFileSync(
        join(MOBILE_ROOT, "src/components/PrivacyAgplFooter.tsx"),
        "utf8",
      ).replace(/\s+/g, " ");
      expect(footerNorm).toContain(
        "Taskero er et selvstændigt udviklet open source-forældreværktøj (AGPLv3 / MIT) og er hverken godkendt af, udviklet i samarbejde med eller tilknyttet KOMBIT A/S, Netcompany, Aula, MitID eller andre tredjepartstjenester.",
      );
      expect(readFileSync(join(MOBILE_ROOT, "src/App.tsx"), "utf8")).toContain(
        "<AppUpdateModal appUpdate={appUpdate} />",
      );

      // Account-free cold start (hasToken = false) still checks for Android beta updates
      render(null, root);
      await flush();
      store.clear();
      checkAppUpdate.mockClear();
      let freeCtrl!: AppUpdateController;
      const FreeHarness = () => {
        freeCtrl = useAppUpdate(bridge, true, false);
        return null;
      };
      render(h(FreeHarness, null), root);
      await flush();
      expect(checkAppUpdate).toHaveBeenCalledTimes(1);
      expect(freeCtrl.status?.state).toBe("available");
      expect(freeCtrl.modalOpen).toBe(true);

      // Play flavor (otaEnabled = false) suppresses checkAppUpdate even with hasToken = false
      render(null, root);
      await flush();
      store.clear();
      const playCheckSpy = vi.fn(async () => ({
        ...availNext,
        otaEnabled: false,
        state: "idle" as const,
      }));
      const playBridge = {
        ...bridge,
        getAppUpdateStatus: vi.fn(async () => ({
          ...availNext,
          otaEnabled: false,
          state: "idle" as const,
          availableVersionCode: null,
        })),
        checkAppUpdate: playCheckSpy,
      };
      let playCtrl!: AppUpdateController;
      const PlayHarness = () => {
        playCtrl = useAppUpdate(playBridge, true, false);
        return null;
      };
      render(h(PlayHarness, null), root);
      await flush();
      expect(playCheckSpy).not.toHaveBeenCalled();
      expect(playCtrl.status?.otaEnabled).toBe(false);
      expect(playCtrl.modalOpen).toBe(false);
    } finally {
      render(null, root);
      await flush();
      g.localStorage = prev.ls;
      g.window = prev.win;
      g.document = prev.doc;
      options.requestAnimationFrame = prev.raf;
    }
  });
});
