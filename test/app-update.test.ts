import { h, type VNode } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  APP_VERSION,
  APP_VERSION_CODE,
} from "../src/auth/beta-feedback-api.ts";
import { createBrowserFallbackBridge } from "../src/bridge/native-bridge.ts";
import {
  AppUpdateBanner,
  AppUpdateCard,
  formatExpectedApkFilename,
  formatUpdateBuildLabel,
} from "../src/components/AppUpdateCard.tsx";
import { AppUpdateModal } from "../src/components/AppUpdateModal.tsx";
import { CalendarAndPushTab } from "../src/components/CalendarAndPushTab.tsx";
import type { AppUpdateStatus } from "../src/types.ts";
import {
  type AppUpdateController,
  formatApkMb,
  OTA_CHECK_INTERVAL_MS,
  parseAppUpdateEvent,
  shouldAutoCheckUpdate,
  shouldResetOtaBannerDismissed,
} from "../src/useAppUpdate.ts";

const collectText = (node: unknown): string =>
  node == null || typeof node === "boolean"
    ? ""
    : typeof node === "string" || typeof node === "number"
      ? String(node)
      : Array.isArray(node)
        ? node.map(collectText).join("")
        : typeof node === "object" && "props" in node
          ? ` ${collectText((node as VNode<{ children?: unknown }>).props?.children)} `
          : "";

const findButtons = (node: unknown): Array<VNode<Record<string, unknown>>> =>
  node == null || typeof node !== "object"
    ? []
    : Array.isArray(node)
      ? node.flatMap(findButtons)
      : [
          ...((node as VNode<Record<string, unknown>>).type === "button"
            ? [node as VNode<Record<string, unknown>>]
            : []),
          ...findButtons(
            (node as VNode<Record<string, unknown>>).props?.children,
          ),
        ];

function makeController(
  overrides: Partial<AppUpdateController> = {},
): AppUpdateController {
  return {
    isAndroid: true,
    isIos: false,
    status: {
      state: "available",
      currentVersionCode: APP_VERSION_CODE,
      currentVersionName: APP_VERSION,
      availableVersionCode: APP_VERSION_CODE + 1,
      availableVersionName: "0.3.23-beta",
      sizeBytes: 49_650_000,
      bytesDownloaded: 0,
      percent: 0,
      uploadedAt: "2026-11-27T18:00:00.000Z",
      canInstallPackages: true,
      hasDownloadedApk: false,
      error: null,
    },
    busy: false,
    bannerDismissed: false,
    modalOpen: false,
    checkNow: vi.fn(async () => undefined),
    downloadAndInstall: vi.fn(async () => undefined),
    installDownloaded: vi.fn(async () => undefined),
    dismissBanner: vi.fn(),
    dismissModal: vi.fn(),
    ...overrides,
  };
}

