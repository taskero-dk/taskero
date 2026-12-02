import { describe, expect, it } from "vitest";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import {
  buildDemoSfoHistory,
  fetchAndBackfillPresenceRegistrations,
  getSfoWeekWindows,
  mergeSfoHistoryMaps,
  mergeSfoPresenceSnapshot,
} from "../src/aula/sfo-timeline.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const EMIL: AulaChild = {
  id: "101",
  userId: "u-emil",
  profileId: "p-emil",
  name: "Emil Test",
  firstName: "Emil",
  institutionName: "Nordskolen SFO",
  institutionCode: "NS01",
  className: "2A",
  classGroupId: "grp-2a",
};

const FREJA: AulaChild = {
  id: "102",
  userId: "u-freja",
  profileId: "p-freja",
  name: "Freja Test",
  firstName: "Freja",
  institutionName: "Børnehaven",
  institutionCode: "NS02",
  className: "Solstuen",
  classGroupId: null,
};

describe("SFO-ugen timeline & live presence object parsing", () => {
  it("parses live Aula location objects, spareTimeActivity objects, and integer activityType", () => {
    const parsed = normalizePresence(
      {
        status: 3,
        location: { id: 4, name: "Stor legeplads", description: "Ude" },
        checkInTime: "07:53:00",
        exitTime: "15:52:00",
        exitWith: "Mor",
        activityType: 1,
        selfDeciderStartTime: "14:45:00",
        spareTimeActivity: {
          startTime: "15:00:00",
          endTime: "16:00:00",
          comment: "Krea-værksted",
        },
        comment: "Husk regntøj",
      },
      EMIL,
    );

    expect(parsed.location).toBe("Stor legeplads");
    expect(parsed.checkInTime).toBe("07:53");
    expect(parsed.exitTime).toBe("15:52");
    expect(parsed.activityType).toBe("Gå-selv");
    expect(parsed.spareTimeActivity).toBe("15:00-16:00 Krea-værksted");
    expect(parsed.comment).toBe("Husk regntøj");
  });

  it("tracks multi-hop SFO location transitions, dedupes repeats, and records checkout with person", () => {
    let hist = mergeSfoPresenceSnapshot(
      {},
      [
        normalizePresence(
          {
            status: 3,
            checkInTime: "07:53:00",
            location: { name: "Indskolingsgang" },
          },
          EMIL,
        ),
      ],
      "2026-11-27",
      "12:28",
    );

    // Same location polled again later does not duplicate
    hist = mergeSfoPresenceSnapshot(
      hist,
      [
        normalizePresence(
          {
            status: 3,
            checkInTime: "07:53:00",
            location: { name: "Indskolingsgang" },
          },
          EMIL,
        ),
      ],
      "2026-11-27",
      "12:45",
    );

    // Move to playground, then back to hall, then picked up
    hist = mergeSfoPresenceSnapshot(
      hist,
      [
        normalizePresence(
          {
            status: 3,
            checkInTime: "07:53:00",
            location: { name: "Stor legeplads" },
          },
          EMIL,
        ),
      ],
      "2026-11-27",
      "14:15",
    );
    hist = mergeSfoPresenceSnapshot(
      hist,
      [
        normalizePresence(
          {
            status: 3,
            checkInTime: "07:53:00",
            location: { name: "Indskolingsgang" },
          },
          EMIL,
        ),
      ],
      "2026-11-27",
      "15:00",
    );
    hist = mergeSfoPresenceSnapshot(
      hist,
      [
        normalizePresence(
          {
            status: 8,
            checkInTime: "07:53:00",
            checkOutTime: "15:52:00",
            exitWith: "Mor",
            location: { name: "Indskolingsgang" },
          },
          EMIL,
        ),
      ],
      "2026-11-27",
      "15:55",
    );

    const day = hist["101"]?.["2026-11-27"] ?? [];
    expect(day.map((e) => `${e.time} ${e.kind} ${e.label}`)).toEqual([
      "07:53 checkin Tjekket ind",
      "12:28 location Indskolingsgang",
      "14:15 location Stor legeplads",
      "15:00 location Indskolingsgang",
      "15:52 checkout Hentet · Mor",
    ]);
  });

  it("merges native Kotlin SFO log maps and prunes entries older than 16 days", () => {
    const merged = mergeSfoHistoryMaps(
      {
        "101": {
          "2026-11-01": [
            { time: "08:00", kind: "checkin", label: "Tjekket ind" },
          ],
          "2026-11-26": [
            { time: "08:00", kind: "checkin", label: "Tjekket ind" },
          ],
        },
      },
      {
        "101": {
          "2026-11-26": [
            { time: "13:10", kind: "location", label: "Shelter" },
            { time: "15:10", kind: "checkout", label: "Hentet · Far" },
          ],
        },
      },
      "2026-11-27",
    );

    expect(merged["101"]?.["2026-11-01"]).toBeUndefined();
    expect(merged["101"]?.["2026-11-26"]?.map((e) => e.label)).toEqual([
      "Tjekket ind",
      "Shelter",
      "Hentet · Far",
    ]);
  });

  it("backfills 14 days of presence registrations with HTTP 400 per-child fallback and computes week windows", async () => {
    const windows = getSfoWeekWindows("2026-11-27");
    expect(windows.thisWeek.weekNumber).toBe(48);
    expect(windows.prevWeek.weekNumber).toBe(47);
    expect(windows.thisWeek.days[0]?.iso).toBe("2026-11-23");
    expect(windows.prevWeek.days[0]?.iso).toBe("2026-11-16");

    const { bridge: base } = createFakeAulaBridge();
    const backBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=presence.getPresenceRegistrations")) {
          if (req.url.includes("101") && req.url.includes("102")) {
            return { status: 400, body: "Mixed school/daycare batch rejected" };
          }
          if (req.url.includes("101")) {
            return {
              status: 200,
              body: JSON.stringify({
                data: [
                  {
                    institutionProfileId: 101,
                    date: "2026-11-24",
                    checkInTime: "07:50:00",
                    checkOutTime: "15:40:00",
                    exitWith: "Mor",
                  },
                ],
              }),
            };
          }
          return { status: 200, body: JSON.stringify({ data: [] }) };
        }
        return { status: 200, body: "{}" };
      },
    };

    const existing = mergeSfoHistoryMaps(
      {},
      {
        "101": {
          "2026-11-24": [
            { time: "14:15", kind: "location", label: "Stor legeplads" },
          ],
        },
      },
      "2026-11-27",
    );

    const out = await fetchAndBackfillPresenceRegistrations({
      bridge: backBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      children: [EMIL, FREJA],
      todayIso: "2026-11-27",
      history: existing,
    });

    expect(
      out["101"]?.["2026-11-24"]?.map((e) => `${e.time} ${e.label}`),
    ).toEqual([
      "07:50 Tjekket ind",
      "14:15 Stor legeplads",
      "15:40 Hentet · Mor",
    ]);
    expect(Object.keys(buildDemoSfoHistory("2026-11-27"))).toContain("c-emil");
  });
});
