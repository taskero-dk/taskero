import { deriveTimetableGearFallbacks } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { parseCalendarEventsAndMeetings } from "../src/aula/aula-calendar-parser.ts";
import {
  classifyAndExpandAulaSubject,
  normalizeTimetableLessons,
} from "../src/aula/aula-skema-normalizer.ts";
import {
  buildSkemaWeekView,
  ScheduleMeetingsSection,
} from "../src/components/AulaScheduleSection.tsx";
import type { AulaChild, ChildPresence } from "../src/types.ts";

const TODAY = "2026-11-27"; // Friday in 2026-W48
const mkChild = (id: string, firstName: string, cls: string): AulaChild => ({
  id,
  userId: `u-${id}`,
  profileId: `p-${id}`,
  name: `${firstName} Test`,
  firstName,
  institutionName: "Birkehøj Skole",
  institutionCode: "BH01",
  className: cls,
  classGroupId: `g-${cls}`,
});
const ALMA = mkChild("201", "Alma", "2.A");
const EMIL = mkChild("202", "Emil", "0.A");
const lsn = (child: string, date: string, subject: string, note: string) => ({
  child,
  date,
  subject,
  note,
});
const mkPresence = (over: Partial<ChildPresence>): ChildPresence => ({
  childId: ALMA.id,
  childName: "Alma",
  statusCode: 3,
  statusLabel: "Til stede",
  location: null,
  checkInTime: "08:00",
  checkOutTime: null,
  entryTime: null,
  exitTime: null,
  exitWith: null,
  selfDeciderStartTime: null,
  selfDeciderEndTime: null,
  spareTimeActivity: null,
  comment: null,
  isPickedUp: false,
  ...over,
});

function ev(
  id: string,
  title: string,
  date: string,
  start: string,
  end: string,
  opts: {
    childIds?: string[];
    room?: string;
    status?: string;
    sub?: string;
  } = {},
): Record<string, unknown> {
  return {
    id,
    type: "lesson",
    title,
    startDateTime: `${date}T${start}:00+01:00`,
    endDateTime: `${date}T${end}:00+01:00`,
    belongsToProfiles: opts.childIds ?? [ALMA.id],
    ...(opts.room ? { primaryResource: { name: opts.room } } : {}),
    lesson: {
      lessonStatus: opts.status ?? "normal",
      participants: opts.sub
        ? [{ participantRole: "substituteTeacher", teacherName: opts.sub }]
        : [],
    },
  };
}

