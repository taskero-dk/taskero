import type { ExtractedAction } from "skole-parser";
import { h, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  formatIsoWeekParityLabel,
  getIsoWeekNumber,
  getIsoWeekParity,
  isChildActiveInIsoWeek,
  resolveSamvaerFilterState,
} from "../src/aula/samvaer-schedule.ts";
import { mergeSyncedStatePreservingUserMutations } from "../src/aula/state-merge.ts";
import { parseHydratedState } from "../src/aula/sync-state-persistence.ts";
import {
  isUdskolingChild,
  parseDanishSchoolGrade,
  shouldHideSfoNavTab,
} from "../src/aula/udskoling-sfo.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { FamilyDisplaySettingsCard } from "../src/components/FamilyDisplaySettingsCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { AulaChild } from "../src/types.ts";
import { withFakeDom } from "./ux-noise-dom-helper.ts";

const noop = () => undefined;

function makeChild(overrides: Partial<AulaChild>): AulaChild {
  return {
    id: overrides.id ?? "c1",
    userId: overrides.userId ?? "u1",
    profileId: overrides.profileId ?? "p1",
    name: overrides.name ?? "Alma Hansen",
    firstName: overrides.firstName ?? "Alma",
    institutionName: overrides.institutionName ?? "Bakkebyskolen",
    institutionCode: overrides.institutionCode ?? "SKO",
    className: overrides.className ?? "8.A",
    classGroupId: overrides.classGroupId ?? "g1",
    ...overrides,
  };
}

