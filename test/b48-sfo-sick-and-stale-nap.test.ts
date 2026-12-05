import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import {
  fetchPresenceForChildrenWithStatus,
  resolvePresenceFallback,
} from "../src/aula/aula-api.ts";
import {
  formatSleepSummary,
  isAbsentPresenceStatus,
  normalizePresence,
  PRESENCE_LABELS,
  parsePresenceClock,
} from "../src/aula/aula-presence-bday-parser.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  filterActivePresencePills,
  formatPresencePillText,
} from "../src/aula/hero-card-helpers.ts";
import { fetchAndBackfillPresenceRegistrations } from "../src/aula/sfo-history-backfill.ts";
import {
  isSleepEntryConsistentWithDay,
  mergeSfoHistoryMaps,
  mergeSfoPresenceSnapshot,
} from "../src/aula/sfo-timeline.ts";
import { syncWidgetAndNotifications } from "../src/aula/sync-helpers.ts";
import { buildSkemaWeekView } from "../src/components/AulaScheduleSection.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type {
  AulaChild,
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
} from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-03";
const YDAY = "2026-12-02";
const DEMO = buildDemoState(TODAY);
const CHILD: AulaChild = {
  ...(DEMO.children[0] as AulaChild),
  id: "c-vilde",
  firstName: "Vilde",
  name: "Vilde Holm",
  institutionName: "Skovbunden Børnehus",
  className: "Egernstuen",
};
const BASE_PRES = normalizePresence(
  {
    status: 3,
    location: "Krybben",
    checkInTime: "08:00:00",
    entryTime: "08:00:00",
    exitTime: "15:30:00",
    exitWith: "Mor",
  },
  CHILD,
);
const mkPres = (over: Partial<ChildPresence> = {}): ChildPresence => ({
  ...BASE_PRES,
  ...over,
});
const NAP = [{ startTime: "12:15:00", endTime: "14:00:00" }];
const norm = (raw: Record<string, unknown>, nowTimeHHMM = "14:00") =>
  normalizePresence(raw, CHILD, { todayIso: TODAY, nowTimeHHMM });
const e = (
  time: string,
  kind: SfoTimelineEntry["kind"],
  label: string,
): SfoTimelineEntry => ({ time, kind, label });
const histOf = (...entries: SfoTimelineEntry[]): SfoHistoryMap => ({
  [CHILD.id]: { [TODAY]: entries },
});
const snapDay = (hist: SfoHistoryMap, pres: ChildPresence[], now = "14:30") =>
  mergeSfoPresenceSnapshot(hist, pres, TODAY, now)[CHILD.id]?.[TODAY];
const card = (p: ChildPresence) =>
  renderToString(
    h(SfoWeekCard, {
      todayIso: TODAY,
      childrenList: [CHILD],
      presence: [p],
      selectedChild: "ALL",
    }),
  );
const napAt = (intervals: unknown, nowTimeHHMM: string) =>
  formatSleepSummary(intervals, { todayIso: TODAY, nowTimeHHMM });
const httpBridge = (data: unknown[]) => {
  const { bridge } = createFakeAulaBridge();
  return {
    ...bridge,
    aulaHttpRequest: async () => ({
      status: 200,
      body: JSON.stringify({ data }),
    }),
  };
};
const reg = (
  date: string,
  status: number,
  checkInTime: string,
  checkOutTime?: string,
) => ({
  institutionProfileId: CHILD.id,
  date,
  status,
  checkInTime,
  ...(checkOutTime ? { checkOutTime } : {}),
});

