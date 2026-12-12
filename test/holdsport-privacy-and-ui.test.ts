import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  scrubReportDataValue,
  stripRawTextFields,
} from "../src/auth/beta-report-scrub.ts";
import {
  createAnonContext,
  scrubSensitiveCredentials,
  scrubText,
} from "../src/auth/bundle-anonymizer.ts";
import { createBrowserFallbackBridge } from "../src/bridge/browser-fallback-bridge.ts";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { HoldsportSettingsCard } from "../src/components/HoldsportSettingsCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { buildHoldsportDemoState } from "../src/holdsport/holdsport-demo-fixtures.ts";
import { sanitizeHoldsportStateForStorage } from "../src/holdsport/holdsport-sync.ts";
import type { HoldsportController } from "../src/holdsport/useHoldsport.ts";
import {
  buildLocalBackupPayload,
  parseLocalBackupJson,
} from "../src/local-backup-helper.ts";
import type { TaskeroAppState } from "../src/types.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-11";
const BASE_DEMO = buildDemoState(TODAY);

function makeHoldsportController(
  mode: "off" | "demo" = "demo",
): HoldsportController {
  const state =
    mode === "demo"
      ? buildHoldsportDemoState(TODAY)
      : {
          ...buildHoldsportDemoState(TODAY),
          mode: "off" as const,
          activities: [],
        };
  return {
    state,
    syncing: false,
    notice: null,
    clearNotice: vi.fn(),
    toggleDemoMode: vi.fn(),
    connectLive: vi.fn(async () => true),
    disconnect: vi.fn(async () => undefined),
    syncNow: vi.fn(async () => undefined),
    toggleProfileEnabled: vi.fn(),
    linkProfileToChild: vi.fn(),
    toggleIncludeAdultProfile: vi.fn(),
    toggleSyncToPhoneCalendar: vi.fn(),
    respondToActivity: vi.fn(async () => undefined),
    wipeLocal: vi.fn(async () => undefined),
  };
}

