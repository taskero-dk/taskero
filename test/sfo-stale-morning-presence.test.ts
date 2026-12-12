import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import { syncAndBackfillSfoHistory } from "../src/aula/sfo-history-backfill.ts";
import { mergeSfoPresenceSnapshot } from "../src/aula/sfo-timeline.ts";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { AulaChild, ChildPresence, SfoHistoryMap } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-10";
const YDAY = "2026-12-09";
const MILLE: AulaChild = {
  id: "c-mille",
  userId: "u-mille",
  profileId: "p-mille",
  name: "Mille Eksempel",
  firstName: "Mille",
  institutionName: "Solstuen Børnehave",
  institutionCode: "SB01",
  className: "Blå stue",
  classGroupId: null,
};

describe("Stale morning rollover presence rejection and SFO self-heal", () => {
  it("rejects yesterday status 8 (08:30 / 15:52 + nap) carried over at 07:49", () => {
    const parsed = normalizePresence(
      {
        status: 8,
        checkInTime: "08:30:00",
        checkOutTime: "15:52:00",
        sleepIntervals: [{ startTime: "11:46:00", endTime: "13:25:00" }],
      },
      MILLE,
      { todayIso: TODAY, nowTimeHHMM: "07:49" },
    );

    expect(parsed.statusCode).toBe(0);
    expect(parsed.statusLabel).toBe("Ikke kommet");
    expect(parsed.checkInTime).toBeNull();
    expect(parsed.checkOutTime).toBeNull();
    expect(parsed.location).toBeNull();
    expect(parsed.sleepSummary).toBeNull();
    expect(parsed.isPickedUp).toBe(false);
  });

  it("rejects status 8 with an earlier check-in (06:43) when checkOutTime (15:52) is still in the future at 07:05", () => {
    const parsed = normalizePresence(
      {
        status: 8,
        checkInTime: "06:43:00",
        checkOutTime: "15:52:00",
      },
      MILLE,
      { todayIso: TODAY, nowTimeHHMM: "07:05" },
    );

    expect(parsed.statusCode).toBe(0);
    expect(parsed.checkInTime).toBeNull();
    expect(parsed.checkOutTime).toBeNull();
    expect(parsed.isPickedUp).toBe(false);
  });

  it("rejects ISO-dated yesterday check-in and check-out even when raw.date is omitted", () => {
    const parsed = normalizePresence(
      {
        status: 8,
        checkInTime: `${YDAY}T08:30:00+01:00`,
        checkOutTime: `${YDAY}T15:52:00+01:00`,
      },
      MILLE,
      { todayIso: TODAY, nowTimeHHMM: "17:00" },
    );

    expect(parsed.statusCode).toBe(0);
    expect(parsed.checkInTime).toBeNull();
    expect(parsed.checkOutTime).toBeNull();
    expect(parsed.isPickedUp).toBe(false);
  });

  it("keeps live 07:29 check-in while stripping stale bare checkOutTime (15:52) at 07:49", () => {
    const parsed = normalizePresence(
      {
        status: 3,
        checkInTime: "07:29:00",
        checkOutTime: "15:52:00",
      },
      MILLE,
      { todayIso: TODAY, nowTimeHHMM: "07:49" },
    );

    expect(parsed.statusCode).toBe(3);
    expect(parsed.statusLabel).toBe("Til stede");
    expect(parsed.checkInTime).toBe("07:29");
    expect(parsed.checkOutTime).toBeNull();
    expect(parsed.isPickedUp).toBe(false);
  });

  it("self-heals polluted today entries on live check-in and purges future entries on status 0", () => {
    const polluted: SfoHistoryMap = {
      [MILLE.id]: {
        [TODAY]: [
          { time: "08:30", kind: "checkin", label: "Tjekket ind" },
          { time: "15:52", kind: "checkout", label: "Hentet" },
        ],
      },
    };

    const liveCheckedIn = normalizePresence(
      { status: 3, checkInTime: "07:29:00" },
      MILLE,
      { todayIso: TODAY, nowTimeHHMM: "07:49" },
    );
    const healed = mergeSfoPresenceSnapshot(
      polluted,
      [liveCheckedIn],
      TODAY,
      "07:49",
    );
    expect(healed[MILLE.id]?.[TODAY]).toEqual([
      { time: "07:29", kind: "checkin", label: "Tjekket ind" },
    ]);

    const notArrived = normalizePresence({ status: 0 }, MILLE, {
      todayIso: TODAY,
      nowTimeHHMM: "07:05",
    });
    const purged = mergeSfoPresenceSnapshot(
      polluted,
      [notArrived],
      TODAY,
      "07:05",
    );
    expect(purged[MILLE.id]?.[TODAY]).toBeUndefined();
  });

  it("runs backfill before live snapshot, preserves yesterday, and rejects stale native sfo_log", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const nativePolluted: SfoHistoryMap = {
      [MILLE.id]: {
        [TODAY]: [
          { time: "08:30", kind: "checkin", label: "Tjekket ind" },
          { time: "15:52", kind: "checkout", label: "Hentet" },
        ],
      },
    };
    const bridge = {
      ...base,
      readNativeSfoLog: async () => JSON.stringify(nativePolluted),
      aulaHttpRequest: async (req: { url: string }) => {
        if (req.url.includes("method=presence.getPresenceRegistrations")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: [
                {
                  institutionProfileId: MILLE.id,
                  date: YDAY,
                  status: 8,
                  checkInTime: "08:30:00",
                  checkOutTime: "15:52:00",
                },
                {
                  institutionProfileId: MILLE.id,
                  date: TODAY,
                  status: 8,
                  checkInTime: "08:30:00",
                  checkOutTime: "15:52:00",
                },
              ],
            }),
          };
        }
        return { status: 200, body: "{}" };
      },
    };

    const liveCheckedIn = normalizePresence(
      { status: 3, checkInTime: "07:29:00" },
      MILLE,
      { todayIso: TODAY, nowTimeHHMM: "07:49" },
    );
    const out = await syncAndBackfillSfoHistory({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      children: [MILLE],
      presence: [liveCheckedIn],
      todayIso: TODAY,
      prevHistory: undefined,
      nowTimeHHMM: "07:49",
    });

    expect(out[MILLE.id]?.[YDAY]).toEqual([
      { time: "08:30", kind: "checkin", label: "Tjekket ind" },
      { time: "15:52", kind: "checkout", label: "Hentet" },
    ]);
    expect(out[MILLE.id]?.[TODAY]).toEqual([
      { time: "07:29", kind: "checkin", label: "Tjekket ind" },
    ]);
  });

  it("self-heals polluted future entries and contradictory checkout in SfoWeekCard", () => {
    const active: ChildPresence = {
      childId: MILLE.id,
      childName: MILLE.firstName,
      statusCode: 3,
      statusLabel: "Til stede",
      location: null,
      checkInTime: "07:29",
      checkOutTime: null,
      entryTime: null,
      exitTime: null,
      exitWith: null,
      selfDeciderStartTime: null,
      selfDeciderEndTime: null,
      spareTimeActivity: null,
      sleepSummary: null,
      activityType: null,
      comment: null,
      isPickedUp: false,
    };
    const pollutedHistory: SfoHistoryMap = {
      [MILLE.id]: {
        [TODAY]: [
          { time: "07:29", kind: "checkin", label: "Tjekket ind" },
          { time: "15:52", kind: "checkout", label: "Hentet" },
        ],
        [YDAY]: [
          { time: "08:30", kind: "checkin", label: "Tjekket ind" },
          { time: "15:52", kind: "checkout", label: "Hentet" },
        ],
      },
    };

    const html = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [MILLE],
        presence: [active],
        sfoHistory: pollutedHistory,
        selectedChild: "ALL",
        nowTimeHHMM: "07:49",
      }),
    );

    const todayBlock =
      html.split("Torsdag 10/12 · i dag")[1]?.split("Fredag 11/12")[0] ?? "";
    expect(todayBlock).toContain("07:29");
    expect(todayBlock).toContain("Tjekket ind");
    expect(todayBlock).not.toContain("15:52");
    expect(todayBlock).not.toContain(">Hentet<");

    const ydayBlock =
      html.split("Onsdag 9/12")[1]?.split("Torsdag 10/12")[0] ?? "";
    expect(ydayBlock).toContain("08:30");
    expect(ydayBlock).toContain("15:52");
  });
});