describe("Aula Skema normalizer, parser & Ugeskema UI", () => {
  it("handles solo vs overlapping PÆD/STØT/TIMA, initials, BHK, Fagdag takeover, and Generelt om ugen", () => {
    const parsed = parseCalendarEventsAndMeetings({
      todayIso: TODAY,
      children: [ALMA, EMIL],
      events: [
        // EasyIQ structural placeholder + >21d lesson + 100d meeting
        {
          id: "gen-1",
          type: "event",
          title: "Generelt om ugen",
          startDateTime: "2026-11-30T00:00:00+01:00",
          endDateTime: "2026-12-04T23:59:00+01:00",
          belongsToProfiles: [ALMA.id],
        },
        ev("gen-2", "Generelt om ugen", "2026-11-30", "08:00", "14:00"),
        ev("far-p", "PÆD", "2027-01-11", "08:00", "08:45"),
        ev("far-d", "DAN", "2027-01-11", "08:00", "08:45"),
        {
          id: "meet-100",
          type: "school_home_meeting",
          title: "Skole-hjem samtale",
          startDateTime: "2027-02-15T15:00:00+01:00",
          endDateTime: "2027-02-15T15:20:00+01:00",
          belongsToProfiles: [ALMA.id],
        },
        // Alma Mon: DAN, KLA, 12 overlaps PÆD/STØT/TIMA/JHA; solo PÆD & STØT kept in afternoon
        ev("dan2", "DAN, KLA, 12", "2026-11-30", "08:45", "09:30", {
          room: "Lokale 12",
        }),
        ev("dan1", "DAN, KLA, 12", "2026-11-30", "08:00", "08:45", {
          room: "Lokale 12",
        }),
        ev("p-ov", "PÆD", "2026-11-30", "08:00", "08:45"),
        ev("s-ov", "STØT 2.A", "2026-11-30", "08:00", "08:45"),
        ev("ti-ov", "TIMA", "2026-11-30", "08:45", "09:30"),
        ev("ini-ov", "JHA", "2026-11-30", "08:00", "08:45"),
        ev("p-can", "PÆD", "2026-11-27", "14:00", "14:45", {
          status: "cancelled",
        }),
        ev("mat1", "MAT", "2026-11-30", "09:50", "11:20", {
          room: "12",
          status: "substitute",
          sub: "Freja",
        }),
        ev("p-solo", "PÆD", "2026-11-30", "12:00", "12:45"),
        ev("s-solo", "STØT", "2026-12-01", "13:00", "13:45"),
        // Alma Tue: multi-hour excursion block replaces overlapped regular 45-min lessons
        ev("exc", "Udflugt til museet", "2026-12-01", "08:30", "12:30"),
        ev("eng-ov", "ENG", "2026-12-01", "08:30", "09:15"),
        ev("mus-ov", "MUS", "2026-12-01", "10:00", "10:45"),
        // Emil Mon: Fagdag replaces overlapped Dansk + BHK/Børnehaveklassen; solo BHK kept Tue
        ev("fag", "Fagdag", "2026-11-30", "09:00", "11:00", {
          childIds: [EMIL.id],
        }),
        ev("ed-ov", "DAN", "2026-11-30", "09:00", "09:45", {
          childIds: [EMIL.id],
        }),
        ev("ebhk-ov", "BHK", "2026-11-30", "08:00", "12:00", {
          childIds: [EMIL.id],
        }),
        ev("ebhk-kl", "Bh.klasse", "2026-11-30", "09:00", "10:00", {
          childIds: [EMIL.id],
        }),
        ev("e-usu", "USU", "2026-11-30", "11:30", "12:15", {
          childIds: [EMIL.id],
        }),
        ev("ebhk-solo", "BHK", "2026-12-01", "08:00", "10:00", {
          childIds: [EMIL.id],
        }),
      ],
    });

    expect(parsed.meetings).toHaveLength(1);
    expect(parsed.meetings[0]?.startIso).toContain("2027-02-15");
    expect(parsed.calendarActions).toHaveLength(0);
    expect(
      parsed.lessons.every((l) => l.date >= TODAY && l.date <= "2026-12-18"),
    ).toBe(true);
    expect(
      parsed.lessons.some((l) =>
        /Generelt om ugen|JHA|TIMA|Bh\.klasse/i.test(l.subject),
      ),
    ).toBe(false);

    const almaMon = parsed.lessons.filter(
      (l) => l.child === "Alma" && l.date === "2026-11-30",
    );
    expect(almaMon.map((l) => l.subject)).toEqual([
      "Dansk",
      "Matematik",
      "Pædagog",
    ]);
    expect(almaMon[0]?.note).toBe("08:00-09:30 · lok. 12");
    expect(almaMon[1]?.note).toContain("Vikar: Freja");

    const almaTue = parsed.lessons.filter(
      (l) => l.child === "Alma" && l.date === "2026-12-01",
    );
    expect(almaTue.map((l) => l.subject)).toEqual([
      "Udflugt til museet",
      "Støtte",
    ]);

    const emilMon = parsed.lessons.filter(
      (l) => l.child === "Emil" && l.date === "2026-11-30",
    );
    expect(emilMon.map((l) => l.subject)).toEqual([
      "Fagdag",
      "Understøttende undervisning",
    ]);
    const emilTue = parsed.lessons.filter(
      (l) => l.child === "Emil" && l.date === "2026-12-01",
    );
    expect(emilTue.map((l) => l.subject)).toEqual(["Børnehaveklasse"]);
  });

  it("expands Danish Aula subject code dictionary + comma suffixes and triggers gear fallbacks", () => {
    const pairs = (
      "DAN=Dansk|DAN, KLA, 12=Dansk|MAT=Matematik|ENG=Engelsk|IDR=Idræt|MUS=Musik|" +
      "NT=Natur/teknologi|N/T=Natur/teknologi|BIL=Billedkunst|BILL=Billedkunst|KRI=Kristendom|" +
      "HIS=Historie|HÅV=Håndværk og design|HDS=Håndværk og design|H&D=Håndværk og design|" +
      "BHK=Børnehaveklasse|MINI SFO=Mini SFO|FAGDAG=Fagdag|TYS=Tysk|SAM=Samfundsfag|" +
      "GEO=Geografi|BIO=Biologi|FYS=Fysik/kemi|F/K=Fysik/kemi|MAD=Madkundskab|M&H=Madkundskab|" +
      "KLA=Klassens tid|USU=Understøttende undervisning|UUV=Understøttende undervisning|" +
      "PÆD=Pædagog|STØT=Støtte|SVØ=Svømning|DAN 2.A=Dansk"
    )
      .split("|")
      .map((s) => s.split("=") as [string, string]);
    for (const [code, expected] of pairs) {
      expect(classifyAndExpandAulaSubject(code).subject).toBe(expected);
    }
    expect(classifyAndExpandAulaSubject("Aktivitetsdag").kind).toBe("subject");

    const parsed = parseCalendarEventsAndMeetings({
      todayIso: TODAY,
      children: [ALMA],
      events: [
        ev("g1", "IDR", "2026-11-30", "10:00", "11:30"),
        ev("g2", "SVØ", "2026-12-02", "09:00", "10:30"),
      ],
    });
    expect(
      deriveTimetableGearFallbacks(parsed.lessons, []).map((a) => a.title),
    ).toEqual([
      "Husk idrætstøj (fra skema)",
      "Husk badetøj og håndklæde (fra skema)",
    ]);
  });

  it("dedupes, merges contiguous slots per child, and keeps distinct rooms/vikars split", () => {
    const out = normalizeTimetableLessons(
      [
        lsn("Alma", "2026-11-30", "DAN", "08:45-09:30 · Lokale 12"),
        lsn("Alma", "2026-11-30", "DAN", "08:00-08:45 · Lokale 12"),
        lsn("Alma", "2026-11-30", "DAN", "08:00-08:45 · Lokale 12"),
        lsn("Emil", "2026-11-30", "MAT", "08:00-08:45 · 4"),
        lsn("Emil", "2026-11-30", "MAT", "08:45-09:30 · 4"),
        lsn("Alma", "2026-11-30", "MAT", "09:45-10:30 · 12"),
        lsn("Alma", "2026-11-30", "MAT", "Vikar · 10:30-11:15 · 12"),
      ],
      { todayIso: TODAY },
    );
    expect(out).toEqual([
      lsn("Alma", "2026-11-30", "Dansk", "08:00-09:30 · lok. 12"),
      lsn("Emil", "2026-11-30", "Matematik", "08:00-09:30 · lok. 4"),
      lsn("Alma", "2026-11-30", "Matematik", "09:45-10:30 · lok. 12"),
      lsn("Alma", "2026-11-30", "Matematik", "Vikar · 10:30-11:15 · lok. 12"),
    ]);
  });

  it("computes spans (ignoring 05:00), suppresses off-days, handles overnight resets & look-ahead", () => {
    const lessons = [
      lsn("Alma", "2026-11-26", "DAN", "08:00-09:30 · 12"),
      lsn("Alma", "2026-11-27", "MAT", "08:00-09:30 · 12"),
      lsn("Alma", "2026-11-27", "IDR", "11:45-13:15 · Hal B"),
      lsn("Alma", "2026-11-30", "DAN", "08:00-08:45 · Lokale 12"),
      lsn("Alma", "2026-11-30", "DAN", "08:45-09:30 · Lokale 12"),
      lsn("Alma", "2026-11-30", "ENG", "Vikar: Freja · 09:50-11:20 · 12"),
      lsn("Alma", "2026-11-30", "MUS", "11:45-13:15 · Musik · Aflyst"),
      lsn("Alma", "2026-11-30", "KRI", "11:45-13:15 · 12"),
    ];

    // Overnight resets MUST NOT trigger look-ahead flip on Thursday morning
    for (const reset of [
      mkPresence({ statusCode: 0, statusLabel: "Ikke kommet" }),
      mkPresence({ statusCode: 2, statusLabel: "Ferie/Fri" }),
      mkPresence({ statusCode: -1, statusLabel: "unknown" }),
      mkPresence({ statusCode: -1, statusLabel: "unavailable" }),
    ]) {
      const v = buildSkemaWeekView(lessons, "2026-11-26", "09:00", {
        presence: [reset],
      });
      expect(v.focusDateIso).toBe("2026-11-26");
      expect(v.defaultWeek).toBe("denne_uge");
    }

    // Checked out or >=16:00 on Thursday flips highlight to tomorrow (Friday 2026-11-27)
    const thuOut = buildSkemaWeekView(lessons, "2026-11-26", "14:00", {
      presence: [
        mkPresence({
          statusCode: 8,
          statusLabel: "Hentet / Gået",
          checkOutTime: "13:45",
          isPickedUp: true,
        }),
      ],
    });
    expect(thuOut.focusDateIso).toBe("2026-11-27");
    expect(thuOut.defaultWeek).toBe("denne_uge");
    expect(
      buildSkemaWeekView(lessons, "2026-11-26", "16:30").focusDateIso,
    ).toBe("2026-11-27");

    // Friday evening & Saturday auto-select Næste uge
    expect(buildSkemaWeekView(lessons, "2026-11-27", "16:00").defaultWeek).toBe(
      "naeste_uge",
    );
    expect(buildSkemaWeekView(lessons, "2026-11-28", "11:00").defaultWeek).toBe(
      "naeste_uge",
    );

    // Off-day suppression (syg / fri / ferie / lukket) & 05:00 placeholder ignored
    const offView = buildSkemaWeekView(lessons, "2026-11-26", "10:00", {
      presence: [
        mkPresence({
          statusCode: 1,
          statusLabel: "Syg",
          entryTime: "05:00",
          exitTime: "05:00",
        }),
      ],
      offDays: [{ date: "2026-11-27", child: "Alma", reason: "Fri" }],
    });
    expect(offView.thisWeek.days).toHaveLength(0);

    // Preschool entryTime–exitTime (ignoring 05:00) + Gå-selv span
    const preView = buildSkemaWeekView([], "2026-11-26", "10:00", {
      presence: [
        mkPresence({
          childName: "Emil",
          entryTime: "08:05",
          exitTime: "15:30",
          selfDeciderStartTime: "14:45",
        }),
        mkPresence({
          childName: "Alma",
          entryTime: "05:00",
          exitTime: "05:00",
        }),
      ],
    });
    expect(preView.thisWeek.days[0]?.childSpans).toEqual([
      {
        child: "Emil",
        startTime: "08:05",
        endTime: "15:30",
        label: "08:05–15:30",
        extraLabel: "Gå-selv 14:45",
      },
    ]);

    const html = renderToString(
      h(ScheduleMeetingsSection, {
        lessons,
        meetings: [],
        birthdays: [],
        matchesChild: () => true,
        todayIso: "2026-11-28",
        nowTime: "11:00",
      }),
    );
    for (const s of [
      "Denne uge",
      "Næste uge",
      "Mandag 30. nov",
      "08:00–13:15",
      "08:00–09:30 · Dansk · lok. 12",
      "Vikar",
      "bg-ochre-tint",
      "Aflyst",
      "bg-clay-tint",
    ]) {
      expect(html).toContain(s);
    }
  });
});
