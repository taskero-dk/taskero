import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import type { SourceMessageView } from "../src/aula/source-message-lookup.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { BottomDockNav } from "../src/components/BottomDockNav.tsx";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { CompletionUndoToast } from "../src/components/CompletionUndoToast.tsx";
import { OverblikFloatingActions } from "../src/components/OverblikFloatingActions.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { TopHeader } from "../src/components/TopHeader.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-01";
const DEMO = buildDemoState(TODAY);
const MOBILE_SRC = resolve(process.cwd(), "apps/taskero-mobile/src");
const noop = () => undefined;
const BANNED_COPY =
  /\b(?:rolig|assistent|hjælp os forbedre|hvis du stadig driller)\b/i;

function extractCssVarNames(block: string): string[] {
  return [...block.matchAll(/(--[a-z0-9-]+)\s*:/gi)].map((m) => m[1] ?? "");
}

describe("QoL Visual, Layout, Dark-Mode, Accessibility & Danish Copy Audit", () => {
  it("app.css and App.tsx enforce overflow-x-clip, safe areas, and full dark-mode token parity", () => {
    const css = readFileSync(resolve(MOBILE_SRC, "styles/app.css"), "utf8");
    const appTsx = readFileSync(resolve(MOBILE_SRC, "App.tsx"), "utf8");

    expect(css).toContain("overflow-x: clip");
    expect(css).toContain(".safe-top");
    expect(css).toContain(".safe-bottom");
    expect(css).toContain(".safe-fab-bottom");
    expect(appTsx).toContain("overflow-x-clip");
    expect(appTsx).toContain("min-h-dvh");
    expect(appTsx).toContain("pb-32");

    const rootBlock = /:root\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    const darkBlock = /\.dark\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
    const rootVars = new Set(extractCssVarNames(rootBlock));
    const darkVars = new Set(extractCssVarNames(darkBlock));
    const semanticVars = [
      "--canvas",
      "--card",
      "--tinted",
      "--hairline",
      "--ink",
      "--ink-muted",
      "--ink-subtle",
      "--brand",
      "--brand-ink",
      "--pine",
      "--pine-ink",
      "--ok",
      "--clay",
      "--ochre",
      "--child-1",
      "--child-2",
      "--child-3",
      "--child-4",
      "--hero-bg",
      "--hero-border",
      "--nav-bg",
      "--nav-border",
    ];
    for (const v of semanticVars) {
      expect(rootVars.has(v), `missing ${v} in :root`).toBe(true);
      expect(darkVars.has(v), `missing ${v} in .dark`).toBe(true);
    }
  });

  it("TopHeader and BottomDockNav provide >=44px primary targets, ARIA states & overflow-safe child bar", () => {
    const state = DEMO;
    const headerHtml = renderToString(
      h(TopHeader, {
        mode: "live",
        session: {
          connected: true,
          authMode: "oauth",
          expiresAt: null,
          lastApiVersion: 23,
        },
        lastSyncAt: "2026-12-01T06:15:00Z",
        syncing: false,
        childrenList: state.children,
        selectedChild: "ALL",
        showTomorrow: false,
        isDark: false,
        activeTab: "overblik",
        todayIso: TODAY,
        onSelectChild: noop,
        onToggleTomorrow: noop,
        onSyncNow: noop,
        onToggleTheme: noop,
      }),
    );
    expect(headerHtml).toContain('aria-label="Skift tema"');
    expect(headerHtml).toContain('aria-label="Opdatér Aula"');
    expect(headerHtml).toContain("min-h-[44px] min-w-[44px]");
    expect(headerHtml).toContain("overflow-x-auto");
    expect(headerHtml).toContain('aria-pressed="false"');
    expect(headerHtml).toContain("I dag");
    expect(headerHtml).toContain("07:15");

    const dockHtml = renderToString(
      h(BottomDockNav, {
        activeTab: "kalender",
        hasSettingsAlert: true,
        onSelectTab: noop,
        onClearAulaFocus: noop,
      }),
    );
    for (const label of ["Overblik", "Aula", "Kalender", "Indstillinger"]) {
      expect(dockHtml).toContain(label);
    }
    expect(dockHtml).toContain("min-h-[54px]");
    expect(dockHtml.match(/aria-current="page"/g)).toHaveLength(1);
    expect(dockHtml).toContain('data-testid="settings-alert-dot"');
  });

  it("OverblikTab, FABs & CompletionUndoToast keep accessible roles, clear labels & non-overlapping geometry classes", () => {
    const state = DEMO;
    const overblikHtml = renderToString(
      h(OverblikTab, {
        todayIso: TODAY,
        now: "2026-12-01T07:15:00+01:00",
        actions: state.actions,
        checkedIds: [],
        presence: state.presence,
        childrenList: state.children,
        lessons: state.lessons,
        ugeplaner: state.ugeplaner,
        posts: state.posts,
        lunchMenus: state.lunchMenus,
        selectedChild: "ALL",
        showTomorrow: false,
        showTomorrowOverride: null,
        copiedBox: null,
        onToggleChecked: noop,
        onCopyMobilePay: noop,
        onOpenUrl: noop,
        onOpenIntake: noop,
        onOpenMissedReport: noop,
      }),
    );
    expect(overblikHtml).toContain("<h2");
    expect(overblikHtml).toContain('aria-label="Flere handlinger"');
    expect(overblikHtml).toContain("min-h-[44px]");
    expect(overblikHtml).toContain("safe-fab-bottom");
    expect(overblikHtml).toContain("Scan seddel");
    expect(overblikHtml).not.toMatch(BANNED_COPY);

    const compactFabHtml = renderToString(
      h(OverblikFloatingActions, {
        onOpenIntake: noop,
        onOpenMissedReport: noop,
        compact: true,
      }),
    );
    expect(compactFabHtml).toContain('aria-label="Scan seddel"');
    expect(compactFabHtml).toContain('aria-label="Mangler noget?"');
    expect(compactFabHtml).toContain("h-12 w-12");
    expect(compactFabHtml).toContain("h-11 w-11");

    const toastHtml = renderToString(
      h(CompletionUndoToast, {
        toast: { id: "a1", label: "Pakket ✓", title: "Regntøj" },
        onUndo: noop,
      }),
    );
    expect(toastHtml).toContain('role="status"');
    expect(toastHtml).toContain('aria-live="polite"');
    expect(toastHtml).toContain("max-w-[min(320px,calc(100vw-136px))]");
    expect(toastHtml).toContain("Fortryd");
  });

  it("AulaChannelsTab, CalendarEventsTab & PrivacyAndEngineTab render clean Danish UI across all tabs", () => {
    const state = DEMO;
    const { bridge } = createFakeAulaBridge();

    for (const sub of ["ugeplaner", "indbakke", "sfo", "skema"] as const) {
      const html = renderToString(
        h(AulaChannelsTab, {
          todayIso: TODAY,
          childrenList: state.children,
          presence: state.presence,
          sfoHistory: state.sfoHistory,
          ugeplaner: state.ugeplaner,
          threads: state.threads,
          posts: state.posts,
          lessons: state.lessons,
          meetings: state.meetings,
          birthdays: state.birthdays,
          actions: state.actions,
          seenKeys: [],
          selectedChild: "ALL",
          activeSubTab: sub,
          onMarkSeen: noop,
          onScanAttachment: async () => undefined,
          onOpenUrl: noop,
        }),
      );
      expect(html).toContain("grid-cols-4");
      expect(html).not.toMatch(BANNED_COPY);
    }

    const calHtml = renderToString(
      h(CalendarEventsTab, {
        todayIso: TODAY,
        actions: state.actions,
        checkedActionIds: [],
        meetings: state.meetings,
        birthdays: state.birthdays,
        selectedChild: "ALL",
        autoCalendarSync: true,
        selectedCalendarId: "cal-1",
        onOpenCalendarSettings: noop,
      }),
    );
    for (const d of ["Man", "Tir", "Ons", "Tor", "Fre", "Lør", "Søn"]) {
      expect(calHtml).toContain(d);
    }
    expect(calHtml).toContain("Google/Apple-kalendersynk: Aktiv ✓");
    expect(calHtml).not.toMatch(BANNED_COPY);

    const privacyHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: state.session,
        needsReauth: false,
        childrenCount: state.children.length,
        syncing: false,
        diagnostics: state.diagnostics,
        onRefreshAccount: async () => undefined,
        onLogoutAccount: async () => undefined,
        onOpenAccountGate: noop,
        onLoginMitId: async () => undefined,
        onSyncNow: noop,
        onLogout: async () => undefined,
        onSwitchToDemo: noop,
        onWipeLocalData: async () => undefined,
        onRemoveNoiseRule: noop,
        onResetNoiseFilter: noop,
        familyDisplay: {
          todayIso: TODAY,
          childrenList: state.children,
          childWeekSchedules: {},
          onSetChildWeekSchedule: noop,
          forceShowSfoTab: false,
          onToggleForceShowSfoTab: noop,
        },
      }),
    );
    expect(privacyHtml).toContain('aria-label="Ugeplan for Emil"');
    expect(privacyHtml).toContain("7/7 Samvær / Delebarn");
    expect(privacyHtml).toContain("Slet alle lokale data");
    expect(privacyHtml).toContain("Privatlivspolitik");
    expect(privacyHtml).toContain("Vilkår");
    expect(privacyHtml).not.toMatch(BANNED_COPY);
  });

  it("Modals and AccountGateScreen enforce dialog semantics, viewport height caps & accessible CTAs", () => {
    const state = DEMO;
    const { bridge } = createFakeAulaBridge();
    const src: SourceMessageView = {
      sourceKey: "post:1",
      kind: "post",
      title: "Juleklippedag i 0.A",
      childName: "Emil",
      senderOrAuthor: "Klasselærer",
      publishedAt: "2026-12-01T07:00:00Z",
      bodyText: "Husk guf til fællesbordet fredag.",
      cohortBadges: [],
      attachments: [],
      googleDocLinks: [],
      aulaTarget: null,
      matchedBy: "id",
    };

    const srcModalHtml = renderToString(
      h(SourceMessageModal, {
        source: src,
        bridge,
        mode: "demo",
        sessionConnected: false,
        apiVersion: 23,
        onClose: noop,
        onJumpToAula: noop,
        onOpenUrl: noop,
      }),
    );
    expect(srcModalHtml).toContain('role="dialog"');
    expect(srcModalHtml).toContain('aria-modal="true"');
    expect(srcModalHtml).toContain("max-h-[90dvh]");
    expect(srcModalHtml).toContain("min-h-[48px]");
    expect(srcModalHtml).toContain('aria-label="Del besked med medforælder"');

    const snapshotModalHtml = renderToString(
      h(BetaSnapshotPromptModal, {
        open: true,
        state,
        todayIso: TODAY,
        onClose: noop,
        onSendSnapshot: async () => ({ ok: true }),
      }),
    );
    expect(snapshotModalHtml).toContain('role="dialog"');
    expect(snapshotModalHtml).toContain('aria-modal="true"');
    expect(snapshotModalHtml).toContain("max-h-[90dvh]");
    expect(snapshotModalHtml).toContain("Se JSON-data");
    expect(snapshotModalHtml).toContain("min-h-[44px]");

    const reportModalHtml = renderToString(
      h(BetaReportModal, {
        target: {
          itemKind: "action",
          title: "Husk idrætstøj",
          assignedChild: "Emil",
          itemData: { title: "Husk idrætstøj" },
        },
        childrenList: state.children,
        accountToken: null,
        bridge,
        onClose: noop,
      }),
    );
    expect(reportModalHtml).toContain("max-h-[90dvh]");
    expect(reportModalHtml).toContain("Se JSON-data");
    expect(reportModalHtml).toContain('aria-label="Luk"');

    const gateHtml = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        busy: false,
        error: null,
        onLogin: async () => undefined,
        onRefresh: async () => null,
        onLogout: async () => undefined,
        onOpenExternalUrl: noop,
        onOpenDemoPreview: noop,
      }),
    );
    expect(gateHtml).toContain("Se interaktiv demo uden konto");
    expect(gateHtml).toContain("min-h-[52px]");
    expect(gateHtml).not.toMatch(BANNED_COPY);
  });
});