function makeAction(overrides: Partial<ExtractedAction>): ExtractedAction {
  return {
    id: overrides.id ?? "act-1",
    child: overrides.child ?? "Emil",
    source: overrides.source ?? "prose",
    date: overrides.date ?? "2026-11-26",
    deadline: overrides.deadline ?? null,
    type: overrides.type ?? "husk",
    title: overrides.title ?? "Husk idrætstøj",
    timePlace: overrides.timePlace ?? null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: overrides.quote ?? "Husk idrætstøj torsdag.",
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

describe("Build 60 Udskoling SFO auto-hide & 7/7 Samvær week-pause", () => {
  it("4. detects 7.-9. kl. udskoling grades, hides SFO tab automatically, and respects manual override", () => {
    expect(parseDanishSchoolGrade("7.A")).toBe(7);
    expect(parseDanishSchoolGrade("8. kl.")).toBe(8);
    expect(parseDanishSchoolGrade("9. klasse")).toBe(9);
    expect(parseDanishSchoolGrade("Klasse 7")).toBe(7);
    expect(parseDanishSchoolGrade("2.A")).toBe(2);
    expect(parseDanishSchoolGrade("6.C")).toBe(6);
    expect(parseDanishSchoolGrade("Rød stue")).toBeNull();
    expect(parseDanishSchoolGrade("2026")).toBeNull();

    const teen7 = makeChild({ id: "c7", firstName: "Lukas", className: "7.B" });
    const teen9 = makeChild({ id: "c9", firstName: "Sofie", className: "9.A" });
    const young = makeChild({ id: "c2", firstName: "Emil", className: "2.A" });
    expect(isUdskolingChild(teen7)).toBe(true);
    expect(isUdskolingChild(young)).toBe(false);
    expect(shouldHideSfoNavTab({ childrenList: [teen7, teen9] })).toBe(true);
    expect(
      shouldHideSfoNavTab({
        childrenList: [teen7, teen9],
        forceShowSfoTab: true,
      }),
    ).toBe(false);
    expect(
      shouldHideSfoNavTab({
        childrenList: [teen7, young],
        selectedChild: "ALL",
      }),
    ).toBe(false);
    expect(
      shouldHideSfoNavTab({
        childrenList: [teen7, young],
        selectedChild: "Lukas",
      }),
    ).toBe(true);

    const commonProps = {
      todayIso: "2026-11-26",
      childrenList: [teen7, teen9],
      presence: [],
      ugeplaner: [],
      threads: [],
      posts: [],
      lessons: [{ child: "Lukas", date: "2026-11-26", subject: "Dansk" }],
      meetings: [],
      birthdays: [],
      seenKeys: [],
      selectedChild: "ALL",
      activeSubTab: "sfo" as const,
      onMarkSeen: noop,
      onScanAttachment: async () => undefined,
      onOpenUrl: noop,
    };
    const hiddenHtml = renderToString(
      h(AulaChannelsTab, { ...commonProps, forceShowSfoTab: false }),
    );
    expect(hiddenHtml).toContain("grid-cols-3");
    expect(hiddenHtml).not.toContain(">SFO<");

    const forcedHtml = renderToString(
      h(AulaChannelsTab, { ...commonProps, forceShowSfoTab: true }),
    );
    expect(forcedHtml).toContain("grid-cols-4");
    expect(forcedHtml).toContain(">SFO<");
  });

  it("7. computes ISO week parity, pauses off-week child tasks in Overblik with 1-tap override & persists settings", async () => {
    expect(getIsoWeekNumber("2025-12-29")).toBe(1);
    expect(getIsoWeekParity("2025-12-29")).toBe("odd");
    expect(getIsoWeekNumber("2026-01-01")).toBe(1);
    expect(getIsoWeekParity("2026-01-01")).toBe("odd");
    expect(getIsoWeekNumber("2026-11-26")).toBe(48);
    expect(getIsoWeekParity("2026-11-26")).toBe("even");
    expect(getIsoWeekNumber("2026-11-30")).toBe(49);
    expect(getIsoWeekParity("2026-11-30")).toBe("odd");
    expect(getIsoWeekNumber("2026-12-31")).toBe(53);
    expect(getIsoWeekParity("2026-12-31")).toBe("odd");
    expect(formatIsoWeekParityLabel("2026-11-26")).toBe("Uge 48 (lige uge)");
    expect(isChildActiveInIsoWeek("all", "2026-11-26")).toBe(true);
    expect(isChildActiveInIsoWeek("even", "2026-11-26")).toBe(true);
    expect(isChildActiveInIsoWeek("odd", "2026-11-26")).toBe(false);
    expect(isChildActiveInIsoWeek("odd", "2026-11-30")).toBe(true);

    const emilAct = makeAction({
      id: "e-w48",
      child: "Emil",
      date: "2026-11-26",
      title: "Husk svømmetøj (Emil)",
    });
    const frejaAct = makeAction({
      id: "f-w48",
      child: "Freja",
      date: "2026-11-26",
      title: "Husk gummistøvler (Freja)",
    });
    const filtered = resolveSamvaerFilterState({
      actions: [emilAct, frejaAct],
      selectedChild: "ALL",
      focusIso: "2026-11-26",
      schedules: { emil: "odd" },
    });
    expect(filtered.pausedChildren).toEqual([
      { firstName: "Emil", schedule: "odd" },
    ]);
    expect(filtered.visibleActions.map((a) => a.id)).toEqual(["f-w48"]);
    expect(filtered.pausedActions.map((a) => a.id)).toEqual(["e-w48"]);

    await withFakeDom(async (root, _fire, flush) => {
      render(
        h(OverblikTab, {
          todayIso: "2026-11-26",
          now: "2026-11-26T09:00:00+01:00",
          actions: [emilAct, frejaAct],
          checkedIds: [],
          presence: [],
          lunchMenus: [],
          selectedChild: "ALL",
          showTomorrow: false,
          childWeekSchedules: { emil: "odd" },
          copiedBox: null,
          onToggleChecked: noop,
          onCopyMobilePay: noop,
          onOpenUrl: noop,
          onOpenIntake: noop,
        }),
        root as unknown as Element,
      );
      await flush();
      expect(root.txt()).toContain("Samværspause");
      expect(root.txt()).toContain("Husk gummistøvler (Freja)");
      expect(root.txt()).not.toContain("Husk svømmetøj (Emil)");
      const showBtn = root.find(
        (n) => n.tagName === "BUTTON" && n.txt().includes("Vis alligevel"),
      )[0];
      expect(showBtn).toBeDefined();
      showBtn?.dispatch("click");
      await flush();
      expect(root.txt()).toContain("Husk svømmetøj (Emil)");
      expect(root.txt()).toContain("Skjul pauseuge");
    });

    const setSchedSpy = vi.fn();
    const setSfoSpy = vi.fn();
    const settingsHtml = renderToString(
      h(FamilyDisplaySettingsCard, {
        todayIso: "2026-11-26",
        childrenList: [makeChild({ firstName: "Emil", className: "8.A" })],
        childWeekSchedules: { emil: "odd" },
        onSetChildWeekSchedule: setSchedSpy,
        forceShowSfoTab: false,
        onToggleForceShowSfoTab: setSfoSpy,
      }),
    );
    expect(settingsHtml).toContain("7/7 Samvær / Delebarn");
    expect(settingsHtml).toContain("Alle uger");
    expect(settingsHtml).toContain("Lige uger");
    expect(settingsHtml).toContain("Ulige uger");
    expect(settingsHtml).toContain("Vis altid SFO-fanen");

    const base = buildDemoState("2026-11-26");
    const saved = {
      ...base,
      forceShowSfoTab: true,
      childWeekSchedules: { emil: "odd" as const },
    };
    const hydrated = parseHydratedState(JSON.stringify(saved));
    expect(hydrated?.forceShowSfoTab).toBe(true);
    expect(hydrated?.childWeekSchedules).toEqual({ emil: "odd" });

    const merged = mergeSyncedStatePreservingUserMutations(saved, base, base);
    expect(merged.forceShowSfoTab).toBe(true);
    expect(merged.childWeekSchedules).toEqual({ emil: "odd" });
  });
});
