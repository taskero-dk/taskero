import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCalendarSlimEvents } from "../src/aula/calendar-events-model.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { resolveSamvaerFilterState } from "../src/aula/samvaer-schedule.ts";
import {
  buildCalendarEventsFromState,
  syncWidgetAndNotifications,
} from "../src/aula/sync-helpers.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import { buildActionReportTarget } from "../src/auth/beta-feedback-api.ts";
import { scrubReportDataValue } from "../src/auth/beta-report-scrub.ts";
import { createAnonContext } from "../src/auth/bundle-anonymizer.ts";
import {
  performWipeAllReset,
  toggleCheckedActionAndSync,
} from "../src/controller-action-helpers.ts";
import {
  applyLocalBackup,
  buildLocalBackupPayload,
  parseLocalBackupJson,
} from "../src/local-backup-helper.ts";
import { projectManualRemindersToActions } from "../src/manual/manual-reminders-projector.ts";
import {
  clearManualRemindersStorage,
  loadManualReminders,
  MANUAL_REMINDERS_STORAGE_KEY,
  subscribeManualReminders,
  upsertManualReminder,
} from "../src/manual/manual-reminders-storage.ts";
import type { ManualReminderRule } from "../src/manual/manual-reminders-types.ts";
import type { TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-07"; // Monday of ISO 2026-W50 (even week)
const BASE_DEMO = buildDemoState(TODAY);
const cloneDemoState = (): TaskeroAppState => ({
  ...BASE_DEMO,
  actions: [...BASE_DEMO.actions],
  manualActions: [...BASE_DEMO.manualActions],
  checkedActionIds: [...BASE_DEMO.checkedActionIds],
  meetings: [...BASE_DEMO.meetings],
});

const g = globalThis as { localStorage?: unknown };
const prevLs = g.localStorage;

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
  };
}