describe("Holdsport strict zero-credential-leak privacy scrubbing", () => {
  it("never leaks passwords, Basic auth headers, or Holdsport payment URLs into beta reports", () => {
    const baseState = BASE_DEMO;
    const hsDemo = buildHoldsportDemoState(TODAY);
    const stateWithHs = { ...baseState, holdsport: hsDemo } as TaskeroAppState;

    const rawSecretPayload = {
      password: "SuperSecretPassword123!",
      holdsportPassword: "MyHoldsportPassword!",
      holdsportUsername: "mor@familie.dk",
      authorization: "Basic bW9yQGZhbWlsaWUuZGs6U3VwZXJTZWNyZXQ=",
      action_path:
        "https://www.holdsport.dk/activities/9004/pay?token=oneTimeSecret99",
      teamName: "26/27 U10 Piger",
      clubName: "Birkehøj IF",
      assigneeName: "Mads Hansen",
      comment:
        "Authorization: Basic c2VjcmV0OnBhc3M= og betal her https://www.holdsport.dk/pay?t=abc123",
    };

    // Even with anonymize=false, credentials & payment URLs MUST be redacted
    const ctxPlain = createAnonContext(stateWithHs, false);
    const scrubbedPlain = JSON.stringify(
      scrubReportDataValue(rawSecretPayload, ctxPlain),
    );
    expect(scrubbedPlain).not.toContain("SuperSecretPassword123!");
    expect(scrubbedPlain).not.toContain("MyHoldsportPassword!");
    expect(scrubbedPlain).not.toContain("bW9yQGZhbWlsaWUuZGs6");
    expect(scrubbedPlain).not.toContain("c2VjcmV0OnBhc3M=");
    expect(scrubbedPlain).not.toContain("oneTimeSecret99");
    expect(scrubbedPlain).not.toContain("https://www.holdsport.dk");

    // With anonymize=true, Holdsport team/club/member PII is ALSO tokenized
    const ctxAnon = createAnonContext(stateWithHs, true);
    const scrubbedAnon = JSON.stringify(
      scrubReportDataValue(rawSecretPayload, ctxAnon),
    );
    expect(scrubbedAnon).not.toContain("U10 Piger");
    expect(scrubbedAnon).not.toContain("Birkehøj IF");
    expect(scrubbedAnon).not.toContain("Mads Hansen");
    expect(scrubbedAnon).not.toContain("SuperSecretPassword123!");

    const stripped = JSON.stringify(stripRawTextFields(rawSecretPayload));
    expect(stripped).not.toContain("SuperSecretPassword123!");
    expect(stripped).not.toContain("oneTimeSecret99");
  });

  it("scrubs Holdsport credentials & URLs in bundle-anonymizer and local-backup-helper", () => {
    const text =
      "Fejl ved Authorization: Basic dXNlcjpwYXNz password=Hemmelig99 https://api.holdsport.dk/v1/profiles?token=xyz";
    const safe = scrubSensitiveCredentials(text);
    expect(safe).not.toContain("dXNlcjpwYXNz");
    expect(safe).not.toContain("Hemmelig99");
    expect(safe).not.toContain("token=xyz");

    const baseState = BASE_DEMO;
    const firstAction = baseState.actions[0];
    expect(firstAction).toBeDefined();
    if (!firstAction) return;
    const stateWithLeak = {
      ...baseState,
      manualActions: [
        {
          ...firstAction,
          id: "m-leak",
          title: "Betal https://www.holdsport.dk/pay?token=secret1",
          quote: "Authorization: Basic YWJjOjEyMw== password=TopSecret42",
          url: "https://www.holdsport.dk/pay?token=secret1",
        },
      ],
    };
    const backup = buildLocalBackupPayload({
      state: stateWithLeak,
      nowIso: "2026-12-11T10:00:00Z",
    });
    const backupJson = JSON.stringify(backup);
    expect(backupJson).not.toContain("secret1");
    expect(backupJson).not.toContain("YWJjOjEyMw==");
    expect(backupJson).not.toContain("TopSecret42");
    expect(backupJson).not.toContain("holdsport.dk");
    expect(backupJson).toContain("[holdsport-url]");

    const parsed = parseLocalBackupJson(backupJson);
    expect(parsed.ok).toBe(true);

    // Storage sanitizer strips any payment action_path before persisting HoldsportState
    const demo = buildHoldsportDemoState(TODAY);
    const payBtn = demo.activities[3]?.actions[0];
    expect(payBtn).toBeDefined();
    if (payBtn) {
      payBtn.path = "https://www.holdsport.dk/login?token=neverPersistMe";
    }
    const sanitized = sanitizeHoldsportStateForStorage(demo);
    expect(JSON.stringify(sanitized)).not.toContain("neverPersistMe");
  });

  it("scrubs Holdsport team names and club names via createAnonContext", () => {
    const baseState = BASE_DEMO;
    const hsDemo = buildHoldsportDemoState(TODAY);
    const ctx = createAnonContext(
      { ...baseState, holdsport: hsDemo } as TaskeroAppState,
      true,
    );
    const line = scrubText(
      ctx,
      "Freja spiller kamp for U10 Piger i Birkehøj IF mod Virum.",
    );
    expect(line).not.toContain("Freja");
    expect(line).not.toContain("U10 Piger");
    expect(line).not.toContain("Birkehøj IF");
  });
});

