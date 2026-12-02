import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import {
  fetchBirthdaysForChildren,
  fetchCalendarData,
  resolveCalendarAndBirthdayFallback,
} from "../src/aula/aula-calendar-api.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { formatBirthdayDateBadge } from "../src/components/AulaInboxAndSchedule.tsx";
import { ScheduleMeetingsSection } from "../src/components/AulaScheduleSection.tsx";
import type { ClassmateBirthday } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const API = "https://www.aula.dk/api/v26";
const DEMO = buildDemoState(TODAY);
const { bridge: BASE } = createFakeAulaBridge();
const toB = (
  rows: Array<[string, string, string, string, number, number?]>,
): ClassmateBirthday[] =>
  rows.map(([profileId, name, childName, nextDateIso, daysUntil, age]) => ({
    profileId,
    name,
    childName,
    nextDateIso,
    daysUntil,
    turningAge: age ?? 7,
  }));
const UNSORTED = toB([
  ["b16", "Sofie M", "Emil", "2026-12-16", 16],
  ["b1", "Alma N", "Freja", "2026-12-01", 1, 9],
  ["b9", "Noah K", "Freja", "2026-12-09", 9, 9],
  ["b19", "Lucas B", "Emil", "2026-12-19", 19],
]);

describe("Build 42 classmate birthday chronological sort & Danish badge", () => {
  let failCalls = 0;
  const failBridge = {
    ...BASE,
    aulaHttpRequest: async () => {
      failCalls += 1;
      return { status: 503, body: "" };
    },
  };
  const fetchB = (
    bridge: typeof BASE,
    cache: Parameters<typeof fetchBirthdaysForChildren>[0]["cache"] = {},
    children = DEMO.children,
  ) =>
    fetchBirthdaysForChildren({
      bridge,
      apiUrl: API,
      children,
      todayIso: TODAY,
      cache,
    });

  it("sorts multi-child birthdays chronologically (16d, 1d, 9d, 19d -> 1d, 9d, 16d, 19d) and fallback", async () => {
    const byGrp: Record<string, string> = {
      "demo-g1": "Emil",
      "demo-g2": "Freja",
    };
    const res = await fetchB({
      ...BASE,
      aulaHttpRequest: async (req) => {
        const child = byGrp[/groupId=([^&]+)/.exec(req.url)?.[1] ?? ""];
        const data = req.url.includes("page=1")
          ? UNSORTED.filter((b) => b.childName === child).map((b) => ({
              role: "child",
              profileId: b.profileId,
              fullName: b.name,
              birthday: `${2026 - (b.turningAge ?? 7)}${b.nextDateIso.slice(4)}`,
            }))
          : [];
        return {
          status: 200,
          body: JSON.stringify({ status: { code: 0 }, data }),
        };
      },
    });
    expect(res.birthdays.map((b) => `${b.daysUntil}:${b.name}`).join(",")).toBe(
      "1:Alma N,9:Noah K,16:Sofie M,19:Lucas B",
    );

    const fb = resolveCalendarAndBirthdayFallback({
      canPreserveLive: true,
      todayIso: TODAY,
      prevState: { ...DEMO, mode: "live", birthdays: UNSORTED },
      calData: await fetchCalendarData({
        bridge: BASE,
        apiUrl: API,
        children: [],
        todayIso: TODAY,
      }),
      bdayData: await fetchB(failBridge),
    });
    expect(fb.birthdays.map((b) => b.daysUntil)).toEqual([1, 9, 16, 19]);
  });

  it("refreshes daysUntil against todayIso on 24h birthday cache hits", async () => {
    const before = failCalls;
    const items = toB([
      ["p0", "Ida P", "Emil", "2026-11-29", 1, 7],
      ["p9", "Noah K", "Emil", "2026-12-09", 11, 8],
      ["p1", "Alma N", "Emil", "2026-12-01", 3, 7],
    ]);
    const res = await fetchB(
      failBridge,
      { "demo-g1": { fetchedAt: Date.now() - 2 * 3600_000, items } },
      DEMO.children.slice(0, 1),
    );
    expect(failCalls - before).toBe(0);
    expect(
      res.birthdays.map((b) => `${b.profileId}:${b.daysUntil}:${b.turningAge}`),
    ).toEqual(["p1:1:7", "p9:9:8"]);
  });

  it("formats Danish weekday + relative badges with zero raw YYYY-MM-DD in AulaScheduleSection HTML", () => {
    const cases: Array<[string, number, string]> = [
      ["2026-11-30", 0, "Man 30/11 · i dag"],
      ["2026-12-01", 1, "Tir 1/12 · i morgen"],
      ["2026-12-09", 9, "Ons 9/12 · om 9 d."],
      ["2026-12-16", 16, "Ons 16/12 · om 16 d."],
      ["2026-12-19", 19, "Lør 19/12 · om 19 d."],
      ["ugyldig", 4, "ugyldig · om 4 d."],
    ];
    for (const [iso, d, out] of cases)
      expect(formatBirthdayDateBadge(iso, d)).toBe(out);
    const html = renderToString(
      h(ScheduleMeetingsSection, {
        lessons: [],
        meetings: [],
        birthdays: UNSORTED,
        matchesChild: () => true,
        todayIso: TODAY,
        nowTime: "12:00",
      }),
    );
    expect(html).not.toMatch(/\b\d{4}-\d{2}-\d{2}\b/);
    expect(html).toMatch(
      /Tir 1\/12 · i morgen.*Ons 9\/12 · om 9 d\..*Ons 16\/12 · om 16 d\..*Lør 19\/12 · om 19 d\./s,
    );
  });
});
