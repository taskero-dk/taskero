import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  deriveTimetableGearFallbacks,
  extractUgeplanTimetableLessons,
  isCancelledTimetableLesson,
} from "skole-parser";
import { describe, expect, it } from "vitest";
import {
  classifyAndExpandAulaSubject,
  normalizeTimetableLessons,
} from "../src/aula/aula-skema-normalizer.ts";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import {
  APP_VERSION,
  APP_VERSION_CODE,
} from "../src/auth/beta-feedback-api.ts";

const TODAY = "2026-11-30";
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const GRADLE_PATH = join(TEST_DIR, "../android/app/build.gradle.kts");

describe("Track 3 skema subject codes, grid cells, cancellation gear suppression & Build 33", () => {
  it("maps PLC, BIB, KR, BEV, FF and Aula grid cells with teacher initials and rooms", () => {
    const cases: Array<[string, string, string]> = [
      ["PLC", "Pædagogisk Læringscenter", "subject"],
      ["Pædagogisk Læringscenter", "Pædagogisk Læringscenter", "subject"],
      ["BIB", "Bibliotek", "subject"],
      ["MP BIB 4A", "Bibliotek", "subject"],
      ["MP, BIB, 4A", "Bibliotek", "subject"],
      ["MB UUV 4A", "Understøttende undervisning", "subject"],
      ["CL IDR Hal", "Idræt", "subject"],
      ["KK SVØM SVØ", "Svømning", "subject"],
      ["SF HDS H/D", "Håndværk og design", "subject"],
      ["RB N/T NT", "Natur/teknologi", "subject"],
      ["CL MUS Musik", "Musik", "subject"],
      ["KI BIL Bill", "Billedkunst", "subject"],
      ["MP Pædagogisk Læringscenter 4A", "Pædagogisk Læringscenter", "subject"],
      ["KR", "Kristendom", "subject"],
      ["BEV 2A", "Bevægelse", "subject"],
      ["FF", "Faglig fordybelse", "subject"],
      ["HDS (4B)", "Håndværk og design", "subject"],
      ["MAD 5A", "Madkundskab", "subject"],
      ["JHA", "JHA", "aux_fallback"],
    ];
    for (const [raw, subject, kind] of cases) {
      expect(classifyAndExpandAulaSubject(raw)).toMatchObject({
        subject,
        kind,
      });
    }

    const lessons = normalizeTimetableLessons(
      [
        {
          child: "Freja",
          date: "2026-12-01",
          subject: "PLC",
          note: "09:00-09:45",
        },
        {
          child: "Freja",
          date: "2026-12-02",
          subject: "Pædagogisk Læringscenter",
          note: "10:15-11:00",
        },
        {
          child: "Freja",
          date: "2026-12-04",
          subject: "MP BIB 4A",
          note: "08:15-09:00 · Normperiod",
        },
        {
          child: "Freja",
          date: "2026-12-04",
          subject: "MB UUV 4A",
          note: "10:55-11:40",
        },
        {
          child: "Freja",
          date: "2026-12-03",
          subject: "BEV 2A",
          note: "09:45-10:15",
        },
        {
          child: "Freja",
          date: "2026-12-03",
          subject: "KR",
          note: "08:15-09:00",
        },
        {
          child: "Freja",
          date: "2026-12-03",
          subject: "FF",
          note: "13:00-13:45",
        },
      ],
      { todayIso: TODAY },
    );
    expect(lessons.some((l) => /MB UUV|MP BIB/.test(l.subject))).toBe(false);

    const gear = deriveTimetableGearFallbacks(lessons, []);
    expect(gear.map((g) => `${g.date}:${g.title}`)).toEqual([
      "2026-12-01:Husk biblioteksbøger (fra skema)",
      "2026-12-02:Husk biblioteksbøger (fra skema)",
      "2026-12-04:Husk biblioteksbøger (fra skema)",
    ]);
    expect(
      extractUgeplanTimetableLessons(
        "Tirsdag 1/12\n09:00-09:45 PLC\nOnsdag 2/12\n10:00-10:45 Skolebibliotek",
        TODAY,
        "Freja",
      ),
    ).toEqual([
      { child: "Freja", date: "2026-12-01", subject: "PLC" },
      { child: "Freja", date: "2026-12-02", subject: "Skolebibliotek" },
    ]);
  });

  it("suppresses gear on cancelled skema lessons while preserving Vikar and same-day active gear", () => {
    const normalized = normalizeTimetableLessons(
      [
        {
          child: "Oskar",
          date: "2026-12-01",
          subject: "IDR",
          note: "Vikar: Mette · 08:15-09:00 · Hal",
        },
        {
          child: "Oskar",
          date: "2026-12-02",
          subject: "IDR (aflyst)",
          note: "10:10-11:40 · Hal",
        },
        {
          child: "Oskar",
          date: "2026-12-02",
          subject: "BIB",
          note: "12:00-12:45",
        },
        {
          child: "Oskar",
          date: "2026-12-03",
          subject: "SVØ",
          note: "Ingen undervisning · 09:00-10:30",
        },
        {
          child: "Oskar",
          date: "2026-12-04",
          subject: "PLC - udgår",
          note: "11:00-11:45",
        },
      ],
      { todayIso: TODAY },
    );
    expect(normalized[0]?.note).toBe("Vikar: Mette · 08:15-09:00 · Hal");
    expect(normalized[1]?.note).toContain("Aflyst");

    const gear = deriveTimetableGearFallbacks(normalized, []);
    expect(gear.map((g) => `${g.date}:${g.title}`)).toEqual([
      "2026-12-01:Husk idrætstøj (fra skema)",
      "2026-12-02:Husk biblioteksbøger (fra skema)",
    ]);

    expect(
      isCancelledTimetableLesson({
        date: "2026-12-02",
        subject: "Idræt",
        cancelled: true,
      } as never),
    ).toBe(true);
    expect(
      isCancelledTimetableLesson({
        date: "2026-12-02",
        subject: "Idræt",
        rawTitle: "IDR (udgår)",
      } as never),
    ).toBe(true);
    expect(
      isCancelledTimetableLesson({
        date: "2026-12-02",
        subject: "Idræt",
        note: "Fridag",
      }),
    ).toBe(true);
    expect(
      isCancelledTimetableLesson({
        date: "2026-12-02",
        subject: "Idræt",
        note: "Ferie",
      }),
    ).toBe(true);
    expect(
      isCancelledTimetableLesson({
        date: "2026-12-02",
        subject: "Idræt",
        note: "Lukket",
      }),
    ).toBe(true);
    expect(
      isCancelledTimetableLesson({
        date: "2026-12-02",
        subject: "Idræt",
        note: "Vikar: Mette",
      }),
    ).toBe(false);

    const directFlagGear = deriveTimetableGearFallbacks(
      [
        {
          child: "Oskar",
          date: "2026-12-02",
          subject: "Svømning",
          cancelled: true,
        } as never,
      ],
      [],
    );
    expect(directFlagGear).toHaveLength(0);

    const reconciled = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: normalized.filter((l) => l.date === "2026-12-02"),
      weekPlanDocs: [
        {
          id: "eq-cancel-pe",
          childId: "c1",
          childName: "Oskar",
          weekKey: "denne_uge",
          isoWeek: "2026-W49",
          provider: "EasyIQ",
          plainText:
            "Mandag 30/11\nDansk i bogen.\nTirsdag 1/12\nMatematik med tabeller.",
          sections: [
            {
              heading: "Mandag 30/11",
              body: "Dansk i bogen hele formiddagen.",
            },
            {
              heading: "Tirsdag 1/12",
              body: "Matematik med tabeller og opgaver.",
            },
          ],
          contentHash: "h-cancel",
        },
      ],
      extractedActions: [],
      actionSourceMap: {},
      actionProducedBy: {},
    });
    expect(reconciled.silentPeAlerts).toHaveLength(0);
    expect(reconciled.actions.map((a) => a.title)).toEqual([
      "Husk biblioteksbøger (fra skema)",
    ]);
  });

  it("bumps Android versionCode to 52 while preserving 0.3.14-beta", () => {
    expect(APP_VERSION).toBe("0.3.14-beta");
    expect(APP_VERSION_CODE).toBe(52);
    if (existsSync(GRADLE_PATH)) {
      const gradle = readFileSync(GRADLE_PATH, "utf8");
      expect(gradle).toMatch(/versionCode = 52\b/);
      expect(gradle).toContain('versionName = "0.3.14-beta"');
    }
  });
});
