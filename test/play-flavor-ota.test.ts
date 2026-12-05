import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { APP_VERSION, APP_VERSION_CODE } from "../src/app-version.ts";
import {
  AppUpdateBanner,
  AppUpdateCard,
} from "../src/components/AppUpdateCard.tsx";
import type { AppUpdateStatus } from "../src/types.ts";
import type { AppUpdateController } from "../src/useAppUpdate.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function makePlayController(
  statusOverrides: Partial<AppUpdateStatus> = {},
): AppUpdateController {
  return {
    isAndroid: true,
    isIos: false,
    status: {
      state: "available",
      currentVersionCode: APP_VERSION_CODE,
      currentVersionName: APP_VERSION,
      availableVersionCode: APP_VERSION_CODE + 1,
      availableVersionName: APP_VERSION,
      sizeBytes: 112_533_324,
      bytesDownloaded: 0,
      percent: 0,
      uploadedAt: "2026-12-02T11:00:00.000Z",
      canInstallPackages: false,
      hasDownloadedApk: false,
      otaEnabled: false,
      error: null,
      ...statusOverrides,
    },
    busy: false,
    bannerDismissed: false,
    modalOpen: false,
    checkNow: vi.fn(async () => undefined),
    downloadAndInstall: vi.fn(async () => undefined),
    installDownloaded: vi.fn(async () => undefined),
    dismissBanner: vi.fn(),
    dismissModal: vi.fn(),
  };
}

describe("Android Google Play flavor (`otaEnabled: false`) separation", () => {
  it("hides AppUpdateBanner and AppUpdateCard completely when otaEnabled === false", () => {
    const playCtrl = makePlayController();
    expect(renderToString(h(AppUpdateBanner, { appUpdate: playCtrl }))).toBe(
      "",
    );
    expect(renderToString(h(AppUpdateCard, { appUpdate: playCtrl }))).toBe("");

    const betaCtrl = makePlayController({ otaEnabled: true });
    expect(
      renderToString(h(AppUpdateBanner, { appUpdate: betaCtrl })),
    ).toContain("Opdatér i browser");
    expect(renderToString(h(AppUpdateCard, { appUpdate: betaCtrl }))).toContain(
      "App-opdatering",
    );
  });

  it("configures beta and play productFlavors + testDebugUnitTest alias in build.gradle.kts", () => {
    const gradle = readFileSync(
      resolve(MOBILE_ROOT, "android/app/build.gradle.kts"),
      "utf8",
    );
    expect(gradle).toContain("buildConfig = true");
    expect(gradle).toContain('flavorDimensions += "distribution"');
    expect(gradle).toContain('create("beta")');
    expect(gradle).toContain('create("play")');
    expect(gradle).toContain(
      'buildConfigField("boolean", "ENABLE_BETA_OTA", "true")',
    );
    expect(gradle).toContain(
      'buildConfigField("boolean", "ENABLE_BETA_OTA", "false")',
    );
    expect(gradle).toContain('tasks.register("testDebugUnitTest")');
    expect(gradle).toContain("testBetaDebugUnitTest");
    expect(gradle).toContain("testPlayDebugUnitTest");
  });
});
