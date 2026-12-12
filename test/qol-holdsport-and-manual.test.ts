import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCalendarSlimEvents } from "../src/aula/calendar-events-model.ts";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import {
  scrubReportDataValue,
  stripRawTextFields,
} from "../src/auth/beta-report-scrub.ts";
import { createAnonContext } from "../src/auth/bundle-anonymizer.ts";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { CompletionUndoToast } from "../src/components/CompletionUndoToast.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { filterHeroPresence } from "../src/components/overblik-tab-helpers.ts";
import {
  formatSyncClockLabel,
  TopHeader,
} from "../src/components/TopHeader.tsx";
import {
  performWipeAllReset,
  resolveTopHeaderDayFlip,
} from "../src/controller-action-helpers.ts";
import { buildHoldsportDemoState } from "../src/holdsport/holdsport-demo-fixtures.ts";
import {
  HOLDSPORT_STORAGE_KEY,
  loadHoldsportState,
  saveHoldsportState,
} from "../src/holdsport/holdsport-storage.ts";
import type { HoldsportController } from "../src/holdsport/useHoldsport.ts";
import {
  applyLocalBackup,
  buildLocalBackupPayload,
  parseLocalBackupJson,
} from "../src/local-backup-helper.ts";
import { projectManualRemindersToActions } from "../src/manual/manual-reminders-projector.ts";
import {
  loadManualReminders,
  MANUAL_REMINDERS_STORAGE_KEY,
  upsertManualReminder,
} from "../src/manual/manual-reminders-storage.ts";
import type { ManualReminderRule } from "../src/manual/manual-reminders-types.ts";
import type { ManualRemindersController } from "../src/manual/useManualReminders.ts";
import type { ChildPresence, TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-01"; // Tuesday, ISO W49 (odd week)
const DEMO = buildDemoState(TODAY);
const noop = () => undefined;
const asyncNoop = async () => undefined;
const hasAll = (s: string, tok: string) =>
  tok.split("|").every((t) => s.includes(t));

function installMemoryStorage() {
  const m = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => m.set(k, v),
    removeItem: (k: string) => m.delete(k),
    clear: () => m.clear(),
  });
}

const stub = <T>(base: Record<string, unknown>, fb: unknown): T =>
  new Proxy(base, { get: (t, k) => (k in t ? t[k as string] : fb) }) as T;
const mkHs = (iso: string) =>
  stub<HoldsportController>(
    { state: buildHoldsportDemoState(iso), syncing: false, notice: null },
    asyncNoop,
  );
const mkMan = (rules: ManualReminderRule[]) =>
  stub<ManualRemindersController>({ rules, modalOpen: false }, noop);
const mkP = (
  childId: string,
  childName: string,
  location: string,
  statusLabel = "Til stede",
  isPickedUp = false,
): ChildPresence =>
  stub<ChildPresence>(
    {
      childId,
      childName,
      statusCode: isPickedUp ? 8 : 3,
      statusLabel,
      location,
      checkInTime: "08:00",
      checkOutTime: isPickedUp ? "14:15" : null,
      isPickedUp,
    },
    null,
  );
const renderOverblik = (
  d: TaskeroAppState,
  extra: Partial<Parameters<typeof OverblikTab>[0]> = {},
) =>
  renderToString(
    h(OverblikTab, {
      ...d,
      todayIso: TODAY,
      now: "2026-12-01T07:30:00+01:00",
      checkedIds: [],
      childrenList: d.children,
      selectedChild: "ALL",
      showTomorrow: false,
      copiedBox: null,
      onToggleChecked: noop,
      onCopyMobilePay: noop,
      onOpenUrl: noop,
      onOpenIntake: noop,
      ...extra,
    }),
  );

