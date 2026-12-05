import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { buildCalendarEventsFromState } from "../src/aula/sync-helpers.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readMobile(relPath: string): string {
  return readFileSync(join(MOBILE_ROOT, relPath), "utf8");
}

describe("iOS EventKit inclusive all-day endDate vs Android exclusive DTEND", () => {
  it("computes iOS all-day endDate at 23:59:59 on the same Copenhagen calendar day", () => {
    const swift = readMobile("ios/Taskero/Services/CalendarSyncBridge.swift");
    const fnStart = swift.indexOf("public static func computeDates");
    const fnEnd = swift.indexOf("public static func parseIsoDate");
    expect(fnStart).toBeGreaterThan(-1);
    expect(fnEnd).toBeGreaterThan(fnStart);
    const computeDates = swift.slice(fnStart, fnEnd);

    expect(computeDates).toContain("cphZone");
    expect(computeDates).toContain("hour: 0, minute: 0, second: 0");
    expect(computeDates).toContain("hour: 23, minute: 59, second: 59");
    expect(computeDates).not.toContain("byAdding: .day, value: 1");
    expect(swift).toContain('TimeZone(identifier: "Europe/Copenhagen")');

    const xctest = readMobile("ios/TaskeroTests/SfoAndCalendarTests.swift");
    expect(xctest).toContain("cphCal.isDate(start, inSameDayAs: end)");
    expect(xctest).toContain(
      "XCTAssertLessThan(end.timeIntervalSince(start), 86400)",
    );
    expect(xctest).not.toContain(
      "endDate.timeIntervalSince(mapped!.startDate), 86400",
    );
  });

  it("keeps Android CalendarContract exclusive plusDays(1) UTC midnight DTEND", () => {
    const kt = readMobile(
      "android/app/src/main/java/dk/taskero/app/CalendarSyncBridge.kt",
    );
    expect(kt).toContain(
      "d.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()",
    );
    expect(kt).toContain(
      "d.plusDays(1).atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()",
    );
    expect(kt).toContain('Triple(startMs, endMs, "UTC")');
  });

  it("uses 60-min alarms for timed events and builds Copenhagen ISO ranges when timePlace has clock range", () => {
    const kt = readMobile(
      "android/app/src/main/java/dk/taskero/app/CalendarSyncBridge.kt",
    );
    const swift = readMobile("ios/Taskero/Services/CalendarSyncBridge.swift");
    expect(kt).toContain("insertReminder(newEventId, leadDays, allDay)");
    expect(kt).toContain("val minutes = if (allDay)");
    expect(kt).toContain("60");
    expect(swift).toContain(": -3600)");

    const base = {
      child: "Freja",
      source: "photo" as const,
      deadline: null,
      type: "husk" as const,
      title: "Møde",
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      quote: "Tekst",
      prepLeadDays: 1,
      smsRsvpHref: null,
    };
    const demo = buildDemoState("2026-12-04");
    const items = buildCalendarEventsFromState({
      ...demo,
      children: demo.children.slice(0, 1),
      meetings: [],
      actions: [
        {
          ...base,
          id: "cet",
          date: "2026-12-09",
          timePlace: "17.15-19.00, Salen",
        },
        {
          ...base,
          id: "cest",
          date: "2026-06-15",
          timePlace: "kl. 14:00 - 17:00 · Skolen",
        },
        { ...base, id: "heldag", date: "2026-12-10", timePlace: "Heldags" },
        { ...base, id: "sent", date: "2026-12-11", timePlace: "kl. 01:00" },
      ],
    });
    const m = Object.fromEntries(items.map((x) => [x.externalId, x]));
    expect(m["taskero:cet"]).toMatchObject({
      allDay: false,
      startIso: "2026-12-09T17:15:00+01:00",
      endIso: "2026-12-09T19:00:00+01:00",
    });
    expect(m["taskero:cest"]).toMatchObject({
      allDay: false,
      startIso: "2026-06-15T14:00:00+02:00",
      endIso: "2026-06-15T17:00:00+02:00",
    });
    expect(m["taskero:heldag"]).toMatchObject({ allDay: true, endIso: null });
    expect(m["taskero:sent"]).toMatchObject({ allDay: true, endIso: null });
  });
});
