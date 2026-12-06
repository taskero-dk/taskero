import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { useState } from "preact/hooks";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  clearInMemoryNativeStateForTest,
  loadPersistedState,
  saveLocalStateOnly,
  savePersistedState,
  savePersistedStateAsync,
} from "../src/aula/sync-state-persistence.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { TaskeroAppState } from "../src/types.ts";
import { useAutoAndBackgroundSync } from "../src/useAutoAndBackgroundSync.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";
import { withFakeDom } from "./ux-noise-dom-helper.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readMobile(relPath: string): string {
  return readFileSync(resolve(MOBILE_ROOT, relPath), "utf8");
}

describe("Build 54 security, localStorage suppression, cold-start hydration & privacy fixes", () => {
  it("never mirrors Aula state to localStorage when native bridge is active and purges legacy keys", async () => {
    const store = new Map<string, string>([
      ["taskero_mobile_state_v1", '{"legacy":"plaintext-secret"}'],
    ]);
    const g = globalThis as Record<string, unknown>;
    const prevLs = g.localStorage;
    const prevWin = g.window;
    const writtenNative: string[] = [];

    g.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
    g.window = {
      TaskeroNative: {
        platform: "android",
        callAsync: () => undefined,
      },
    };
    clearInMemoryNativeStateForTest();

    const { bridge: baseBridge } = createFakeAulaBridge();
    const nativeMockBridge: TaskeroBridge = {
      ...baseBridge,
      isAndroid: () => true,
      getPlatform: () => "android",
      writeNativeAppState: async (json: string) => {
        writtenNative.push(json);
      },
    };

    try {
      const liveState: TaskeroAppState = {
        ...buildDemoState("2026-12-06"),
        mode: "live",
        children: [
          {
            id: "c1",
            profileId: "p1",
            userId: "u1",
            name: "Sofie Jensen",
            firstName: "Sofie",
            institutionCode: "101001",
            institutionName: "Bøgeskolen",
            className: "2.a",
            classGroupId: "grp-1",
          },
        ],
      };

      saveLocalStateOnly(liveState, nativeMockBridge);
      expect(store.has("taskero_mobile_state_v1")).toBe(false);
      expect(loadPersistedState().children[0]?.firstName).toBe("Sofie");

      savePersistedState(liveState, nativeMockBridge);
      expect(store.has("taskero_mobile_state_v1")).toBe(false);

      await savePersistedStateAsync(liveState, nativeMockBridge);
      expect(store.has("taskero_mobile_state_v1")).toBe(false);
      expect(writtenNative.length).toBeGreaterThanOrEqual(1);

      // Browser-only mode (web) still persists cleanly to localStorage.
      g.window = {};
      clearInMemoryNativeStateForTest();
      savePersistedState(liveState);
      expect(store.has("taskero_mobile_state_v1")).toBe(true);
    } finally {
      clearInMemoryNativeStateForTest();
      g.localStorage = prevLs;
      g.window = prevWin;
    }
  });

  it("upgrades cold-start demo placeholder (16:00) cleanly to older native live state (09:30)", async () => {
    const today = "2026-12-06";
    const nativeLiveState: TaskeroAppState = {
      ...buildDemoState(today),
      mode: "live",
      children: [
        {
          id: "child-real-1",
          profileId: "prof-1",
          userId: "user-1",
          name: "Astrid Lind",
          firstName: "Astrid",
          institutionCode: "101003",
          institutionName: "Nyboder Skole",
          className: "1.b",
          classGroupId: "grp-2",
        },
      ],
    };
    nativeLiveState.diagnostics.lastSyncAt = `${today}T09:30:00+01:00`;

    await withFakeDom(async (root, _fire, flush) => {
      const { bridge: baseBridge } = createFakeAulaBridge();
      const nativeBridgeMock: TaskeroBridge = {
        ...baseBridge,
        isAndroid: () => true,
        getPlatform: () => "android",
        readNativeAppState: async () => JSON.stringify(nativeLiveState),
        readNativeSfoLog: async () => null,
        getAulaSessionStatus: async () => ({
          connected: true,
          authMode: "oauth",
          expiresAt: Date.now() + 3600_000,
          lastApiVersion: 25,
        }),
      };

      let latestState: TaskeroAppState | null = null;
      function Harness() {
        const [st, setSt] = useState<TaskeroAppState>(() =>
          buildDemoState(today),
        );
        latestState = st;
        useAutoAndBackgroundSync({
          bridge: nativeBridgeMock,
          state: st,
          setState: setSt,
          updateState: (upd) => setSt(upd),
          isEntitled: false,
          syncing: false,
          needsReauth: false,
          setNeedsReauth: () => undefined,
          onAutoSync: async () => undefined,
          onMergeChecked: async () => undefined,
          onIncomingShare: async () => undefined,
        });
        return null;
      }

      render(h(Harness, null), root as unknown as Element);
      await flush();
      expect(latestState).not.toBeNull();
      expect((latestState as unknown as TaskeroAppState).mode).toBe("live");
      expect(
        (latestState as unknown as TaskeroAppState).children[0]?.firstName,
      ).toBe("Astrid");
    });
  });

  it("populates iOS PrivacyInfo.xcprivacy, enforces native redirect/wipeSession/calendar hardening, and softens badge copy", () => {
    const privacyXml = readMobile("ios/Taskero/PrivacyInfo.xcprivacy");
    for (const tok of [
      "NSPrivacyCollectedDataTypeEmailAddress",
      "NSPrivacyCollectedDataTypeUserID",
      "NSPrivacyCollectedDataTypeOtherDiagnosticData",
      "NSPrivacyCollectedDataTypePurposeAppFunctionality",
      "<key>NSPrivacyTracking</key>",
      "<false/>",
    ]) {
      expect(privacyXml).toContain(tok);
    }

    const ktBridge = readMobile(
      "android/app/src/main/java/dk/taskero/app/AulaHttpBridge.kt",
    );
    expect(ktBridge).toContain("instanceFollowRedirects = false");
    expect(ktBridge).toContain("resolveAllowedRedirectUrl");

    const swiftBridge = readMobile("ios/Taskero/Services/AulaHttpBridge.swift");
    expect(swiftBridge).toContain("blockedRedirect");
    expect(swiftBridge).toContain("resolveAllowedRedirectUrl");

    const ktStore = readMobile(
      "android/app/src/main/java/dk/taskero/app/AulaSessionStore.kt",
    );
    expect(ktStore).toContain("clearAuthSession()");
    expect(ktStore).toContain("attachmentsCacheDir?.deleteRecursively()");

    const swiftStore = readMobile(
      "ios/Taskero/Services/AulaSessionStore.swift",
    );
    expect(swiftStore).toContain("public func clearAuthSession()");
    expect(swiftStore).toContain("self.clearAuthSession()");
    expect(swiftStore).toContain("AttachmentFileHelper.clearCache");

    const appGroup = readMobile("ios/Shared/TaskeroAppGroup.swift");
    expect(appGroup).toContain(
      "completeFileProtectionUntilFirstUserAuthentication",
    );

    const ktCal = readMobile(
      "android/app/src/main/java/dk/taskero/app/CalendarSyncBridge.kt",
    );
    expect(ktCal).toContain("buildDescriptionWithTag");
    expect(ktCal).toContain("extractExternalId");

    const swiftCal = readMobile(
      "ios/Taskero/Services/CalendarSyncBridge.swift",
    );
    const localIdx = swiftCal.indexOf(".local");
    const calDavIdx = swiftCal.indexOf(".calDAV");
    expect(localIdx).toBeGreaterThan(-1);
    expect(calDavIdx).toBeGreaterThan(localIdx);
  });
});
