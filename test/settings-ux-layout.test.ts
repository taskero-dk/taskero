import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  FamilyDisplaySettingsCard,
  openCalendarSettingsTab,
} from "../src/components/FamilyDisplaySettingsCard.tsx";
import { LocalBackupCard } from "../src/components/LocalBackupCard.tsx";
import { NoiseLearningCard } from "../src/components/NoiseLearningCard.tsx";
import { PrivacyAdvancedFoldout } from "../src/components/PrivacyAdvancedFoldout.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import type { HoldsportController } from "../src/holdsport/useHoldsport.ts";
import type {
  AulaChild,
  AulaSessionStatus,
  DeviceInfo,
  SyncDiagnostics,
  UserNoiseProfile,
} from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(import.meta.dirname, "..");
const TODAY = "2026-11-26";
const noop = () => undefined;
const asyncNoop = async () => undefined;

const SESSION: AulaSessionStatus = {
  connected: true,
  authMode: "oauth",
  expiresAt: null,
  lastApiVersion: 23,
};

const DIAGNOSTICS: SyncDiagnostics = {
  lastSyncAt: "2026-11-26T08:00:00.000Z",
  apiVersion: 23,
  lastError: null,
  cacheHits: 12,
  cacheMisses: 1,
  channels: ["ugeplan", "opslag"],
  providers: ["easyiq"],
  aiEngine: "Dansk Hybrid + Core ML",
  logLines: [],
};

function makeChild(overrides: Partial<AulaChild> = {}): AulaChild {
  return {
    id: "101",
    userId: "u-101",
    profileId: "p-101",
    name: "Emil Hansen",
    firstName: "Emil",
    className: "3.A",
    classGroupId: "g-3a",
    institutionName: "Byskolen",
    institutionCode: "123456",
    ...overrides,
  };
}

function makeHoldsport(mode: "off" | "demo" | "live"): HoldsportController {
  return {
    state: {
      mode,
      connected: mode === "live",
      profiles: [],
      activities: [],
      includeAdultProfile: false,
      syncToPhoneCalendar: false,
      lastSyncAt: mode === "live" ? "2026-11-26T08:00:00.000Z" : null,
      lastError: null,
      retryAfterUntilMs: null,
      notes: [],
      etags: {},
    },
    syncing: false,
    notice: null,
    connectLive: async () => true,
    disconnect: asyncNoop,
    toggleDemoMode: noop,
    syncNow: asyncNoop,
    toggleProfileEnabled: noop,
    linkProfileToChild: noop,
    toggleIncludeAdultProfile: noop,
    toggleSyncToPhoneCalendar: noop,
    respondToActivity: asyncNoop,
    wipeLocal: asyncNoop,
    clearNotice: noop,
  };
}

function assertDetailsClosedByDefault(html: string, id: string): void {
  const match = html.match(new RegExp(`<details[^>]*id="${id}"[^>]*>`));
  expect(match, `missing <details id="${id}">`).not.toBeNull();
  expect(
    match?.[0],
    `<details id="${id}"> must be closed by default`,
  ).not.toMatch(/\sopen(?:=|\s|>)/);
}