describe("Holdsport UI integration (Papir & Ler, zero em-dashes)", () => {
  it("renders HoldsportSettingsCard inside PrivacyAndEngineTab with local-only copy and Demo toggle", () => {
    const holdsport = makeHoldsportController("demo");
    const base = BASE_DEMO;
    const html = renderToString(
      h(PrivacyAndEngineTab, {
        bridge: createBrowserFallbackBridge(),
        account: null,
        isEntitled: false,
        mode: "demo",
        session: base.session,
        needsReauth: false,
        childrenCount: base.children.length,
        syncing: false,
        diagnostics: base.diagnostics,
        onRefreshAccount: vi.fn(async () => undefined),
        onLogoutAccount: vi.fn(async () => undefined),
        onOpenAccountGate: vi.fn(),
        onLoginMitId: vi.fn(async () => undefined),
        onSyncNow: vi.fn(),
        onLogout: vi.fn(async () => undefined),
        onSwitchToDemo: vi.fn(),
        onWipeLocalData: vi.fn(async () => undefined),
        onRemoveNoiseRule: vi.fn(),
        onResetNoiseFilter: vi.fn(),
        holdsport,
        aulaChildren: base.children,
      }),
    );
    expect(html).toContain("Holdsport / SportMember");
    expect(html).toContain("Kun lokalt på din enhed");
    expect(html).toContain("Slå Holdsport Demo fra");
    expect(html).toContain("Synk også Holdsport til telefonens kalender");
  });

  it("renders merged sport items & 1-tap RSVP buttons in OverblikTab and CalendarEventsTab", () => {
    const holdsport = makeHoldsportController("demo");
    const base = BASE_DEMO;

    const overblikHtml = renderToString(
      h(OverblikTab, {
        todayIso: TODAY,
        actions: base.actions,
        checkedIds: [],
        presence: base.presence,
        childrenList: base.children,
        lessons: base.lessons,
        ugeplaner: base.ugeplaner,
        posts: base.posts,
        lunchMenus: base.lunchMenus,
        selectedChild: "ALL",
        showTomorrow: false,
        copiedBox: null,
        onToggleChecked: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
        onOpenIntake: vi.fn(),
        holdsport,
      }),
    );
    expect(overblikHtml).toContain("Holdsport (næste 7 dage)");
    expect(overblikHtml).toContain("Kamp mod Virum-Sorgenfri");
    expect(overblikHtml).toContain("Mødetid 10:15 / kamp 11:00");
    expect(overblikHtml).toContain("Kage til holdet");
    expect(overblikHtml).toContain("Betal i Holdsport");

    const calHtml = renderToString(
      h(CalendarEventsTab, {
        todayIso: TODAY,
        actions: base.actions,
        meetings: base.meetings,
        birthdays: base.birthdays,
        holdsportState: holdsport.state,
        selectedChild: "ALL",
      }),
    );
    expect(calHtml).toContain("Kamp mod Virum-Sorgenfri");
    expect(calHtml).toContain("Lyngby Indendørsstævne");
  });

  it("contains zero em-dashes in all new Holdsport TS/TSX modules", () => {
    const files = [
      "src/holdsport/holdsport-types.ts",
      "src/holdsport/holdsport-quirks.ts",
      "src/holdsport/holdsport-client.ts",
      "src/holdsport/holdsport-mapper.ts",
      "src/holdsport/holdsport-projections.ts",
      "src/holdsport/holdsport-demo-fixtures.ts",
      "src/holdsport/holdsport-storage.ts",
      "src/holdsport/holdsport-sync.ts",
      "src/holdsport/useHoldsport.ts",
      "src/components/HoldsportSettingsCard.tsx",
      "src/components/OverblikHoldsportStrip.tsx",
      "src/bridge/holdsport-bridge-methods.ts",
    ];
    for (const rel of files) {
      const content = readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
      expect(content, `${rel} must not contain em-dash`).not.toContain("—");
    }
    // Also verify standalone HoldsportSettingsCard renders cleanly in off mode
    const offHtml = renderToString(
      h(HoldsportSettingsCard, {
        holdsport: makeHoldsportController("off"),
        aulaChildren: [],
        isNative: false,
      }),
    );
    expect(offHtml).toContain("Prøv Holdsport Demo");
    expect(offHtml).not.toContain("—");
  });
});
