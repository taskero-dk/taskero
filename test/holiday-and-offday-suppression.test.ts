import { describe, expect, it } from "vitest";
import { parseCalendarEventsAndMeetings } from "../src/aula/aula-calendar-parser.ts";
import { normalizeTimetableLessons } from "../src/aula/aula-skema-normalizer.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { appendSkoleportalSections } from "../src/aula/easyiq-parser.ts";
import { extractSchoolDayHighlights } from "../src/aula/school-highlights.ts";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { UgeplanDocument } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-16";

describe("Taskero mobile holiday & multi-day off-day suppression", () => {
  it("expands multi-day Aula calendar holidays into offDates and suppresses both skema lessons and ugeplan fallbacks", () => {
    const demo = buildDemoState(TODAY);
    const firstChild = demo.children[0];
    if (!firstChild) throw new Error("Missing demo child");
    const albert = {
      ...firstChild,
      id: "2001",
      firstName: "Albert",
      name: "Albert Test",
    };

    const parsed = parseCalendarEventsAndMeetings({
      todayIso: TODAY,
      children: [albert],
      events: [
        {
          id: "hol-xmas",
          type: "event",
          title: "Juleferie",
          allDay: true,
          startDateTime: "2026-12-21T00:00:00+01:00",
          endDateTime: "2027-01-03T23:59:59+01:00",
          belongsToProfiles: ["2001"],
        },
        {
          id: "lsn-21",
          type: "lesson",
          title: "Idræt",
          startDateTime: "2026-12-21T08:00:00+01:00",
          endDateTime: "2026-12-21T09:30:00+01:00",
          belongsToProfiles: ["2001"],
          lesson: { lessonStatus: "normal", participants: [] },
        },
        {
          id: "lsn-18",
          type: "lesson",
          title: "Idræt",
          startDateTime: "2026-12-18T08:00:00+01:00",
          endDateTime: "2026-12-18T09:30:00+01:00",
          belongsToProfiles: ["2001"],
          lesson: { lessonStatus: "normal", participants: [] },
        },
      ],
    });

    expect(parsed.lessons.map((l) => l.date)).toEqual(["2026-12-18"]);
    expect(parsed.offDates.map((d) => d.date)).toContain("2026-12-21");
    expect(parsed.offDates.map((d) => d.date)).toContain("2026-12-24");
    expect(parsed.offDates.map((d) => d.date)).toContain("2026-12-25");
    expect(parsed.offDates.map((d) => d.date)).toContain("2027-01-03");

    // Even if a multi-day holiday started before todayIso, remaining days stay suppressed
    const midHoliday = parseCalendarEventsAndMeetings({
      todayIso: "2026-12-22",
      children: [albert],
      events: [
        {
          id: "hol-mid",
          type: "event",
          title: "Juleferie",
          allDay: true,
          startDateTime: "2026-12-19T00:00:00+01:00",
          endDateTime: "2027-01-03T23:59:59+01:00",
          belongsToProfiles: ["2001"],
        },
      ],
    });
    expect(midHoliday.offDates.map((d) => d.date)).toContain("2026-12-22");
    expect(midHoliday.offDates.map((d) => d.date)).toContain("2026-12-25");
    expect(midHoliday.offDates.map((d) => d.date)).not.toContain("2026-12-21");

    const w52Doc: UgeplanDocument = {
      id: "EasyIQ:2001:naeste_uge",
      childId: "2001",
      childName: "Albert",
      weekKey: "naeste_uge",
      isoWeek: "2026-W52",
      provider: "EasyIQ",
      plainText: [
        "2026-12-21 · Idræt",
        "2026-12-24 · Bibliotek",
        "2026-12-25 · Idræt",
      ].join("\n"),
      sections: [
        { heading: "2026-12-21 · Idræt", body: "" },
        { heading: "2026-12-24 · Bibliotek", body: "" },
        { heading: "2026-12-25 · Idræt", body: "" },
      ],
      contentHash: "h-w52",
    };

    const reconciled = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: parsed.lessons,
      calendarOffDates: parsed.offDates,
      weekPlanDocs: [w52Doc],
      extractedActions: [],
      actionSourceMap: {},
      actionProducedBy: {},
    });
    expect(reconciled.actions.map((a) => `${a.date}:${a.title}`)).toEqual([
      "2026-12-18:Husk idrætstøj (fra skema)",
    ]);
  });

  it("keeps EasyIQ multi-day holiday events without misclassifying them as formal assignments", () => {
    const sections: Array<{ heading: string; body: string }> = [];
    appendSkoleportalSections(
      sections,
      "{}",
      JSON.stringify([
        {
          Title: "Juleferie",
          StartDate: "2026-12-21T00:00:00",
          EndDate: "2026-12-26T00:00:00",
          Description: "",
        },
        {
          Title: "Bibliotek",
          StartTime: "2026-12-24T09:00:00",
          Description: "",
        },
        {
          Title: "Idræt",
          StartTime: "2026-12-25T10:00:00",
          Description: "",
        },
      ]),
    );
    expect(sections[0]).toEqual({
      heading: "2026-12-21 - 2026-12-25 · Juleferie",
      body: "",
    });
    expect(sections.some((s) => /Aflevering/.test(s.heading))).toBe(false);
  });

  it("strips lessons and school highlights on Danish holidays (24/12, 25/12, Skærtorsdag)", () => {
    const normalized = normalizeTimetableLessons(
      [
        {
          child: "Albert",
          date: "2026-12-17",
          subject: "Dansk",
          note: "08:00-09:30",
        },
        {
          child: "Albert",
          date: "2026-12-24",
          subject: "Bibliotek",
          note: "09:00-10:00",
        },
        {
          child: "Albert",
          date: "2026-12-25",
          subject: "Idræt",
          note: "10:00-11:30",
        },
      ],
      { todayIso: TODAY },
    );
    expect(normalized.map((l) => l.date)).toEqual(["2026-12-17"]);

    const highlights = extractSchoolDayHighlights({
      todayIso: TODAY,
      ugeplaner: [
        {
          id: "EasyIQ:a:w51",
          childId: "c1",
          childName: "Arthur",
          weekKey: "denne_uge",
          isoWeek: "2026-W51",
          provider: "EasyIQ",
          plainText: "Fælles morgenmad og julehygge",
          sections: [
            {
              heading: "2026-12-17 · Ugeplan",
              body: "Fælles morgenmad og julehygge",
            },
            { heading: "2026-12-24 · Ugeplan", body: "Julehygge i klassen" },
          ],
          contentHash: "h-hl",
        },
      ],
      lessons: [],
    });
    expect(highlights.map((h) => h.date)).toEqual(["2026-12-17"]);
  });

  it("suppresses 24/12 and 25/12 (fra ugeplan) end-to-end inside syncLiveAula", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const customBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("Calendar/CalendarGetWeekplanEvents")) {
          if (req.url.includes("2026-12-21")) {
            return {
              status: 200,
              body: JSON.stringify([
                { Title: "Bibliotek", StartTime: "2026-12-24T09:00:00" },
                { Title: "Idræt", StartTime: "2026-12-25T10:00:00" },
              ]),
            };
          }
          return { status: 200, body: "[]" };
        }
        if (req.url.includes("Calendar/WeekPlan")) {
          return {
            status: 200,
            body: JSON.stringify({ IsVisible: true, Text: "", WeekPlans: [] }),
          };
        }
        if (req.url.includes("calendar.getEventsByProfileIdsAndResourceIds")) {
          return {
            status: 200,
            body: JSON.stringify({
              status: { code: 0 },
              data: [
                {
                  id: 900,
                  type: "event",
                  title: "Juleferie",
                  allDay: true,
                  startDateTime: "2026-12-21T00:00:00+01:00",
                  endDateTime: "2027-01-03T23:59:59+01:00",
                  belongsToProfiles: [2001, 2002],
                },
              ],
            }),
          };
        }
        if (req.url.includes("messaging.getThreads")) {
          return {
            status: 200,
            body: JSON.stringify({ data: { threads: [] } }),
          };
        }
        if (req.url.includes("posts.getAllPosts")) {
          return { status: 200, body: JSON.stringify({ data: { posts: [] } }) };
        }
        return base.aulaHttpRequest(req);
      },
    };

    const synced = await syncLiveAula(
      buildDemoState(TODAY),
      customBridge,
      TODAY,
    );
    expect(
      synced.actions.filter(
        (a) => a.date === "2026-12-24" || a.date === "2026-12-25",
      ),
    ).toEqual([]);
  });
});
