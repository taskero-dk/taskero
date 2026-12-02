import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { computeUpcomingBirthdays } from "../src/aula/aula-presence-bday-parser.ts";
import {
  buildCalendarSlimEvents,
  isDuplicateCalendarBirthday,
} from "../src/aula/calendar-events-model.ts";
import type { ClassmateBirthday } from "../src/types.ts";

const TODAY = "2026-11-30";
const BASE = JSON.parse(
  '{"source":"prose","deadline":null,"type":"foedselsdag","timePlace":null,"rsvpPhone":null,"mobilePayBox":null,"amountDkk":null,"url":null,"prepLeadDays":1,"smsRsvpHref":null,"child":"Emil"}',
);
const act = (id: string, title: string, date: string): ExtractedAction => ({
  ...BASE,
  id,
  title,
  date,
  quote: title,
});
const bday = (
  profileId: string,
  name: string,
  nextDateIso: string,
  childName = "Emil",
  turningAge: number | null = 7,
): ClassmateBirthday => ({
  profileId,
  name,
  childName,
  nextDateIso,
  daysUntil: 10,
  turningAge,
});
const comp = (pairs: Array<[string, string, string]>) =>
  computeUpcomingBirthdays({
    contacts: pairs.map(([profileId, name, birthday]) => ({
      profileId,
      name,
      birthday,
    })),
    childName: "Emil",
    todayIso: TODAY,
  });

describe("Build 43 calendar birthday deduplication", () => {
  it("deduplicates 4-word classmate names from computeUpcomingBirthdays into 1 event", () => {
    const res = comp([
      ["syn-lukas", "Lukas Emil Holm Christiansen", "2019-12-10"],
    ]);
    const events = buildCalendarSlimEvents(res);
    expect([res.actions.length, res.birthdays.length, events.length]).toEqual([
      1, 1, 1,
    ]);
    expect(events[0]?.id).toMatch(/^act:/);
  });

  it("handles æ/ø/å names cleanly and avoids Bo/Bodil false positives", () => {
    const res = comp([
      ["syn-aase", "Åse Lindholm", "2019-12-08"],
      ["syn-laerke", "Lærke Østergaard", "2019-12-09"],
      ["syn-bo", "Bo Lind", "2019-12-11"],
    ]);
    const events = buildCalendarSlimEvents({
      actions: [
        ...res.actions,
        act("man-aase", "Fødselsdag hos Åse", "2026-12-14"),
      ],
      birthdays: [
        ...res.birthdays,
        bday("syn-aase-2", "Åse Lindholm", "2026-12-14"),
        bday("syn-bodil", "Bodil Madsen", "2026-12-11"),
      ],
    });
    const byDate = (d: string) => events.filter((e) => e.dateIso === d);
    expect([
      byDate("2026-12-08").length,
      byDate("2026-12-09").length,
      byDate("2026-12-14").length,
    ]).toEqual([1, 1, 1]);
    expect(byDate("2026-12-11").map((e) => e.id)).toEqual([
      "bday:Emil:syn-bodil:2026-12-11",
      `act:${res.actions[2]?.id}`,
    ]);
    const boVsBodil = buildCalendarSlimEvents({
      actions: [act("man-bodil", "Fødselsdag hos Bodil Madsen", "2026-12-18")],
      birthdays: [bday("syn-bo-only", "Bo", "2026-12-18")],
    });
    expect(boVsBodil).toHaveLength(2);
  });

  it("keeps different classmates and same-first-name classmates on the same date", () => {
    const pairEv = buildCalendarSlimEvents(
      comp([
        ["syn-ella", "Ella Hansen", "2019-12-12"],
        ["syn-noah", "Noah Holm", "2019-12-12"],
      ]),
    );
    expect(pairEv).toHaveLength(2);
    expect(pairEv.every((e) => e.id.startsWith("act:"))).toBe(true);

    const sameEv = buildCalendarSlimEvents(
      comp([
        ["syn-sofie-1", "Sofie Hansen", "2019-12-15"],
        ["syn-sofie-2", "Sofie Holm", "2019-12-15"],
      ]),
    );
    expect(sameEv).toHaveLength(2);
    expect(sameEv.some((e) => e.id.startsWith("bday:"))).toBe(false);

    const slipEv = buildCalendarSlimEvents({
      actions: [act("slip-sofie", "Fødselsdag hos Sofie Hansen", "2026-12-16")],
      birthdays: [bday("stand-sofie", "Sofie Holm", "2026-12-16")],
    });
    expect(slipEv.map((e) => e.id)).toEqual([
      "act:slip-sofie",
      "bday:Emil:stand-sofie:2026-12-16",
    ]);
  });

  it("renders standalone birthdays cleanly and enforces surname/child boundaries", () => {
    const solo = buildCalendarSlimEvents({
      actions: [],
      birthdays: [bday("only-noah", "Noah Holm", "2026-12-20", "Freja", 9)],
    });
    expect(solo.map((e) => [e.id, e.title, e.subtitle])).toEqual([
      [
        "bday:Freja:only-noah:2026-12-20",
        "Noah Holm · fødselsdag (9 år)",
        "Fylder 9 år",
      ],
    ]);

    const key = {
      id: "m1",
      dateIso: "2026-12-16",
      childLow: "emil",
      titleLow: "klassekammerat sofie har fødselsdag",
      quoteLow: "sofie hansen har fødselsdag",
    };
    const sofie = bday("x1", "Sofie Holm", "2026-12-16");
    expect([
      isDuplicateCalendarBirthday(sofie, [key]),
      isDuplicateCalendarBirthday(
        bday("x2", "Sofie Holm", "2026-12-16", "Freja"),
        [{ ...key, quoteLow: "sofie holm. vi mødes" }],
      ),
      isDuplicateCalendarBirthday(sofie, [
        { ...key, quoteLow: "sofie i 0.a har fødselsdag" },
      ]),
      isDuplicateCalendarBirthday(sofie, [
        { ...key, quoteLow: "sofie holm. vi mødes i 0.a" },
      ]),
    ]).toEqual([false, false, true, true]);
  });
});