describe("taskero-mobile browser-ticket OTA helpers, UI & bridge fallback", () => {
  it("parses valid ota_update_progress events, throttles to 5m, and formats labels", () => {
    expect(parseAppUpdateEvent({ type: "gemma_model_progress" })).toBeNull();
    expect(
      parseAppUpdateEvent({
        type: "ota_update_progress",
        state: "browser_opened",
        currentVersionCode: 27,
        currentVersionName: "0.3.14-beta",
        availableVersionCode: 28,
        availableVersionName: "0.3.15-beta",
        sizeBytes: 49_650_000,
        canInstallPackages: true,
      }),
    ).toMatchObject({
      state: "browser_opened",
      currentVersionCode: 27,
      availableVersionCode: 28,
      sizeBytes: 49_650_000,
    });
    expect(
      parseAppUpdateEvent({ type: "ota_update_progress", state: "bad" })?.state,
    ).toBe("idle");

    expect(OTA_CHECK_INTERVAL_MS).toBe(5 * 60 * 1000);
    const nowMs = Date.parse("2026-11-27T12:00:00.000Z");
    expect([
      shouldAutoCheckUpdate(0, nowMs),
      shouldAutoCheckUpdate(nowMs - 60_000, nowMs),
      shouldAutoCheckUpdate(nowMs - OTA_CHECK_INTERVAL_MS + 1, nowMs),
      shouldAutoCheckUpdate(nowMs - OTA_CHECK_INTERVAL_MS, nowMs),
    ]).toEqual([true, false, false, true]);
    expect([
      formatApkMb(0),
      formatApkMb(49_650_000),
      formatUpdateBuildLabel("0.3.14-beta", 34),
      formatUpdateBuildLabel("v0.3.14-beta", 34),
      formatExpectedApkFilename("v0.3.14-beta", 34),
    ]).toEqual([
      "0,0 MB",
      "47,3 MB",
      "v0.3.14-beta · build 34",
      "v0.3.14-beta · build 34",
      "taskero-v0.3.14-beta-build34.apk",
    ]);
  });

  it("returns safe browser-fallback OTA status matching v0.3.23-beta (build 63)", async () => {
    expect([APP_VERSION, APP_VERSION_CODE]).toEqual(["0.3.23-beta", 63]);
    const bridge = createBrowserFallbackBridge();
    expect(await bridge.getAppUpdateStatus()).toMatchObject({
      state: "idle",
      currentVersionCode: 63,
      currentVersionName: "0.3.23-beta",
      canInstallPackages: true,
      hasDownloadedApk: false,
    });
    expect((await bridge.checkAppUpdate()).error).toContain("Android-appen");
    expect((await bridge.downloadAndInstallAppUpdate()).state).toBe("error");
  });

  it("renders browser-handoff banner, modal & card with build-jump, filename and Play Protect tip", () => {
    const nextCode = APP_VERSION_CODE + 1;
    const downloadAndInstall = vi.fn(async () => undefined);
    const dismissModal = vi.fn();
    const ctrl = makeController({
      downloadAndInstall,
      dismissModal,
      modalOpen: true,
    });

    const checkTokens = (txt: string, tokens: string[]) => {
      for (const s of tokens) expect(txt).toContain(s);
    };
    const banner = AppUpdateBanner({ appUpdate: ctrl });
    const bannerText = collectText(banner);
    checkTokens(bannerText, [
      `Ny opdatering klar: v0.3.23-beta · build ${nextCode}`,
      `Du har build ${APP_VERSION_CODE} · Henter taskero-v0.3.23-beta-build${nextCode}.apk (47,3 MB) i Chrome`,
      "Opdatér i browser",
    ]);
    expect(bannerText).not.toContain("Ukendte apps");
    const bannerBtns = findButtons(banner);
    expect(bannerBtns).toHaveLength(2);
    (bannerBtns[0]?.props.onClick as (() => void) | undefined)?.();
    expect(downloadAndInstall).toHaveBeenCalledTimes(1);

    const modal = AppUpdateModal({ appUpdate: ctrl });
    checkTokens(collectText(modal), [
      "📲 Ny Taskero-opdatering klar",
      `build ${APP_VERSION_CODE} → build ${nextCode}`,
      "v0.3.23-beta (47,3 MB)",
      `taskero-v0.3.23-beta-build${nextCode}.apk`,
    ]);
    const modalBtns = findButtons(modal);
    expect(modalBtns.map((b) => collectText(b).trim())).toEqual([
      "Hent og opdatér i browser",
      "Senere",
    ]);
    (modalBtns[1]?.props.onClick as (() => void) | undefined)?.();
    expect(dismissModal).toHaveBeenCalledTimes(1);

    const cardText = collectText(AppUpdateCard({ appUpdate: ctrl }));
    checkTokens(cardText, [
      `v0.3.23-beta · build ${APP_VERSION_CODE}`,
      `build ${nextCode} klar`,
      `taskero-v0.3.23-beta-build${nextCode}.apk`,
      "direkte i Chrome uden konto",
      "App-opdateringer virker automatisk uden konto",
      "0 Google push",
    ]);
    expect(cardText).not.toContain("Ukendte apps");
    expect(cardText).not.toContain("med din Taskero-konto");
    expect(cardText).not.toContain("lukket beta");
    expect(cardText).not.toContain("—");
    const modalText = collectText(modal);
    expect(modalText).toContain("helt uden konto");
    expect(modalText).not.toContain("lukket beta");
    expect(modalText).not.toContain("—");

    const opened = makeController({
      status: { ...(ctrl.status as AppUpdateStatus), state: "browser_opened" },
    });
    checkTokens(collectText(AppUpdateBanner({ appUpdate: opened })), [
      `Opdatering åbnet i browser: build ${nextCode}`,
      `Åbn filen taskero-v0.3.23-beta-build${nextCode}.apk i Overførsler`,
      "Åbn igen",
    ]);
    checkTokens(collectText(AppUpdateCard({ appUpdate: opened })), [
      `Åbnet i browser · build ${nextCode}`,
      "Åbn i browser igen",
    ]);
  });

  it("hides AppUpdateBanner when dismissed, hides Card/Modal on iOS, and guards Calendar copy", () => {
    const nextCode = APP_VERSION_CODE + 1;
    expect(
      AppUpdateBanner({ appUpdate: makeController({ bannerDismissed: true }) }),
    ).toBeNull();
    const iosCtrl = makeController({
      isAndroid: false,
      isIos: true,
      modalOpen: true,
    });
    expect(AppUpdateCard({ appUpdate: iosCtrl })).toBeNull();
    expect(AppUpdateModal({ appUpdate: iosCtrl })).toBeNull();
    expect(
      AppUpdateModal({ appUpdate: makeController({ modalOpen: false }) }),
    ).toBeNull();

    const availNext = makeController().status as AppUpdateStatus;
    const checking = {
      ...availNext,
      state: "checking" as const,
      availableVersionCode: null,
    };
    expect([
      shouldResetOtaBannerDismissed(availNext, false, null),
      shouldResetOtaBannerDismissed(availNext, false, nextCode),
      shouldResetOtaBannerDismissed(availNext, true, nextCode),
      shouldResetOtaBannerDismissed(availNext, false, APP_VERSION_CODE),
      shouldResetOtaBannerDismissed(checking, false, nextCode),
      shouldResetOtaBannerDismissed(checking, true, nextCode),
    ]).toEqual([true, false, true, true, false, true]);

    const noop = vi.fn();
    const asyncNoop = vi.fn(async () => undefined);
    const baseBridge = createBrowserFallbackBridge();
    const renderCal = (p: "android" | "ios") =>
      renderToString(
        h(CalendarAndPushTab, {
          bridge: {
            ...baseBridge,
            isAndroid: () => p === "android",
            isIos: () => p === "ios",
            getPlatform: () => p,
          },
          selectedCalendarId: null,
          autoCalendarSync: true,
          eveningWindowEnabled: true,
          backgroundSyncEnabled: true,
          lastCalendarSyncResult: null,
          onSelectCalendar: noop,
          onToggleAutoCalSync: noop,
          onToggleEveningWindow: noop,
          onToggleBackgroundSync: noop,
          onSyncCalendarNow: asyncNoop,
          onSendTestPush: asyncNoop,
        }),
      );
    expect(renderCal("android")).toContain("0 Google push");
    expect(renderCal("ios")).not.toContain("0 Google push");
  });
});
