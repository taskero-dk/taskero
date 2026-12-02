import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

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
});
