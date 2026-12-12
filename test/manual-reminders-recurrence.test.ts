import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { filterActionsWithNoiseProfile } from "../src/aula/noise-learning.ts";
import { projectManualRemindersToActions } from "../src/manual/manual-reminders-projector.ts";
import {
  expandRuleOccurrences,
  formatRecurrenceSummaryDa,
  getIsoWeekday,
  getIsoWeekInfo,
  matchesRecurrenceOnDate,
} from "../src/manual/manual-reminders-recurrence.ts";
import {
  clearManualRemindersStorage,
  deleteManualReminder,
  loadManualReminders,
  MANUAL_REMINDERS_STORAGE_KEY,
  togglePauseManualReminder,
  upsertManualReminder,
} from "../src/manual/manual-reminders-storage.ts";
import {
  buildManualOccurrenceId,
  type ManualReminderRule,
  parseManualOccurrenceId,
} from "../src/manual/manual-reminders-types.ts";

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

describe("manual reminders CRUD & recurrence expansion", () => {
  beforeEach(() => {
    installMemoryLocalStorage();
    clearManualRemindersStorage();
  });

  afterEach(() => {
    clearManualRemindersStorage();
    g.localStorage = prevLs;
  });

  it("creates, edits, pauses, resumes, and deletes one-off reminders cleanly", () => {
    const created = upsertManualReminder(
      {
        kind: "one_off",
        title: "Husk drikkedunk",
        note: "Den blå i skabet",
        category: "medbring",
        scope: { mode: "children", childNames: ["Emil"] },
        dueDateIso: "2026-12-14",
        timeHHMM: "08:00",
      },
      "2026-12-11T08:00:00Z",
    );
    expect(created).toHaveLength(1);
    const rule = created[0] as ManualReminderRule;
    expect(rule.id).not.toContain(":");
    expect(rule.title).toBe("Husk drikkedunk");
    expect(rule.note).toBe("Den blå i skabet");
    expect(rule.dueDateIso).toBe("2026-12-14");
    expect(rule.timeHHMM).toBe("08:00");
    expect(rule.paused).toBe(false);
    expect(loadManualReminders()).toHaveLength(1);
    expect(localStorage.getItem(MANUAL_REMINDERS_STORAGE_KEY)).toContain(
      "Husk drikkedunk",
    );

    const edited = upsertManualReminder(
      {
        id: rule.id,
        kind: "one_off",
        title: "Aflevér biblioteksbog",
        note: "Læsebog fra 2.A",
        category: "huskeliste",
        scope: { mode: "all" },
        dueDateIso: "2026-12-15",
        timeHHMM: "08:15",
      },
      "2026-12-11T09:30:00Z",
    );
    expect(edited).toHaveLength(1);
    expect(edited[0]?.id).toBe(rule.id);
    expect(edited[0]?.title).toBe("Aflevér biblioteksbog");
    expect(edited[0]?.createdAt).toBe("2026-12-11T08:00:00Z");
    expect(edited[0]?.updatedAt).toBe("2026-12-11T09:30:00Z");
    expect(edited[0]?.scope).toEqual({ mode: "all" });

    const paused = togglePauseManualReminder(rule.id, "2026-12-11T10:00:00Z");
    expect(paused[0]?.paused).toBe(true);
    expect(
      expandRuleOccurrences(
        paused[0] as ManualReminderRule,
        "2026-12-14",
        "2026-12-20",
      ),
    ).toEqual([]);

    const resumed = togglePauseManualReminder(rule.id, "2026-12-11T10:05:00Z");
    expect(resumed[0]?.paused).toBe(false);
    expect(
      expandRuleOccurrences(
        resumed[0] as ManualReminderRule,
        "2026-12-14",
        "2026-12-20",
      ),
    ).toEqual(["2026-12-15"]);

    const afterDelete = deleteManualReminder(rule.id);
    expect(afterDelete).toHaveLength(0);
    expect(loadManualReminders()).toEqual([]);
  });

  it("expands daily, weekday, and weekly multi-day rules respecting start/end dates", () => {
    const dailyRule: ManualReminderRule = {
      id: "daily1",
      kind: "recurring",
      title: "D-vitamin",
      category: "huskeliste",
      scope: { mode: "all" },
      recurrence: {
        cadence: "daily",
        weekdays: [],
        startDateIso: "2026-12-11",
        endDateIso: "2026-12-14",
      },
      paused: false,
      respectSamvaer: true,
      createdAt: "2026-12-11T08:00:00Z",
      updatedAt: "2026-12-11T08:00:00Z",
    };
    expect(
      expandRuleOccurrences(dailyRule, "2026-12-10", "2026-12-18"),
    ).toEqual(["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14"]);

    const weekdayRule: ManualReminderRule = {
      ...dailyRule,
      id: "wd1",
      title: "Madpakke og frugt",
      recurrence: {
        cadence: "weekdays",
        weekdays: [1, 2, 3, 4, 5],
        startDateIso: "2026-12-11",
        endDateIso: null,
      },
    };
    // 2026-12-11=Fri, 12=Sat, 13=Sun, 14=Mon, 15=Tue
    expect(
      expandRuleOccurrences(weekdayRule, "2026-12-11", "2026-12-15"),
    ).toEqual(["2026-12-11", "2026-12-14", "2026-12-15"]);

    const weeklyRule: ManualReminderRule = {
      ...dailyRule,
      id: "wk1",
      title: "Husk idrætstøj",
      recurrence: {
        cadence: "weekly",
        weekdays: [2, 4], // Tue & Thu
        startDateIso: "2026-12-07",
        endDateIso: null,
      },
    };
    expect(
      expandRuleOccurrences(weeklyRule, "2026-12-07", "2026-12-20"),
    ).toEqual(["2026-12-08", "2026-12-10", "2026-12-15", "2026-12-17"]);
  });

  it("handles odd/even ISO weeks accurately including Sunday->Monday & 53-week year boundaries", () => {
    // Sunday->Monday boundary: 2026-12-06 is Sun W49 (odd), 2026-12-07 is Mon W50 (even)
    expect(getIsoWeekday("2026-12-06")).toBe(7);
    expect(getIsoWeekInfo("2026-12-06")).toEqual({
      isoYear: 2026,
      weekNumber: 49,
      parity: "odd",
      isoWeek: "2026-W49",
    });
    expect(getIsoWeekday("2026-12-07")).toBe(1);
    expect(getIsoWeekInfo("2026-12-07")).toEqual({
      isoYear: 2026,
      weekNumber: 50,
      parity: "even",
      isoWeek: "2026-W50",
    });

    // 2026 is a 53-week ISO year!
    // 2026-12-31 (Thu) -> 2026-W53 (odd)
    // 2027-01-01 (Fri) -> 2026-W53 (odd)
    // 2027-01-03 (Sun) -> 2026-W53 (odd)
    // 2027-01-04 (Mon) -> 2027-W01 (odd)
    // 2027-01-11 (Mon) -> 2027-W02 (even)
    expect(getIsoWeekInfo("2026-12-31")?.isoWeek).toBe("2026-W53");
    expect(getIsoWeekInfo("2026-12-31")?.parity).toBe("odd");
    expect(getIsoWeekInfo("2027-01-01")?.isoWeek).toBe("2026-W53");
    expect(getIsoWeekInfo("2027-01-04")?.isoWeek).toBe("2027-W01");
    expect(getIsoWeekInfo("2027-01-04")?.parity).toBe("odd");
    expect(getIsoWeekInfo("2027-01-11")?.isoWeek).toBe("2027-W02");
    expect(getIsoWeekInfo("2027-01-11")?.parity).toBe("even");

    // 2025-12-29 (Mon) belongs to 2026-W01 (odd)
    expect(getIsoWeekInfo("2025-12-29")?.isoWeek).toBe("2026-W01");
    // 2028-01-01 (Sat) belongs to 2027-W52 (even)
    expect(getIsoWeekInfo("2028-01-01")?.isoWeek).toBe("2027-W52");
    expect(getIsoWeekInfo("2028-01-01")?.parity).toBe("even");

    const oddRule: ManualReminderRule = {
      id: "odd_swim",
      kind: "recurring",
      title: "Svømmetøj",
      category: "medbring",
      scope: { mode: "children", childNames: ["Freja"] },
      recurrence: {
        cadence: "biweekly_odd",
        weekdays: [1, 4], // Mon & Thu
        startDateIso: "2026-12-21",
        endDateIso: null,
      },
      paused: false,
      respectSamvaer: true,
      createdAt: "2026-12-11T08:00:00Z",
      updatedAt: "2026-12-11T08:00:00Z",
    };
    // W52 (Dec 21-27): even -> skipped
    // W53 (Dec 28-Jan 3): odd -> Dec 28 (Mon), Dec 31 (Thu)
    // W01 (Jan 4-10): odd -> Jan 4 (Mon), Jan 7 (Thu)
    // W02 (Jan 11-17): even -> skipped
    expect(expandRuleOccurrences(oddRule, "2026-12-21", "2027-01-17")).toEqual([
      "2026-12-28",
      "2026-12-31",
      "2027-01-04",
      "2027-01-07",
    ]);

    const evenRule: ManualReminderRule = {
      ...oddRule,
      id: "even_bib",
      recurrence: {
        cadence: "biweekly_even",
        weekdays: [1, 4],
        startDateIso: "2026-12-21",
        endDateIso: null,
      },
    };
    expect(expandRuleOccurrences(evenRule, "2026-12-21", "2027-01-17")).toEqual(
      ["2026-12-21", "2026-12-24", "2027-01-11", "2027-01-14"],
    );

    expect(
      matchesRecurrenceOnDate(
        {
          cadence: "biweekly_even",
          weekdays: [7], // Sunday
          startDateIso: "2026-12-01",
          endDateIso: null,
        },
        "2026-12-06", // Sun of W49 (odd)
      ),
    ).toBe(false);
    expect(
      matchesRecurrenceOnDate(
        {
          cadence: "biweekly_even",
          weekdays: [7],
          startDateIso: "2026-12-01",
          endDateIso: null,
        },
        "2026-12-13", // Sun of W50 (even)
      ),
    ).toBe(true);
  });

  it("builds unique manual:<ruleId>:<YYYY-MM-DD> IDs and crisp Danish summaries", () => {
    const id = buildManualOccurrenceId("rule_abc", "2026-12-15");
    expect(id).toBe("manual:rule_abc:2026-12-15");
    expect(parseManualOccurrenceId(id)).toEqual({
      ruleId: "rule_abc",
      dateIso: "2026-12-15",
    });
    expect(parseManualOccurrenceId("aula-123")).toBeNull();

    const rule: ManualReminderRule = {
      id: "rule_abc",
      kind: "recurring",
      title: "Husk idrætstøj",
      category: "medbring",
      scope: { mode: "all" },
      timeHHMM: "07:45",
      recurrence: {
        cadence: "biweekly_even",
        weekdays: [2, 4],
        startDateIso: "2026-12-07",
        endDateIso: null,
      },
      paused: false,
      respectSamvaer: true,
      createdAt: "2026-12-11T08:00:00Z",
      updatedAt: "2026-12-11T08:00:00Z",
    };
    expect(formatRecurrenceSummaryDa(rule)).toBe(
      "Lige uger · tir & tor · kl. 07:45",
    );

    const projected = projectManualRemindersToActions({
      rules: [rule, rule], // Duplicate rule input must never produce duplicate IDs
      todayIso: "2026-12-07",
      horizonDays: 21,
    });
    const ids = projected.map((p) => p.id);
    expect(ids).toEqual([
      "manual:rule_abc:2026-12-08",
      "manual:rule_abc:2026-12-10",
      "manual:rule_abc:2026-12-22",
      "manual:rule_abc:2026-12-24",
    ]);
    expect(new Set(ids).size).toBe(ids.length);

    // Learned Aula noise rules must never suppress a parent's own manual reminders
    const noiseRes = filterActionsWithNoiseProfile(projected, {
      dismissedIds: [ids[0] ?? ""],
      flagEvents: [],
      learnedRules: [
        {
          id: "nr_gym",
          label: "idrætstøj",
          stems: ["idrætstøj"],
          source: "prose",
          createdAt: "2026-12-01T08:00:00Z",
          lastMatchedAt: "2026-12-01T08:00:00Z",
          matchCount: 4,
        },
      ],
    });
    expect(noiseRes.visible).toHaveLength(projected.length);
    expect(noiseRes.suppressed).toEqual([]);
  });
});
