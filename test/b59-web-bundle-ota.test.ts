import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatWebBundleSize,
  parseWebBundleEvent,
  resetWebBundleStoreForTests,
  shouldAutoCheckWebBundle,
  WEB_BUNDLE_CHECK_INTERVAL_MS,
} from "../src/useWebBundleUpdate.ts";

describe("Build 59 Android beta web-bundle hot-update helpers", () => {
  beforeEach(() => {
    resetWebBundleStoreForTests();
  });

  it("formats compact Danish byte sizes for KB and MB bundles", () => {
    expect(formatWebBundleSize(0)).toBe("0 KB");
    expect(formatWebBundleSize(270_400)).toBe("264 KB");
    expect(formatWebBundleSize(512_000)).toBe("500 KB");
    expect(formatWebBundleSize(1_572_864)).toBe("1,5 MB");
  });

  it("parses valid web_bundle_update native events and ignores unrelated events", () => {
    expect(
      parseWebBundleEvent({ type: "ota_update_progress", state: "available" }),
    ).toBeNull();

    const parsed = parseWebBundleEvent({
      type: "web_bundle_update",
      otaEnabled: true,
      state: "ready_to_reload",
      nativeVersionCode: 59,
      nativeVersionName: "0.3.19-beta",
      activeBundleVersion: 0,
      activeBundleLabel: null,
      pendingBundleVersion: 5901,
      pendingBundleLabel: "0.3.19-beta.1",
      sizeBytes: 270400,
      notes: "Hurtig Meebook-rettelse",
      error: null,
    });
    expect(parsed).toEqual({
      otaEnabled: true,
      state: "ready_to_reload",
      nativeVersionCode: 59,
      nativeVersionName: "0.3.19-beta",
      activeBundleVersion: 0,
      activeBundleLabel: null,
      pendingBundleVersion: 5901,
      pendingBundleLabel: "0.3.19-beta.1",
      sizeBytes: 270400,
      notes: "Hurtig Meebook-rettelse",
      error: null,
    });
  });

  it("forces otaEnabled=false when native event omits or disables beta OTA", () => {
    const parsed = parseWebBundleEvent({
      type: "web_bundle_update",
      otaEnabled: false,
      state: "idle",
      nativeVersionCode: 59,
      nativeVersionName: "0.3.19",
    });
    expect(parsed?.otaEnabled).toBe(false);
    expect(parsed?.state).toBe("idle");
  });

  it("throttles automatic checks using the 5-minute interval", () => {
    const now = 1_765_000_000_000;
    expect(shouldAutoCheckWebBundle(0, now)).toBe(true);
    expect(shouldAutoCheckWebBundle(now - 60_000, now)).toBe(false);
    expect(
      shouldAutoCheckWebBundle(now - WEB_BUNDLE_CHECK_INTERVAL_MS, now),
    ).toBe(true);
  });

  it("invokes confirmWebBundleBoot safely via browser fallback without throwing", async () => {
    const spy = vi.fn();
    const { webBundleBridge } = await import(
      "../src/bridge/web-bundle-bridge.ts"
    );
    expect(webBundleBridge.isAndroid()).toBe(false);
    expect(await webBundleBridge.confirmWebBundleBoot()).toBe(false);
    expect(await webBundleBridge.reloadWebApp()).toBe(false);
    const st = await webBundleBridge.getWebBundleStatus();
    expect(st.otaEnabled).toBe(false);
    expect(st.state).toBe("idle");
    expect(spy).not.toHaveBeenCalled();
  });
});