describe("QoL Combined: Aula + Holdsport + Manual Reminders + Polish", () => {
  beforeEach(installMemoryStorage);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("renders Aula, Holdsport, and Manual/Recurring Reminders on Overblik & Calendar", () => {
    const demo = DEMO;
    const hsCtrl = mkHs(TODAY);
    upsertManualReminder(
      {
        id: "r_swim",
        kind: "recurring",
        title: "Svømmetøj i tasken",
        note: "Husk badehætte",
        category: "medbring",
        scope: { mode: "children", childNames: ["Freja"] },
        recurrence: {
          cadence: "weekly",
          weekdays: [2],
          startDateIso: TODAY,
          endDateIso: null,
        },
      },
      "2026-12-01T06:00:00Z",
    );
    const rules = upsertManualReminder(
      {
        id: "r_lib",
        kind: "one_off",
        title: "Aflevér lånebog på biblioteket",
        category: "huskeliste",
        scope: { mode: "children", childNames: ["Emil"] },
        dueDateIso: "2026-12-03",
      },
      "2026-12-01T06:05:00Z",
    );

    const html = renderOverblik(demo, {
      holdsport: hsCtrl,
      manual: mkMan(rules),
    });
    expect(
      hasAll(
        html,
        "Holdsport|Faste regler (2)|Svømmetøj i tasken|Aflevér lånebog på biblioteket",
      ),
    ).toBe(true);

    const calProps = {
      todayIso: TODAY,
      actions: demo.actions,
      manualReminders: rules,
      holdsportState: hsCtrl.state,
      selectedChild: "ALL",
    };
    const titles = buildCalendarSlimEvents(calProps)
      .map((e) => `${e.id}:${e.title}`)
      .join("|");
    expect(hasAll(titles, "hs:|Svømmetøj|lånebog")).toBe(true);
    expect(
      hasAll(
        renderToString(h(CalendarEventsTab, calProps)),
        "Svømmetøj i tasken|h-11 w-11|min-h-[44px]",
      ),
    ).toBe(true);
  });

  it("QoL #1-#4: Header/Hero parity, Hero SFO samvær/child filter, offline label & 44px toast", () => {
    const now = "2026-12-01T14:30:00+01:00";
    const partial = [
      mkP("c1", "Emil", "SFO", "Hentet", true),
      mkP("c2", "Freja", "SFO", "Til stede", false),
    ];
    const allOut = [
      mkP("c1", "Emil", "SFO", "Hentet", true),
      mkP("c2", "Freja", "SFO", "Gået selv", true),
    ];
    const flip = (p: ChildPresence[], t = now) =>
      resolveTopHeaderDayFlip({
        presence: p,
        eveningWindowEnabled: true,
        now: t,
      });
    const heroFocus = (p: ChildPresence[]) =>
      resolveCircadianPhase({
        now,
        todayIso: TODAY,
        presence: p,
        actions: [],
        eveningWindowEnabled: true,
      }).focusIso;
    expect([
      flip(partial).showTomorrow,
      heroFocus(partial),
      flip(allOut),
      heroFocus(allOut),
      flip(allOut, "2026-12-01T04:10:00+01:00").showTomorrow,
    ]).toEqual([
      false,
      TODAY,
      { showTomorrow: true, reason: "picked_up" },
      "2026-12-02",
      false,
    ]);

    const demo = DEMO;
    const presence = [
      mkP("c1", "Emil", "SFO Nord"),
      mkP("c2", "Freja", "SFO Syd"),
    ];
    const emilHtml = renderOverblik(demo, { presence, selectedChild: "Emil" });
    expect(emilHtml.includes("SFO Nord") && !emilHtml.includes("SFO Syd")).toBe(
      true,
    );
    const samvaerHtml = renderOverblik(demo, {
      presence,
      childWeekSchedules: { emil: "even" },
    });
    expect(
      !samvaerHtml.includes("SFO Nord") && samvaerHtml.includes("SFO Syd"),
    ).toBe(true);
    expect(
      filterHeroPresence({
        presence,
        selectedChild: "ALL",
        focusIso: TODAY,
        childWeekSchedules: { emil: "even" },
        showPausedAnyway: true,
      }).map((p) => p.childName),
    ).toEqual(["Emil", "Freja"]);

    expect([
      formatSyncClockLabel("2026-12-01T06:10:00Z", TODAY, false),
      formatSyncClockLabel("2026-11-30T15:40:00Z", TODAY, false),
      formatSyncClockLabel(null, TODAY, false),
    ]).toEqual(["Offline · 07:10", "Offline · i går 16:40", "Offline"]);
    const hdrHtml = renderToString(
      h(TopHeader, {
        mode: "live",
        session: { ...demo.session, connected: true },
        lastSyncAt: "2026-12-01T06:10:00Z",
        syncing: false,
        childrenList: demo.children,
        selectedChild: "ALL",
        showTomorrow: false,
        isDark: false,
        todayIso: TODAY,
        isOnline: false,
        onSelectChild: noop,
        onToggleTomorrow: noop,
        onSyncNow: noop,
        onToggleTheme: noop,
      }),
    );
    expect(hasAll(hdrHtml, "Offline · 07:10|bg-ochre")).toBe(true);

    const toastHtml = renderToString(
      h(CompletionUndoToast, {
        toast: { id: "a1", label: "Pakket ✓", title: "Svømmetøj" },
        onUndo: noop,
      }),
    );
    const heroHtml = renderToString(
      h(OverblikHeroCard, {
        todayIso: TODAY,
        showTomorrow: false,
        pendingActions: demo.actions
          .slice(0, 4)
          .map((a) => ({ ...a, date: TODAY })),
        doneCount: 0,
        presence: [],
        onToggleChecked: noop,
        onOpenActionSource: noop,
      }),
    );
    expect(hasAll(toastHtml, "safe-fab-bottom|min-h-[44px]")).toBe(true);
    expect(heroHtml).toContain("min-h-[44px]");
  });

  it("backup, GDPR wipe, and beta-report scrubbing cover BOTH Holdsport and Manual Reminders", async () => {
    const demo = DEMO;
    const hsDemo = buildHoldsportDemoState(TODAY);
    saveHoldsportState({
      ...hsDemo,
      includeAdultProfile: true,
      syncToPhoneCalendar: true,
    });
    const [rule] = upsertManualReminder(
      {
        id: "r_priv",
        kind: "one_off",
        title: "Privat lægetid hos Dr. Møller",
        note: "Tag sygesikring med til Birkevej 12",
        category: "huskeliste",
        scope: { mode: "children", childNames: ["Emil"] },
        dueDateIso: "2026-12-04",
      },
      "2026-12-01T08:00:00Z",
    );

    const backup = buildLocalBackupPayload({
      state: demo,
      nowIso: "2026-12-01T08:15:00Z",
    });
    const json = JSON.stringify(backup);
    expect([
      backup.manualReminders?.length,
      backup.holdsportPrefs?.syncToPhoneCalendar,
      json.includes("holdsport.dk"),
    ]).toEqual([1, true, false]);

    const { bridge } = createFakeAulaBridge();
    const clearHs = vi.fn(async () => ({ ok: true }));
    bridge.holdsportClearCredentials = clearHs;
    await performWipeAllReset({
      bridge,
      todayIso: TODAY,
      logoutAccount: asyncNoop,
      clearOverlap: noop,
      setNeedsReauth: noop,
      setLoginSuccessNotice: noop,
      applyState: noop,
    });
    expect([
      clearHs.mock.calls.length,
      localStorage.getItem(HOLDSPORT_STORAGE_KEY),
      localStorage.getItem(MANUAL_REMINDERS_STORAGE_KEY),
    ]).toEqual([1, null, null]);

    const parsed = parseLocalBackupJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    await applyLocalBackup({ backup: parsed.backup, bridge });
    expect([
      loadManualReminders().map((r) => r.id),
      loadHoldsportState().syncToPhoneCalendar,
      loadHoldsportState().includeAdultProfile,
    ]).toEqual([["r_priv"], true, true]);

    const projected = projectManualRemindersToActions({
      rules: [rule as ManualReminderRule],
      todayIso: TODAY,
    });
    const both = {
      ...demo,
      actions: [...demo.actions, ...projected],
      holdsport: hsDemo,
    } as TaskeroAppState;
    const raw = {
      holdsportPassword: "SecretHsPass99!",
      authorization: "Basic dGVzdDpzZWNyZXQ=",
      action_path: "https://www.holdsport.dk/pay?token=oneTime99",
      teamName: "26/27 U10 Piger",
      clubName: "Birkehøj IF",
      manualReminders: [rule],
      manualAction: projected[0],
    };
    const plain = JSON.stringify(
      scrubReportDataValue(raw, createAnonContext(both, false)),
    );
    const anon = JSON.stringify(
      scrubReportDataValue(raw, createAnonContext(both, true)),
    );
    const stripped = JSON.stringify(stripRawTextFields(raw));
    const bundle = JSON.stringify(
      buildBenchmarkBundlePayload(both, TODAY, true),
    );
    const leaked =
      "SecretHsPass99!|dGVzdDpzZWNyZXQ=|oneTime99|Privat lægetid|Birkevej 12"
        .split("|")
        .filter((s) => `${plain}${anon}${stripped}`.includes(s));
    expect([
      leaked,
      anon.includes("U10 Piger"),
      anon.includes("Birkehøj IF"),
      bundle.includes("Privat lægetid"),
    ]).toEqual([[], false, false, false]);
  });
});
