import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import {
  groupActionsByWeek,
  isPassedTodayOnlyAction,
} from "../src/components/week-grouping.ts";

const TODAY = "2026-11-26"; // Thursday in 2026-W48

function makeAction(overrides: Partial<ExtractedAction>): ExtractedAction {
  return {
    id: overrides.id ?? "a1",
    child: "Emil",
    source: "prose",
    date: null,
    deadline: null,
    type: "husk",
    title: "Eksempel",
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: "Tekst",
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

describe("week-grouping for OverblikTab", () => {
  it("groups actions into Denne uge, Næste uge, near weeks, collapsed far weeks, and Uden fast dato", () => {
    const actions: ExtractedAction[] = [
      makeAction({
        id: "w48-late",
        date: "2026-11-27",
        type: "husk",
        title: "Pakketøj",
      }),
      makeAction({
        id: "w48-urgent",
        date: "2026-11-27",
        type: "aendring",
        title: "Lukket",
      }),
      makeAction({
        id: "bday-early-deadline",
        child: "Freja",
        date: "2026-12-19",
        deadline: "2026-12-02",
        type: "foedselsdag",
        title: "Fødselsdag med SU i næste uge",
      }),
      makeAction({
        id: "far-2027",
        child: "Noah",
        date: "2027-01-29",
        type: "tur",
        title: "Forældrehygge i januar",
      }),
      makeAction({
        id: "nodate",
        child: "Emil",
        date: null,
        deadline: null,
        type: "betaling",
        title: "Klassekasse",
      }),
    ];

    const groups = groupActionsByWeek(actions, TODAY);
    expect(groups.map((g) => g.key)).toEqual([
      "2026-W48",
      "2026-W49",
      "2026-W51",
      "2027-W04",
      "no-date",
    ]);

    expect(groups[0]?.label).toBe("Denne uge · Uge 48");
    expect(groups[0]?.defaultCollapsed).toBe(false);
    expect(groups[0]?.items.map((a) => a.id)).toEqual([
      "w48-urgent",
      "w48-late",
    ]);

    expect(groups[1]?.label).toBe("Næste uge · Uge 49");
    expect(groups[1]?.defaultCollapsed).toBe(false);
    expect(groups[1]?.items[0]?.id).toBe("bday-early-deadline:deadline");

    expect(groups[2]?.label).toBe("Uge 51");
    expect(groups[2]?.defaultCollapsed).toBe(false);
    expect(groups[2]?.items[0]?.id).toBe("bday-early-deadline");

    expect(groups[3]?.label).toBe("Uge 4 (2027)");
    expect(groups[3]?.defaultCollapsed).toBe(true);

    expect(groups[4]?.label).toBe("Uden fast dato");
    expect(groups[4]?.defaultCollapsed).toBe(false);
  });

  it("identifies today-only non-deadline actions as passed in evening tomorrow-focus mode", () => {
    expect(
      isPassedTodayOnlyAction(
        makeAction({ date: TODAY, deadline: null, type: "husk" }),
        TODAY,
      ),
    ).toBe(true);
    expect(
      isPassedTodayOnlyAction(
        makeAction({ date: TODAY, deadline: null, type: "svarfrist" }),
        TODAY,
      ),
    ).toBe(false);
    expect(
      isPassedTodayOnlyAction(
        makeAction({ date: TODAY, deadline: TODAY, type: "husk" }),
        TODAY,
      ),
    ).toBe(false);
    expect(
      isPassedTodayOnlyAction(
        makeAction({ date: "2026-11-27", deadline: null, type: "husk" }),
        TODAY,
      ),
    ).toBe(false);
  });
});