describe("manual reminders: per-occurrence Klaret, samvær, backup, GDPR wipe & beta scrubbing", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    clearManualRemindersStorage();
  });

  afterEach(() => {
    clearManualRemindersStorage();
    g.localStorage = prevLs;
  });

  it("persists per-occurrence Klaret without affecting future occurrences", () => {
    const [rule] = upsertManualReminder({
      id: "gym",
      kind: "recurring",
      title: "Husk idrætstøj",
      category: "medbring",
      scope: { mode: "children", childNames: ["Emil"] },
      recurrence: {
        cadence: "weekly",
        weekdays: [2, 4], // Tue & Thu
        startDateIso: "2026-12-07",
        endDateIso: null,
      },
    });
    expect(rule).toBeDefined();

    let state: TaskeroAppState = cloneDemoState();
    const { bridge } = createFakeAulaBridge();
    const occTue = "manual:gym:2026-12-08";
    const occThu = "manual:gym:2026-12-10";

    toggleCheckedActionAndSync({
      id: occTue,
      bridge,
      todayIso: TODAY,
      updateState: (updater) => {
        state = updater(state);
      },
    });

    expect(state.checkedActionIds).toContain(occTue);
    expect(state.checkedActionIds).not.toContain(occThu);

    const projected = projectManualRemindersToActions({
      rules: loadManualReminders(),
      todayIso: TODAY,
      horizonDays: 10,
      checkedIds: state.checkedActionIds,
    });
    const pendingIds = projected
      .filter((a) => !state.checkedActionIds.includes(a.id))
      .map((a) => a.id);
    expect(pendingIds).not.toContain(occTue);
    expect(pendingIds).toContain(occThu);
    expect(pendingIds).toContain("manual:gym:2026-12-15");
  });

  it("respects child scoping, Alle børn, and 7/7 samvær with override toggle", () => {
    // W50 (Dec 7-13) = even, W51 (Dec 14-20) = odd
    const schedules = { emil: "even", freja: "odd" } as const;
    const mkWeekly = (
      id: string,
      title: string,
      childNames: string[],
      respectSamvaer = true,
    ): ManualReminderRule => ({
      id,
      kind: "recurring",
      title,
      category: "medbring",
      scope: { mode: "children", childNames },
      recurrence: {
        cadence: "weekly",
        weekdays: [2], // Tue: Dec 8 (W50 even), Dec 15 (W51 odd)
        startDateIso: "2026-12-07",
        endDateIso: null,
      },
      paused: false,
      respectSamvaer,
      createdAt: "2026-12-07T08:00:00Z",
      updatedAt: "2026-12-07T08:00:00Z",
    });
    const rules: ManualReminderRule[] = [
      mkWeekly("emil_respect", "Emils drikkedunk", ["Emil"], true),
      mkWeekly("emil_override", "Emils medicin (altid)", ["Emil"], false),
      mkWeekly("both_kids", "Frugtpose", ["Emil", "Freja"], true),
      {
        id: "all_family",
        kind: "one_off",
        title: "Husk skøjter til hele familien",
        category: "medbring",
        scope: { mode: "all" },
        dueDateIso: "2026-12-15",
        paused: false,
        respectSamvaer: true,
        createdAt: "2026-12-07T08:00:00Z",
        updatedAt: "2026-12-07T08:00:00Z",
      },
    ];

    // Standalone projection (e.g. widgets/calendar) omits off-week samvær occurrences
    const standalone = projectManualRemindersToActions({
      rules,
      todayIso: TODAY,
      horizonDays: 10,
      childWeekSchedules: { ...schedules },
      includeSamvaerPaused: false,
    });
    expect(standalone.map((a) => `${a.id}|${a.child ?? "ALL"}`)).toEqual([
      "manual:emil_respect:2026-12-08|Emil",
      "manual:emil_override:2026-12-08|Emil",
      "manual:both_kids:2026-12-08|Emil",
      "manual:emil_override:2026-12-15|Emil",
      "manual:both_kids:2026-12-15|Freja",
      "manual:all_family:2026-12-15|ALL",
    ]);

    // Overblik projection includes paused occurrences so SamvaerPauseBanner counts them,
    // while `respectSamvaer: false` stays visible even during off-week!
    const forOverblik = projectManualRemindersToActions({
      rules,
      todayIso: "2026-12-14", // Odd week W51 -> Emil paused
      horizonDays: 4,
      childWeekSchedules: { ...schedules },
      includeSamvaerPaused: true,
    });
    const samvaerRes = resolveSamvaerFilterState({
      actions: forOverblik,
      selectedChild: "ALL",
      focusIso: "2026-12-15",
      schedules: { ...schedules },
      overrideShowAll: false,
    });
    expect(samvaerRes.pausedActions.map((a) => a.id)).toEqual([
      "manual:emil_respect:2026-12-15",
    ]);
    expect(samvaerRes.visibleActions.map((a) => a.id)).toContain(
      "manual:emil_override:2026-12-15",
    );
    expect(samvaerRes.visibleActions.map((a) => a.id)).toContain(
      "manual:all_family:2026-12-15",
    );
  });

  it("round-trips manual reminders in local backup export/import and wipes completely on GDPR reset", async () => {
    upsertManualReminder(
      {
        id: "r_swim",
        kind: "recurring",
        title: "Svømmetøj til Freja",
        note: "Husk svømmebriller",
        category: "medbring",
        scope: { mode: "children", childNames: ["Freja"] },
        recurrence: {
          cadence: "biweekly_odd",
          weekdays: [4],
          startDateIso: "2026-12-07",
          endDateIso: null,
        },
      },
      "2026-12-07T08:00:00Z",
    );
    upsertManualReminder(
      {
        id: "r_book",
        kind: "one_off",
        title: "Aflevér biblioteksbog",
        category: "huskeliste",
        scope: { mode: "all" },
        dueDateIso: "2026-12-12",
      },
      "2026-12-07T08:05:00Z",
    );

    const payload = buildLocalBackupPayload({ state: cloneDemoState() });
    expect(payload.manualReminders).toHaveLength(2);
    const json = JSON.stringify(payload);

    // GDPR full wipe clears storage AND notifies subscribers
    const listener = vi.fn();
    const unsub = subscribeManualReminders(listener);
    const { bridge } = createFakeAulaBridge();
    await performWipeAllReset({
      bridge,
      todayIso: TODAY,
      logoutAccount: vi.fn(async () => undefined),
      clearOverlap: vi.fn(),
      setNeedsReauth: vi.fn(),
      setLoginSuccessNotice: vi.fn(),
      applyState: vi.fn(),
    });
    expect(localStorage.getItem(MANUAL_REMINDERS_STORAGE_KEY)).toBeNull();
    expect(loadManualReminders()).toEqual([]);
    expect(listener).toHaveBeenCalledWith([]);
    unsub();

    // Restore from backup JSON
    const parsed = parseLocalBackupJson(json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const res = await applyLocalBackup({ backup: parsed.backup, bridge });
    expect(res.summary).toContain("2 husketing/regler");
    expect(
      loadManualReminders()
        .map((r) => r.id)
        .sort(),
    ).toEqual(["r_book", "r_swim"]);
  });

  it("NEVER leaks manual reminders or user notes in benchmark bundles or beta feedback scrubbers", () => {
    const secretNote =
      "Privat note: Medicin til Sofie kl. 08:00 på Skovvej 99, tlf 22334455";
    const [rule] = upsertManualReminder({
      id: "secret1",
      kind: "one_off",
      title: "Privat lægeaftale Sofie",
      note: secretNote,
      category: "huskeliste",
      scope: { mode: "children", childNames: ["Sofie"] },
      dueDateIso: "2026-12-08",
      timeHHMM: "08:00",
    });
    const projected = projectManualRemindersToActions({
      rules: [rule as ManualReminderRule],
      todayIso: TODAY,
    });
    const manualAct = projected[0];
    expect(manualAct).toBeDefined();
    if (!manualAct) return;

    const base = cloneDemoState();
    const pollutedState: TaskeroAppState = {
      ...base,
      actions: [...base.actions, manualAct],
      noiseProfile: {
        dismissedIds: [],
        flagEvents: [
          {
            id: manualAct.id,
            title: manualAct.title,
            normalizedTitle: manualAct.title.toLowerCase(),
            stems: ["privat"],
            wordsByStem: { privat: "Privat" },
            source: manualAct.source,
            type: manualAct.type,
            child: "Sofie",
            flaggedAt: "2026-12-07T10:00:00Z",
          },
        ],
        learnedRules: [],
      },
    };

    // 1. Benchmark bundle excludes manual reminders & manual flag events completely
    const bundleJson = JSON.stringify(
      buildBenchmarkBundlePayload(pollutedState, TODAY, true),
    );
    for (const leaked of [
      "Privat lægeaftale",
      "Medicin til Sofie",
      "manual:secret1",
    ]) {
      expect(bundleJson).not.toContain(leaked);
    }

    // 2. buildActionReportTarget redacts manual reminders completely
    const reportTarget = buildActionReportTarget(pollutedState, manualAct);
    const targetJson = JSON.stringify(reportTarget);
    expect(targetJson).not.toContain("Privat lægeaftale");
    expect(targetJson).not.toContain("Medicin til Sofie");
    expect(reportTarget.assignedChild).toBeNull();
    expect(reportTarget.title).toBe("[lokal påmindelse udeladt]");

    // 3. scrubReportDataValue redacts manual reminder records even if anonymize=false
    const scrubbedJson = JSON.stringify(
      scrubReportDataValue(
        { manualReminders: [rule], nestedAction: manualAct },
        createAnonContext(pollutedState, false),
      ),
    );
    for (const leaked of [
      "Privat lægeaftale",
      "Medicin til Sofie",
      "secret1",
      '"scope"',
    ]) {
      expect(scrubbedJson).not.toContain(leaked);
    }
    expect(scrubbedJson).toContain("[lokal påmindelse udeladt]");
  });

  it("projects manual reminders into home widget payload, calendar sync, and calendar grid", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(`${TODAY}T08:00:00Z`));
    try {
      upsertManualReminder({
        id: "w_gym",
        kind: "one_off",
        title: "Husk svømmetøj i morgen",
        note: "Håndklæde + briller",
        category: "medbring",
        scope: { mode: "children", childNames: ["Emil"] },
        dueDateIso: TODAY,
        timeHHMM: "08:00",
      });

      const state: TaskeroAppState = {
        ...cloneDemoState(),
        actions: [],
        meetings: [],
      };
      const { bridge } = createFakeAulaBridge();
      const spy = vi.spyOn(bridge, "updateHomeWidget");

      await syncWidgetAndNotifications(state, bridge, TODAY, false);
      const lastPayload = spy.mock.calls.at(-1)?.[0];
      expect(lastPayload?.pendingCount).toBe(1);
      expect(lastPayload?.items[0]?.id).toBe(`manual:w_gym:${TODAY}`);
      expect(lastPayload?.items[0]?.label).toContain("Husk svømmetøj i morgen");

      expect(
        buildCalendarEventsFromState(state).some(
          (e) => e.externalId === `taskero:manual:w_gym:${TODAY}`,
        ),
      ).toBe(true);
      expect(
        buildCalendarSlimEvents({
          todayIso: TODAY,
          actions: [],
          selectedChild: "ALL",
        }).some((e) => e.id === `act:manual:w_gym:${TODAY}`),
      ).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