describe("Settings UX & IA layout cleanup", () => {
  it("orders Settings parent-first with delebarn lower down and all secondary disclosures closed by default", () => {
    const { bridge } = createFakeAulaBridge();
    const children = [
      makeChild({ id: "101", firstName: "Emil", className: "3.A" }),
      makeChild({ id: "102", firstName: "Freja", className: "1.B" }),
    ];
    const html = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: true,
        mode: "live",
        session: SESSION,
        needsReauth: false,
        childrenCount: children.length,
        syncing: false,
        diagnostics: DIAGNOSTICS,
        onRefreshAccount: asyncNoop,
        onLogoutAccount: asyncNoop,
        onLoginMitId: asyncNoop,
        onSyncNow: noop,
        onLogout: asyncNoop,
        onSwitchToDemo: noop,
        onWipeLocalData: asyncNoop,
        onRemoveNoiseRule: noop,
        onResetNoiseFilter: noop,
        calendarPush: {
          bridge,
          selectedCalendarId: "cal-1",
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
        },
        holdsport: makeHoldsport("live"),
        aulaChildren: children,
        familyDisplay: {
          todayIso: TODAY,
          childrenList: children,
          childWeekSchedules: {},
          onSetChildWeekSchedule: noop,
          forceShowSfoTab: false,
          onToggleForceShowSfoTab: noop,
        },
      }),
    );

    const expectedOrder = [
      "Aula forbundet ✓",
      "Synk &amp; integrationer",
      'id="taskero-calendar-settings"',
      'id="taskero-holdsport-settings"',
      "Visning &amp; familie",
      'id="taskero-noise-settings"',
      'id="taskero-family-display-settings"',
      "Backup, konto &amp; data",
      'id="taskero-local-backup-settings"',
      'id="taskero-optional-account"',
      "Diagnose, Beta &amp; Data",
      "Avanceret &amp; Beta-værktøjer",
    ];
    let prevIdx = -1;
    for (const marker of expectedOrder) {
      const idx = html.indexOf(marker);
      expect(idx, `missing marker: ${marker}`).toBeGreaterThan(-1);
      expect(
        idx,
        `expected "${marker}" to appear after previous section`,
      ).toBeGreaterThan(prevIdx);
      prevIdx = idx;
    }

    for (const id of [
      "taskero-calendar-settings",
      "taskero-holdsport-settings",
      "taskero-noise-settings",
      "taskero-family-display-settings",
      "taskero-local-backup-settings",
      "taskero-optional-account",
    ]) {
      assertDetailsClosedByDefault(html, id);
    }

    // Deduplicated diagnostics footer: Privatlivspolitik & Vilkår appear once inside Diagnose, Beta & Data
    const diagSlice = html.slice(html.indexOf("Diagnose, Beta &amp; Data"));
    expect(diagSlice.match(/>Privatlivspolitik</g)?.length).toBe(1);
    expect(diagSlice.match(/>Vilkår</g)?.length).toBe(1);
  });

  it("renders FamilyDisplaySettingsCard collapsed by default with all 4 smart status pill states", () => {
    const kids = [makeChild({ firstName: "Emil", className: "8.A" })];
    const cases: Array<
      [string, Record<string, "all" | "even" | "odd">, boolean, string]
    > = [
      ["default", {}, false, "Alle uger"],
      ["7/7 active", { emil: "odd" }, false, "Tilpasset (7/7)"],
      ["SFO forced only", {}, true, "SFO tvunget"],
      ["7/7 + SFO forced", { emil: "even" }, true, "7/7 aktiv · SFO"],
    ];

    for (const [name, schedules, forceSfo, expectedPill] of cases) {
      const html = renderToString(
        h(FamilyDisplaySettingsCard, {
          todayIso: TODAY,
          childrenList: kids,
          childWeekSchedules: schedules,
          onSetChildWeekSchedule: noop,
          forceShowSfoTab: forceSfo,
          onToggleForceShowSfoTab: noop,
        }),
      );
      assertDetailsClosedByDefault(html, "taskero-family-display-settings");
      expect(html, name).toContain("Delebarn, samvær &amp; visning");
      expect(html, name).toContain("min-h-[44px]");
      expect(html, name).toContain(`>${expectedPill}<`);
    }
  });

  it("renders compact summary pills on NoiseLearningCard and LocalBackupCard", () => {
    const emptyNoise = renderToString(
      h(NoiseLearningCard, { onRemoveRule: noop, onResetFilter: noop }),
    );
    assertDetailsClosedByDefault(emptyNoise, "taskero-noise-settings");
    expect(emptyNoise).toContain(">Standard<");

    const dismissedOnly: UserNoiseProfile = {
      dismissedIds: ["a1", "a2"],
      flagEvents: [],
      learnedRules: [],
    };
    const dismissedHtml = renderToString(
      h(NoiseLearningCard, {
        noiseProfile: dismissedOnly,
        onRemoveRule: noop,
        onResetFilter: noop,
      }),
    );
    expect(dismissedHtml).toContain(">2 skjult<");

    const withRules: UserNoiseProfile = {
      dismissedIds: ["a1"],
      flagEvents: [],
      learnedRules: [
        {
          id: "r1",
          label: "Nyhedsbrev",
          stems: ["nyhedsbrev"],
          source: "post",
          matchCount: 2,
          createdAt: "2026-11-20T08:00:00.000Z",
          lastMatchedAt: "2026-11-21T08:00:00.000Z",
        },
      ],
    };
    const rulesHtml = renderToString(
      h(NoiseLearningCard, {
        noiseProfile: withRules,
        onRemoveRule: noop,
        onResetFilter: noop,
      }),
    );
    expect(rulesHtml).toContain(">1 regel<");

    const emptyBackup = renderToString(
      h(LocalBackupCard, { manualSlipsCount: 0 }),
    );
    assertDetailsClosedByDefault(emptyBackup, "taskero-local-backup-settings");
    expect(emptyBackup).toContain(">JSON<");

    const populatedBackup = renderToString(
      h(LocalBackupCard, { noiseProfile: withRules, manualSlipsCount: 3 }),
    );
    expect(populatedBackup).toContain(">1r · 3s<");
  });

  it("preserves openCalendarSettingsTab behavior and wires Apple Intelligence sync props cleanly", () => {
    const setTab = vi.fn();
    const fakeEl = { open: false, scrollIntoView: vi.fn() };
    const origDoc = globalThis.document;
    const origRaf = globalThis.requestAnimationFrame;
    vi.useFakeTimers();
    try {
      globalThis.document = {
        getElementById: (id: string) =>
          id === "taskero-calendar-settings" ? fakeEl : null,
      } as unknown as Document;
      globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
        cb(0);
        return 1;
      }) as typeof requestAnimationFrame;

      openCalendarSettingsTab(setTab);
      vi.runAllTimers();
      expect(setTab).toHaveBeenCalledWith("privatliv");
      expect(fakeEl.open).toBe(true);
      expect(fakeEl.scrollIntoView).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "start",
      });
    } finally {
      vi.useRealTimers();
      globalThis.document = origDoc;
      globalThis.requestAnimationFrame = origRaf;
    }

    // Verify Apple Intelligence prop propagation into IosEngineStatusCard via PrivacyAdvancedFoldout
    const { bridge } = createFakeAulaBridge();
    const iosBridge = {
      ...bridge,
      isIos: () => true,
      isAndroid: () => false,
      getPlatform: () => "ios" as const,
    };
    const iosDevInfo: DeviceInfo = {
      platform: "ios",
      ramGb: 8,
      sdkInt: 26,
      osVersion: "26.0",
      modelPath: "apple-intelligence://foundation-models",
      hasCalendarPerm: true,
      hasNotificationPerm: true,
    };
    const offHtml = renderToString(
      h(PrivacyAdvancedFoldout, {
        bridge: iosBridge,
        devInfo: iosDevInfo,
        diagnostics: DIAGNOSTICS,
        onDeviceInfoChange: noop,
        appleIntelligenceSyncEnabled: false,
        onToggleAppleIntelligenceSync: noop,
      }),
    );
    expect(offHtml).toContain(
      "Apple Intelligence klar · slået fra til Aula-synk",
    );
    expect(offHtml).toContain(
      "Brug Apple Intelligence til Aula-synk (eksperimentel)",
    );
    expect(offHtml).not.toMatch(/type="checkbox"[^>]*checked/);

    const onHtml = renderToString(
      h(PrivacyAdvancedFoldout, {
        bridge: iosBridge,
        devInfo: iosDevInfo,
        diagnostics: DIAGNOSTICS,
        onDeviceInfoChange: noop,
        appleIntelligenceSyncEnabled: true,
        onToggleAppleIntelligenceSync: noop,
      }),
    );
    expect(onHtml).toContain(
      "Apple Intelligence aktiv til Aula-synk (eksperimentel)",
    );
    expect(onHtml).toContain("sikkerhedsnet");
    expect(onHtml).toMatch(/type="checkbox"[^>]*checked/);

    // Verify App.tsx wires both props down to PrivacyAndEngineTab
    const appSrc = readFileSync(resolve(MOBILE_ROOT, "src/App.tsx"), "utf8");
    expect(appSrc).toContain("appleIntelligenceSyncEnabled={Boolean(");
    expect(appSrc).toContain("onToggleAppleIntelligenceSync={(enabled) =>");
  });

  it("enforces < 400 line caps and zero em-dashes across edited Settings files", () => {
    const files: Array<[string, number]> = [
      ["src/App.tsx", 400],
      ["src/components/PrivacyAndEngineTab.tsx", 390],
      ["src/components/SettingsWipeDataRow.tsx", 400],
      ["src/components/FamilyDisplaySettingsCard.tsx", 400],
      ["src/components/NoiseLearningCard.tsx", 400],
      ["src/components/HoldsportSettingsCard.tsx", 400],
      ["src/components/LocalBackupCard.tsx", 400],
      ["src/components/PrivacyAdvancedFoldout.tsx", 400],
      ["test/settings-ux-layout.test.ts", 400],
    ];
    for (const [rel, cap] of files) {
      const content = readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
      expect(content.split("\n").length, rel).toBeLessThan(cap);
      if (rel.startsWith("src/")) {
        expect(content, `${rel} must not contain em-dash`).not.toContain("—");
      }
    }
  });
});