describe("Build 48 SFO sick/absent clearing & stale nap rejection", () => {
  it("maps status 9, flags absent codes, and rejects sentinels/stale dates", () => {
    expect([
      PRESENCE_LABELS[9],
      PRESENCE_LABELS[6],
      PRESENCE_LABELS[7],
    ]).toEqual(["Ikke mødt", "Til undervisning", "I SFO"]);
    expect([0, 1, 2, 9].every(isAbsentPresenceStatus)).toBe(true);
    expect([3, 4, 5, 6, 7, 8].some(isAbsentPresenceStatus)).toBe(false);
    const bads = `|null|00:00|00:00:00|23:59|23:59:00|${YDAY}T08:05:00+01:00`;
    for (const raw of bads.split("|")) {
      expect(parsePresenceClock(raw, TODAY), raw).toBeNull();
    }
    expect(parsePresenceClock(`${TODAY}T08:05:00+01:00`, TODAY)).toBe("08:05");
    expect(parsePresenceClock("08:05:00", TODAY)).toBe("08:05");
  });

  it("clears active & planned fields for 1/2/0/9 and stale parent dates", () => {
    const base = {
      checkInTime: "00:00:00",
      checkOutTime: "15:10:00",
      location: { name: "Skovstuen" },
      sleepIntervals: [{ startTime: "12:15:00", endTime: "13:45:00" }],
      entryTime: "08:00:00",
      exitTime: "15:30:00",
      exitWith: "Far",
      selfDeciderStartTime: "14:45:00",
      selfDeciderEndTime: "15:15:00",
      spareTimeActivity: {
        startTime: "14:00:00",
        endTime: "15:00:00",
        name: "Leg",
      },
    };
    const clearedKeys =
      "checkInTime checkOutTime location sleepSummary entryTime exitTime exitWith selfDeciderStartTime selfDeciderEndTime spareTimeActivity".split(
        " ",
      ) as Array<keyof ChildPresence>;
    for (const raw of [
      { ...base, status: 1 },
      { ...base, status: 3, isSick: true },
      { ...base, status: "Sygemeldt" },
      { ...base, status: 2 },
      { ...base, status: 0, isOnVacation: true },
    ]) {
      const p = norm(raw);
      expect([1, 2]).toContain(p.statusCode);
      expect(clearedKeys.every((k) => p[k] === null)).toBe(true);
      expect(p.isPickedUp).toBe(false);
    }
    const activeKeys = clearedKeys.slice(0, 4);
    const p0 = norm({ ...base, status: 0 });
    expect([p0.statusLabel, p0.entryTime, p0.exitTime]).toEqual([
      "Ikke kommet",
      "08:00",
      "15:30",
    ]);
    expect(activeKeys.every((k) => p0[k] === null)).toBe(true);
    const p9 = norm({ ...base, status: 9 });
    expect(p9.statusLabel).toBe("Ikke mødt");
    expect(activeKeys.every((k) => p9[k] === null) && !p9.isPickedUp).toBe(
      true,
    );
    const stale = norm({
      ...base,
      status: 3,
      checkInTime: "07:55:00",
      date: YDAY,
    });
    expect(
      activeKeys.every((k) => stale[k] === null) && !stale.isPickedUp,
    ).toBe(true);
  });

  it("renders muted SfoWeekCard badges, clean pills, widget & non-out Skema", async () => {
    const sick = mkPres({
      statusCode: 1,
      statusLabel: "Syg",
      location: "Stue",
      sleepSummary: "12:15-13:45",
    });
    const notMet = mkPres({
      statusCode: 9,
      statusLabel: "Ikke mødt",
      location: "Stue",
      checkInTime: null,
      exitTime: null,
      exitWith: null,
      sleepSummary: null,
    });
    for (const [p, lbl] of [
      [sick, "Syg"],
      [notMet, "Ikke mødt"],
    ] as const) {
      const html = card(p);
      expect(html).toContain("bg-pine-ink/15 text-pine-ink");
      expect(html).toContain(`>${lbl}<`);
      expect(html).not.toContain(`${lbl} · Stue`);
    }
    expect(card(sick)).not.toContain("Planlagt ind");

    expect(filterActivePresencePills([sick, notMet], false)).toEqual([sick]);
    expect(filterActivePresencePills([notMet], true)).toEqual([]);
    expect(formatPresencePillText(sick)).toBe("Vilde: Syg");
    expect(
      formatPresencePillText({
        ...notMet,
        checkInTime: "08:00",
        sleepSummary: "12:15-13:45",
      }),
    ).toBe("Vilde: Ikke mødt");
    const p0 = mkPres({
      statusCode: 0,
      statusLabel: "Ikke kommet",
      location: "SFO",
      exitTime: "15:30",
      exitWith: "Far",
      sleepSummary: "12:15-13:45",
    });
    expect(formatPresencePillText(p0)).toBe(
      "Vilde: Ikke kommet · Hentes 15:30 (Far)",
    );

    const { bridge, widgetPayloads } = createFakeAulaBridge();
    const emil9 = mkPres({
      childId: "c2",
      childName: "Emil",
      statusCode: 9,
      statusLabel: "Ikke mødt",
    });
    await syncWidgetAndNotifications(
      { ...DEMO, presence: [sick, emil9] },
      bridge,
      TODAY,
      false,
    );
    expect(widgetPayloads[0]?.presenceLine).toBe("Vilde: Syg");

    const skema = buildSkemaWeekView(
      [
        { child: "Vilde", date: TODAY, subject: "Dansk", note: "08:15-09:45" },
        {
          child: "Vilde",
          date: "2026-12-04",
          subject: "Matematik",
          note: "08:15-09:45",
        },
      ],
      TODAY,
      "12:00",
      { presence: [{ ...notMet, isPickedUp: true, checkOutTime: "11:00" }] },
    );
    expect(skema.focusDateIso).toBe(TODAY);
  });

  it("keeps morning logs on mid-day 1/2/9, logs sick status, skips absent backfill", async () => {
    const sick = norm({ status: 1 });
    const prev = histOf(
      e("07:55", "checkin", "Tjekket ind"),
      e("09:10", "location", "Legeplads"),
      e("12:15", "sleep", "Lur 12:15-13:45"),
    );
    expect(
      snapDay(prev, [sick], "14:00")
        ?.map((x) => x.kind)
        .join(","),
    ).toBe("checkin,location,sleep,status");
    const withOut = histOf(
      e("07:55", "checkin", "Tjekket ind"),
      e("11:00", "checkout", "Hentet · Mor"),
    );
    expect(snapDay(withOut, [sick], "12:00")).toHaveLength(3);
    const bf = await fetchAndBackfillPresenceRegistrations({
      bridge: httpBridge([
        reg(TODAY, 1, "08:00:00"),
        reg(YDAY, 8, "00:00:00", "23:59:00"),
        reg("2026-12-01", 8, "07:55:00", "15:10:00"),
      ]),
      apiUrl: "https://www.aula.dk/api/v26",
      children: [CHILD],
      todayIso: TODAY,
      history: {},
    });
    const d1 = bf[CHILD.id];
    expect(d1?.[TODAY] ?? d1?.[YDAY]).toBeUndefined();
    expect(d1?.["2026-12-01"]?.map((x) => x.time)).toEqual(["07:55", "15:10"]);
  });

  it("drops stale/early-pickup/future naps, prunes history, and keeps valid nap", () => {
    const early = norm(
      {
        status: 8,
        checkInTime: "08:00:00",
        checkOutTime: "11:00:00",
        sleepIntervals: NAP,
      },
      "14:30",
    );
    expect(early.sleepSummary).toBeNull();
    const polluted = histOf(
      e("08:00", "checkin", "Tjekket ind"),
      e("12:15", "sleep", "Lur 12:15-14:00"),
    );
    expect(snapDay(polluted, [early], "14:30")?.map((x) => x.kind)).toEqual([
      "checkin",
      "checkout",
    ]);
    const backHist = histOf(
      e("08:00", "checkin", "Tjekket ind"),
      e("12:15", "sleep", "Lur 12:15-14:00"),
      e("11:00", "checkout", "Hentet"),
    );
    const sanitized = mergeSfoHistoryMaps(backHist, undefined, TODAY);
    expect(sanitized[CHILD.id]?.[TODAY]?.some((x) => x.kind === "sleep")).toBe(
      false,
    );

    const isoYday = [
      {
        startTime: `${YDAY}T12:15:00+01:00`,
        endTime: `${YDAY}T14:00:00+01:00`,
      },
    ];
    expect(napAt(isoYday, "15:00")).toBeNull();
    expect(napAt([{ date: YDAY, ...NAP[0] }], "15:00")).toBeNull();
    expect(napAt(NAP, "10:15")).toBeNull();
    const sleepE = e("12:15", "sleep", "Lur 12:15-14:00");
    expect(isSleepEntryConsistentWithDay(sleepE, "08:00", null, "10:15")).toBe(
      false,
    );
    const futurePres = mkPres({ statusCode: 3, sleepSummary: "12:15-14:00" });
    expect(
      snapDay(polluted, [futurePres], "10:15")?.some((x) => x.kind === "sleep"),
    ).toBe(false);

    const valid = norm(
      {
        status: 8,
        checkInTime: "08:00:00",
        checkOutTime: "15:10:00",
        sleepIntervals: [{ startTime: "12:15:00", endTime: "13:45:00" }],
      },
      "15:15",
    );
    expect(valid.sleepSummary).toBe("12:15-13:45 (1 t 30 min)");
  });

  it("blocks resolvePresenceFallback across midnight and forwards todayIso", async () => {
    const fb = (prevLastSyncAt: string) =>
      resolvePresenceFallback({
        canPreserveLive: true,
        children: [CHILD],
        presenceRes: {
          items: [],
          failedChildIds: [CHILD.id],
          degraded: true,
          warnings: ["503"],
        },
        prevPresence: [mkPres()],
        todayIso: TODAY,
        prevLastSyncAt,
      });
    expect(fb(`${YDAY}T15:30:00+01:00`)).toEqual({
      presence: [],
      preserved: false,
    });
    const sameDay = fb(`${TODAY}T09:30:00+01:00`);
    expect([sameDay.preserved, sameDay.presence.length]).toEqual([true, 1]);

    const fetched = await fetchPresenceForChildrenWithStatus(
      httpBridge([
        {
          status: 8,
          checkInTime: "08:00:00",
          checkOutTime: "11:00:00",
          sleepIntervals: NAP,
        },
      ]),
      "https://www.aula.dk/api/v26",
      [CHILD],
      TODAY,
      "11:10",
    );
    expect(fetched.items[0]?.sleepSummary).toBeNull();
  });
});
