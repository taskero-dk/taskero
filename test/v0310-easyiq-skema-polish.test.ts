import { describe, expect, it } from "vitest";
import { parseCalendarEventsAndMeetings } from "../src/aula/aula-calendar-parser.ts";
import { normalizeTimetableLessons } from "../src/aula/aula-skema-normalizer.ts";
import { stripHtmlToText } from "../src/aula/aula-text-utils.ts";
import { appendSkoleportalSections } from "../src/aula/easyiq-parser.ts";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import { makeUgeplanDoc } from "../src/aula/weekplan-resilience.ts";
import type { AulaChild } from "../src/types.ts";

const TODAY = "2026-11-27";

describe("v0.3.10 polish: EasyIQ entities/empty rows & BHK co-teaching", () => {
  it("decodes EasyIQ typographic HTML entities and skips empty dated/Børnehaveklassen bloat", () => {
    expect(
      stripHtmlToText(
        "<p>&ldquo;God weekend&rdquo; &ndash; læs s. 4 &mdash; tak &amp;ldquo;alle&amp;rdquo;!</p>",
      ),
    ).toBe("“God weekend” – læs s. 4 — tak “alle”!");

    const sections: Array<{ heading: string; body: string }> = [];
    appendSkoleportalSections(
      sections,
      JSON.stringify({
        IsVisible: true,
        Text: "<p>&ldquo;Vi øver jul&rdquo; &ndash; god uge!</p><p>Børnehaveklassen</p>",
        WeekPlans: [
          {
            IsVisible: true,
            ActivityName: "0.A",
            Text: "<p>Børnehaveklassen</p>",
          },
          {
            IsVisible: true,
            ActivityName: "Ekstra",
            Text: "<p>Husk &mdash; ekstra trøje.</p><p>Børnehaveklassen</p>",
          },
        ],
      }),
      JSON.stringify([
        {
          StartTime: "2026-11-30T08:00:00",
          Title: "Dansk",
          Description: "",
        },
        {
          StartTime: "2026-11-30T09:00:00",
          Title: "Matematik",
          Description: "<p>&nbsp;</p>",
        },
        {
          StartTime: "2026-11-30T10:00:00",
          Title: "Børnehaveklassen",
          Description: "Børnehaveklassen",
        },
        {
          StartTime: "2026-12-01T08:00:00",
          Title: "Børnehaveklassen",
          Description: "",
        },
        {
          StartTime: "2026-12-02T10:00:00",
          Title: "Idræt",
          Description: "",
        },
        {
          StartTime: "2026-12-03T08:00:00",
          Title: "Dansk",
          Description: "<p>&ldquo;Læs side 10&rdquo; &ndash; vigtigt.</p>",
        },
      ]),
    );

    expect(sections).toEqual([
      { heading: "Ugebrev", body: "“Vi øver jul” – god uge!" },
      { heading: "Ekstra", body: "Husk — ekstra trøje." },
      { heading: "2026-12-02 · Idræt", body: "" },
      { heading: "2026-12-03 · Dansk", body: "“Læs side 10” – vigtigt." },
    ]);

    const child: AulaChild = {
      id: "4001",
      userId: "u-4001",
      profileId: "p-4001",
      name: "Alma Test",
      firstName: "Alma",
      institutionName: "Birkehøj Skole",
      institutionCode: "BH01",
      className: "0.A",
      classGroupId: "g-0a",
    };
    const doc = makeUgeplanDoc({
      child,
      weekKey: "naeste_uge",
      isoWeek: "2026-W49",
      provider: "EasyIQ",
      sections,
    });
    expect(doc).not.toBeNull();
    expect(doc?.plainText).not.toContain("Børnehaveklassen");
    expect(doc?.plainText).not.toContain("2026-11-30 · Dansk");
    expect(doc?.plainText).not.toContain("2026-11-30 · Matematik");
    expect(doc?.plainText).toContain("2026-12-02 · Idræt");

    const rec = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: [{ child: "Alma", date: "2026-12-02", subject: "IDR" }],
      weekPlanDocs: doc
        ? [
            {
              ...doc,
              sections: [
                ...doc.sections,
                { heading: "2026-11-30 · Dansk", body: "Vi øver bogstaver." },
              ],
            },
          ]
        : [],
      extractedActions: [],
      actionSourceMap: {},
      actionProducedBy: {},
    });
    expect(rec.silentPeAlerts).toHaveLength(0);
  });

  it("ranks Børnehaveklasse above overlapping Pædagog/STØT/TIMA while yielding to core subjects", () => {
    const barnC: AulaChild = {
      id: "303",
      userId: "u-303",
      profileId: "p-303",
      name: "Noah Test",
      firstName: "Noah",
      institutionName: "Birkehøj Skole",
      institutionCode: "BH01",
      className: "0.B",
      classGroupId: "g-0b",
    };

    const parsed = parseCalendarEventsAndMeetings({
      todayIso: TODAY,
      children: [barnC],
      events: [
        {
          id: "bhk-1",
          type: "lesson",
          title: "Børnehaveklasse",
          startDateTime: "2026-12-01T10:00:00+01:00",
          endDateTime: "2026-12-01T11:30:00+01:00",
          belongsToProfiles: [barnC.id],
          primaryResource: { name: "04" },
          lesson: { lessonStatus: "normal", participants: [] },
        },
        {
          id: "paed-1",
          type: "lesson",
          title: "Pædagog",
          startDateTime: "2026-12-01T10:00:00+01:00",
          endDateTime: "2026-12-01T10:45:00+01:00",
          belongsToProfiles: [barnC.id],
          primaryResource: { name: "04" },
          lesson: { lessonStatus: "normal", participants: [] },
        },
        {
          id: "stot-1",
          type: "lesson",
          title: "STØT",
          startDateTime: "2026-12-01T10:45:00+01:00",
          endDateTime: "2026-12-01T11:30:00+01:00",
          belongsToProfiles: [barnC.id],
          lesson: { lessonStatus: "normal", participants: [] },
        },
        {
          id: "tima-1",
          type: "lesson",
          title: "TIMA",
          startDateTime: "2026-12-01T10:00:00+01:00",
          endDateTime: "2026-12-01T11:30:00+01:00",
          belongsToProfiles: [barnC.id],
          lesson: { lessonStatus: "normal", participants: [] },
        },
        {
          id: "paed-solo",
          type: "lesson",
          title: "Pædagog",
          startDateTime: "2026-12-01T12:00:00+01:00",
          endDateTime: "2026-12-01T12:45:00+01:00",
          belongsToProfiles: [barnC.id],
          lesson: { lessonStatus: "normal", participants: [] },
        },
      ],
    });

    expect(parsed.lessons).toEqual([
      {
        child: "Noah",
        date: "2026-12-01",
        subject: "Børnehaveklasse",
        note: "10:00-11:30 · lok. 04",
      },
      {
        child: "Noah",
        date: "2026-12-01",
        subject: "Pædagog",
        note: "12:00-12:45",
      },
    ]);

    const norm = normalizeTimetableLessons(
      [
        {
          child: "Noah",
          date: "2026-12-02",
          subject: "BHK",
          note: "08:00-12:00",
        },
        {
          child: "Noah",
          date: "2026-12-02",
          subject: "DAN",
          note: "08:00-09:30",
        },
        {
          child: "Noah",
          date: "2026-12-02",
          subject: "PÆD",
          note: "10:00-10:45",
        },
      ],
      { todayIso: TODAY },
    );
    expect(norm).toEqual([
      {
        child: "Noah",
        date: "2026-12-02",
        subject: "Dansk",
        note: "08:00-09:30",
      },
      {
        child: "Noah",
        date: "2026-12-02",
        subject: "Pædagog",
        note: "10:00-10:45",
      },
    ]);
  });
});
