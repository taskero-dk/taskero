import type {
  ExtractedAction,
  TimetableLesson,
} from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { extractSchoolDayHighlights } from "../src/aula/school-highlights.ts";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { SchoolHighlightsStrip } from "../src/components/SchoolHighlightsStrip.tsx";
import type { UgeplanDocument } from "../src/types.ts";

const TODAY = "2026-11-29";

const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  source: "prose",
  date: "2026-12-01",
  deadline: null,
  type: "husk",
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: over.title,
  prepLeadDays: 1,
  smsRsvpHref: null,
  ...over,
});

describe("Build 35 Choice 1 På skolen highlights & UI", () => {
  it("extracts multi-weekday recurring and special school-day highlights, excludes routine/past/parent items, and deduplicates prose+skema", () => {
    const ugeplaner: UgeplanDocument[] = [
      {
        id: "uge-sofie-49",
        childId: "c1",
        childName: "Sofie",
        weekKey: "naeste_uge",
        isoWeek: "2026-W49",
        provider: "EasyIQ",
        plainText: "",
        sections: [
          {
            heading: "Generelt om ugen",
            body: [
              "I december skal vi til julemorgensang med de andre 0. klasser mandag, onsdag og fredag kl. 8.15.",
              "Vi har dansk og matematik mandag, tirsdag og torsdag.",
              "Læsebogen s. 118-120 til fredag.",
              "Vi var til koncert i onsdags og på biblioteket i går.",
              "Torsdag går vi på biblioteket og mini-bib.",
            ].join("\n"),
          },
          {
            heading: "Onsdag 2/12",
            body: "Onsdag: musikkoncert i bevægelsesrummet.\nHusk madpakke og drikkedunk til juleværksted.",
          },
          {
            heading: "Fredag 4/12",
            body: "Fredag er det fed fredag med juleværksteder.\nTirsdag skal vi gå luciaoptog.",
          },
        ],
        contentHash: "h-sofie",
      },
      {
        id: "uge-mikkel-49",
        childId: "c2",
        childName: "Mikkel",
        weekKey: "naeste_uge",
        isoWeek: "2026-W49",
        provider: "EasyIQ",
        plainText: "Onsdag: biblioteksbesøg i skoletiden.",
        sections: [],
        contentHash: "h-mikkel",
      },
    ];

    const lessons: TimetableLesson[] = [
      {
        child: "Sofie",
        date: "2026-12-02",
        subject: "Matematik · Koncert med Trio Biserka i bevægelsesrummet",
        note: "09:45-10:30",
      },
      { child: "Sofie", date: "2026-12-03", subject: "Bio i salen" },
      { child: "Sofie", date: "2026-12-03", subject: "Dansk" },
      { child: "Sofie", date: "2026-12-03", subject: "Mini SFO" },
      { child: "Sofie", date: "2026-12-03", subject: "Stille morgen" },
      { child: "Sofie", date: "2026-12-03", subject: "10'er mad" },
      { child: "Sofie", date: "2026-12-03", subject: "Vælg selv" },
      {
        child: "Sofie",
        date: "2026-12-03",
        subject: "Trivsel/tirsdag på tværs",
      },
      { child: "Sofie", date: "2026-12-03", subject: "Biologi" },
      { child: "Mikkel", date: "2026-12-04", subject: "Teater i festsalen" },
    ];

    const highlights = extractSchoolDayHighlights({
      ugeplaner,
      lessons,
      todayIso: TODAY,
    });

    const morgensang = highlights.filter((h) =>
      /julemorgensang/i.test(h.title),
    );
    expect(morgensang.map((h) => h.date)).toEqual([
      "2026-11-30",
      "2026-12-02",
      "2026-12-04",
    ]);
    expect(morgensang[0]?.title).toBe("Julemorgensang m. 0. klasser");

    const concerts = highlights.filter(
      (h) =>
        h.child === "Sofie" &&
        h.date === "2026-12-02" &&
        /koncert/i.test(h.title),
    );
    expect(concerts).toHaveLength(1);
    expect(concerts[0]?.title).toContain("Koncert med Trio Biserka");

    for (const expectedRe of [
      /Bio i salen/i,
      /Teater i festsalen/i,
      /Luciaoptog/i,
      /Fed fredag/i,
      /bibliotek/i,
    ]) {
      expect(highlights.some((h) => expectedRe.test(h.title))).toBe(true);
    }

    const allTitles = highlights.map((h) => h.title).join(" | ");
    for (const excluded of [
      "Dansk",
      "Mini SFO",
      "Stille morgen",
      "10'er mad",
      "Vælg selv",
      "Trivsel",
      "Biologi",
      "Læsebogen",
      "onsdags",
      "madpakke",
    ]) {
      expect(allTitles).not.toContain(excluded);
    }
  });

  it("renders passive På skolen strips without checkboxes in HeroCard and OverblikTab respecting selectedChild", () => {
    const stripHtml = renderToString(
      h(SchoolHighlightsStrip, {
        highlights: [
          {
            id: "h1",
            date: "2026-11-30",
            child: "Sofie",
            title: "Julemorgensang m. 0. klasser",
            source: "ugeplan",
          },
        ],
        variant: "week",
      }),
    );
    expect(stripHtml).toContain("På skolen");
    expect(stripHtml).toContain("Julemorgensang m. 0. klasser");
    expect(stripHtml).not.toContain('type="checkbox"');
    expect(stripHtml).not.toContain("Pakket");
    expect(stripHtml).not.toContain("Udført");

    const ugeplaner: UgeplanDocument[] = [
      {
        id: "u-sofie",
        childId: "c1",
        childName: "Sofie",
        weekKey: "naeste_uge",
        isoWeek: "2026-W49",
        provider: "EasyIQ",
        plainText: "",
        sections: [
          {
            heading: "Mandag 30/11",
            body: "Mandag: julemorgensang m. 0. klasser.",
          },
        ],
        contentHash: "u1",
      },
      {
        id: "u-mikkel",
        childId: "c2",
        childName: "Mikkel",
        weekKey: "naeste_uge",
        isoWeek: "2026-W49",
        provider: "EasyIQ",
        plainText: "",
        sections: [
          {
            heading: "Mandag 30/11",
            body: "Mandag: biblioteksbesøg i skoletiden.",
          },
        ],
        contentHash: "u2",
      },
    ];

    const baseProps = {
      todayIso: TODAY,
      now: "2026-11-29T19:00:00+01:00",
      checkedIds: [],
      presence: [],
      ugeplaner,
      lessons: [],
      lunchMenus: [],
      showTomorrow: true,
      copiedBox: null,
      onToggleChecked: vi.fn(),
      onCopyMobilePay: vi.fn(),
      onOpenUrl: vi.fn(),
      onOpenIntake: vi.fn(),
    };

    const sofieDailyHtml = renderToString(
      h(OverblikTab, { ...baseProps, actions: [], selectedChild: "Sofie" }),
    );
    expect(sofieDailyHtml).toContain("På skolen i morgen");
    expect(sofieDailyHtml).toContain("Julemorgensang m. 0. klasser");
    expect(sofieDailyHtml).not.toContain("Biblioteksbesøg");

    const visAlleHtml = renderToString(
      h(OverblikTab, {
        ...baseProps,
        defaultShowAll: true,
        actions: [
          mkAct({ id: "a-w49", child: "Mikkel", title: "Husk regntøj" }),
        ],
        selectedChild: "Mikkel",
      }),
    );
    expect(visAlleHtml).toContain("På skolen");
    expect(visAlleHtml).toContain("Biblioteksbesøg i skoletiden");
    expect(visAlleHtml).not.toContain("Julemorgensang");
  });
});
