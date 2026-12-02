import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { selectHeroPreviewItems } from "../src/components/OverblikHeroCard.tsx";

const FOCUS_ISO = "2026-11-27";

function makeAction(
  overrides: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction {
  return {
    source: "prose",
    date: FOCUS_ISO,
    deadline: null,
    type: "husk",
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: overrides.title,
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

describe("selectHeroPreviewItems", () => {
  it("returns empty preview lists when 0 items match focusIso", () => {
    const actions: ExtractedAction[] = [
      makeAction({
        id: "other-day",
        child: "Emil",
        title: "Husk svømmetøj",
        date: "2026-11-28",
        deadline: null,
      }),
      makeAction({
        id: "no-date",
        child: "Freja",
        title: "Betal klassekasse",
        type: "betaling",
        date: null,
        deadline: "2026-11-30",
      }),
    ];

    const res = selectHeroPreviewItems(actions, FOCUS_ISO);
    expect(res).toEqual({
      totalCount: 0,
      visible: [],
      overflow: [],
    });
  });

  it("returns all 2 items in visible with empty overflow when 2 items match", () => {
    const actions: ExtractedAction[] = [
      makeAction({
        id: "emil-husk",
        child: "Emil",
        type: "husk",
        title: "Husk gummistøvler",
        date: FOCUS_ISO,
      }),
      makeAction({
        id: "freja-svar",
        child: "Freja",
        type: "svarfrist",
        title: "Tilbagemelding om lejrskole",
        date: "2026-12-03",
        deadline: FOCUS_ISO,
      }),
    ];

    const res = selectHeroPreviewItems(actions, FOCUS_ISO);
    expect(res.totalCount).toBe(2);
    expect(res.visible.map((a) => a.id)).toEqual(["freja-svar", "emil-husk"]);
    expect(res.overflow).toHaveLength(0);
  });

  it("ranks aendring/svarfrist first, collapses same-child duplicates, and splits 12 items into 3 visible + overflow", () => {
    const actions: ExtractedAction[] = [
      makeAction({
        id: "h1",
        child: "Emil",
        type: "husk",
        title: "Husk regntøj",
      }),
      makeAction({
        id: "h2-dup",
        child: "Emil",
        type: "husk",
        title: "  husk   regntøj... ",
      }),
      makeAction({
        id: "f1",
        child: "Noah",
        type: "foedselsdag",
        title: "Fødselsdag i Rød Stue",
      }),
      makeAction({
        id: "t1",
        child: "Noah",
        type: "tur",
        title: "Skovtur til Dyrehaven med madpakke",
      }),
      makeAction({
        id: "t2-dup",
        child: "Noah",
        type: "tur",
        title: "Skovtur til Dyrehaven...",
      }),
      makeAction({
        id: "b1",
        child: "Freja",
        type: "betaling",
        title: "Betaling til klassekasse",
        date: "2026-12-01",
        deadline: FOCUS_ISO,
      }),
      makeAction({
        id: "s1",
        child: "Emil",
        type: "svarfrist",
        title: "Svar på forældresamtale",
        date: FOCUS_ISO,
        deadline: null,
      }),
      makeAction({
        id: "s2-deadline",
        child: "Freja",
        type: "svarfrist",
        title: "Tilmeld SFO-feriepasning",
        date: "2026-12-10",
        deadline: FOCUS_ISO,
      }),
      makeAction({
        id: "a1",
        child: "Noah",
        type: "aendring",
        title: "Skema ændret: mødetid kl. 09:00",
      }),
      makeAction({
        id: "h3-emil",
        child: "Emil",
        type: "husk",
        title: "Husk drikkedunk",
      }),
      makeAction({
        id: "h4-freja-same-title",
        child: "Freja",
        type: "husk",
        title: "Husk drikkedunk",
      }),
      makeAction({
        id: "h5-freja-dup",
        child: "Freja",
        type: "husk",
        title: "Husk drikkedunk!",
      }),
    ];

    expect(actions).toHaveLength(12);

    const res = selectHeroPreviewItems(actions, FOCUS_ISO);

    expect(res.visible).toHaveLength(3);
    expect(res.totalCount).toBe(9);
    expect(res.totalCount).toBeLessThan(12);
    expect(res.overflow).toHaveLength(6);
    expect(res.overflow.length).toBeGreaterThan(0);

    // Priority order: aendring first, then deadline-boosted svarfrist, then regular svarfrist
    expect(res.visible.map((a) => a.id)).toEqual(["a1", "s2-deadline", "s1"]);
    expect(res.visible[0]?.type).toBe("aendring");
    expect(res.visible[1]?.type).toBe("svarfrist");
    expect(res.visible[2]?.type).toBe("svarfrist");

    // Different children keep their own reminder even with the same title
    const allIds = [...res.visible, ...res.overflow].map((a) => a.id);
    expect(allIds).toContain("h3-emil");
    expect(allIds).toContain("h4-freja-same-title");
    expect(allIds).not.toContain("h2-dup");
    expect(allIds).not.toContain("t2-dup");
    expect(allIds).not.toContain("h5-freja-dup");
  });

  it("boosts deadline matches within priority without letting husk outrank aendring or svarfrist", () => {
    const actions: ExtractedAction[] = [
      makeAction({
        id: "husk-deadline",
        child: "Emil",
        type: "husk",
        title: "Aflever biblioteksbøger",
        date: "2026-12-01",
        deadline: FOCUS_ISO,
      }),
      makeAction({
        id: "betaling-no-deadline",
        child: "Freja",
        type: "betaling",
        title: "Turgebyr til museum",
        date: FOCUS_ISO,
        deadline: null,
      }),
      makeAction({
        id: "betaling-deadline",
        child: "Noah",
        type: "betaling",
        title: "Frist for madordning",
        date: "2026-12-02",
        deadline: FOCUS_ISO,
      }),
      makeAction({
        id: "svarfrist-item",
        child: "Emil",
        type: "svarfrist",
        title: "Bekræft legegruppe",
        date: FOCUS_ISO,
        deadline: null,
      }),
      makeAction({
        id: "aendring-item",
        child: "Freja",
        type: "aendring",
        title: "Indgang flyttet til hal B",
        date: FOCUS_ISO,
        deadline: null,
      }),
    ];

    const res = selectHeroPreviewItems(actions, FOCUS_ISO, 3);
    expect(res.visible.map((a) => a.id)).toEqual([
      "aendring-item",
      "svarfrist-item",
      "betaling-deadline",
    ]);
    expect(res.overflow.map((a) => a.id)).toEqual([
      "betaling-no-deadline",
      "husk-deadline",
    ]);
  });
});
