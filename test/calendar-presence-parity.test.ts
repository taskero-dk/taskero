import { deriveTimetableGearFallbacks } from "skole-parser";
import { describe, expect, it } from "vitest";
import { fetchBirthdaysForChildren } from "../src/aula/aula-calendar-api.ts";
import { parseCalendarEventsAndMeetings } from "../src/aula/aula-calendar-parser.ts";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const EMIL: AulaChild = {
  id: "101",
  userId: "u-emil",
  profileId: "p-emil",
  name: "Emil Test",
  firstName: "Emil",
  institutionName: "Nordskolen",
  institutionCode: "NS01",
  className: "2A",
  classGroupId: "grp-2a",
};

describe("Calendar, daycare presence & birthday pagination parity", () => {
  it("converts cancelled gear lessons into aendring and suppresses gear fallback", () => {
    const parsed = parseCalendarEventsAndMeetings({
      todayIso: "2026-11-27",
      children: [EMIL],
      events: [
        {
          id: "l-1",
          type: "lesson",
          title: "Idræt",
          startDateTime: "2026-11-30T08:00:00+01:00",
          endDateTime: "2026-11-30T09:30:00+01:00",
          belongsToProfiles: ["101"],
          lesson: { lessonStatus: "cancelled", participants: [] },
        },
      ],
    });
    expect(parsed.lessons).toHaveLength(0);
    expect(parsed.calendarActions).toHaveLength(1);
    expect(parsed.calendarActions[0]?.type).toBe("aendring");
    expect(
      deriveTimetableGearFallbacks(parsed.lessons, parsed.calendarActions),
    ).toHaveLength(0);
  });

  it("parses daycare sleepIntervals & entryTime and paginates birthdays past page 1", async () => {
    const presence = normalizePresence(
      {
        status: 5,
        entryTime: "08:05:00",
        sleepIntervals: [{ startTime: "12:15:00", endTime: "14:00:00" }],
      },
      EMIL,
    );
    expect(presence.entryTime).toBe("08:05");
    expect(presence.sleepSummary).toBe("12:15-14:00 (1 t 45 min)");

    const { bridge: base } = createFakeAulaBridge();
    const bdayBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("page=1")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: [
                {
                  role: "child",
                  profileId: "c1",
                  fullName: "Freja Jensen",
                  birthday: "2018-12-05",
                },
              ],
            }),
          };
        }
        if (req.url.includes("page=2")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: [
                {
                  role: "child",
                  profileId: "c2",
                  fullName: "Noah Nielsen",
                  birthday: "2018-12-08",
                },
              ],
            }),
          };
        }
        return { status: 200, body: JSON.stringify({ data: [] }) };
      },
    };
    const bdays = await fetchBirthdaysForChildren({
      bridge: bdayBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      children: [EMIL],
      todayIso: "2026-11-27",
      cache: {},
    });
    expect(bdays.birthdays.map((b) => b.name)).toEqual([
      "Freja Jensen",
      "Noah Nielsen",
    ]);
  });
});
