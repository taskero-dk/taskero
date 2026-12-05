import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type {
  ExtractedAction,
  TimetableLesson,
} from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  isChildCheckedOut,
  resolveCircadianPhase,
  resolveFocusDayIso,
} from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  formatMicroChipLabel,
  OverblikCircadianHeader,
} from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { ChildPresence } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const THU = "2026-11-26";
const FRI = "2026-11-27";
const MON = "2026-11-30";
const ids = (list: ExtractedAction[]) => list.map((a) => a.id);

const mkAction = (
  id: string,
  title: string,
  date: string | null = THU,
  type: ExtractedAction["type"] = "husk",
  extra: Partial<ExtractedAction> = {},
): ExtractedAction => ({
  id,
  title,
  date,
  type,
  child: "Emil",
  source: "prose",
  deadline: null,
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: title,
  prepLeadDays: 1,
  smsRsvpHref: null,
  ...extra,
});

const kid = (
  childName: string,
  statusLabel: string,
  statusCode = 3,
  isPickedUp = false,
  extra: Partial<ChildPresence> = {},
): ChildPresence => ({
  childId: childName.toLowerCase(),
  childName,
  statusCode,
  statusLabel,
  location: "Skole",
  checkInTime: null,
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
  isPickedUp,
  ...extra,
});
const basePresence = kid("Emil", "Til stede");

describe("Circadian Overblik 4-phase resolver & overnight immunity", () => {
  const bagToday = mkAction("today-bag", "Husk idrætstøj (fra skema)", THU);
  const actions: ExtractedAction[] = [
    bagToday,
    mkAction("today-change", "Mødetid flyttet til kl. 09:00", THU, "aendring"),
    mkAction("today-pay", "Betal klassekasse", THU, "betaling", {
      deadline: FRI,
      mobilePayBox: "1234AB",
      amountDkk: 200,
    }),
    mkAction("fri-bag", "Husk badetøj og håndklæde (fra skema)", FRI),
    mkAction("fri-tur", "Skovtur med madpakke", FRI, "tur"),
    mkAction("mon-bag", "Husk biblioteksbøger (fra skema)", MON),
  ];
  const lessons: TimetableLesson[] = [
    { child: "Emil", date: THU, subject: "Matematik", note: "08:15-09:45" },
    { child: "Freja", date: FRI, subject: "Svømning", note: "10:00-11:30" },
  ];
  const run = (
    now: string,
    presence: ChildPresence[] = [basePresence],
    doneIds: string[] = [],
  ) => resolveCircadianPhase({ now, presence, lessons, actions, doneIds });

  it("resolves morning_rush (05:30-08:30 Mon-Fri), hides parent tasks, and includes arrival + Gå-selv", () => {
    const res = run("2026-11-26T07:15:00+01:00", [
      kid("Emil", "Ikke kommet", 0, false, { selfDeciderStartTime: "14:45" }),
    ]);
    expect(res.phase).toBe("morning_rush");
    expect(res.label).toBe("Sidste tjek inden afgang");
    expect(ids(res.activePending)).toEqual(["today-change", "today-bag"]);
    expect(ids(res.hiddenParentTasks)).toEqual(["today-pay"]);
    expect(res.arrivalSummaries[0]?.summary).toContain("Møder 08:15");
    expect(res.arrivalSummaries[0]?.summary).toContain("Gå-selv 14:45");
  });

  it("stays in daytime_admin (08:30-18:15) until ALL children are hentet/gået", () => {
    const emilOut = kid("Emil", "Hentet / Gået", 8, true);
    const daytime = run("2026-11-26T14:00:00+01:00", [
      emilOut,
      kid("Freja", "Til stede", 3, false),
    ]);
    expect(daytime.phase).toBe("daytime_admin");
    expect(daytime.label).toBe("Forældreopgaver i dagtimerne");
    expect(daytime.allChildrenCheckedOut).toBe(false);
    expect(ids(daytime.activePending)).toEqual(["today-change", "today-pay"]);

    const earlyPrep = run("2026-11-26T15:45:00+01:00", [
      emilOut,
      kid("Freja", "Gået selv", 8, true),
    ]);
    expect(earlyPrep.phase).toBe("evening_prep");
    expect(earlyPrep.allChildrenCheckedOut).toBe(true);
    expect(earlyPrep.label).toBe("Pak til i morgen");
    expect(earlyPrep.focusIso).toBe(FRI);
    expect(ids(earlyPrep.activePending)).toEqual([
      "fri-tur",
      "fri-bag",
      "today-pay",
    ]);
  });

  it("shifts evening_prep to Mandag / næste skoledag on Friday evening and weekends", () => {
    const eve = run("2026-11-26T18:15:00+01:00");
    expect(eve.phase).toBe("evening_prep");
    expect(eve.label).toBe("Pak til i morgen");
    expect(eve.focusIso).toBe(FRI);

    for (const ts of [
      "2026-11-27T18:30:00+01:00",
      "2026-11-28T11:00:00+01:00",
      "2026-11-29T16:00:00+01:00",
    ]) {
      const res = run(ts);
      expect(res.phase).toBe("evening_prep");
      expect(res.label).toBe("Mandag / næste skoledag");
      expect(res.focusIso).toBe(MON);
      expect(ids(res.activePending)).toContain("mon-bag");
    }
  });

  it("resolves Kl. 21:00 Nattero (21:00-05:29) missing vs all-clear and Copenhagen CEST DST", () => {
    const missing = run("2026-11-26T21:00:00+01:00");
    expect(missing.phase).toBe("night_calm");
    expect(missing.label).toBe("Nattero · 2 i tasken · 1 opgave");
    expect(ids(missing.dueParentTasks)).toEqual(["today-pay"]);
    expect(ids(missing.hiddenParentTasks)).toEqual([]);

    const payStillPending = run(
      "2026-11-26T22:15:00+01:00",
      [basePresence],
      ["fri-bag", "fri-tur"],
    );
    expect(payStillPending.phase).toBe("night_calm");
    expect(payStillPending.label).toBe(
      "Nattero · 1 betaling / svarfrist mangler",
    );

    const clear = run(
      "2026-11-26T22:15:00+01:00",
      [basePresence],
      ["fri-bag", "fri-tur", "today-pay"],
    );
    expect(clear.phase).toBe("night_calm");
    expect(clear.label).toBe("Nattero · Alt er klaret til i morgen");
    expect(ids(clear.activeDoneActions)).toEqual([
      "today-pay",
      "fri-bag",
      "fri-tur",
    ]);

    const summer = resolveCircadianPhase({
      now: "2026-06-15T19:00:00Z",
      actions: [],
    });
    expect(summer.copenhagenTime).toBe("21:00");
    expect(summer.phase).toBe("night_calm");
  });

  it("ignores ~04:00 overnight reset states (unknown, unavailable, Ikke kommet, Ferie/Fri)", () => {
    const resets = ["unknown", "unavailable", "Ikke kommet", "Ferie/Fri"];
    for (const lbl of resets)
      expect(isChildCheckedOut(kid("Emil", lbl, 0, true))).toBe(false);
    const preDawn = run("2026-11-26T04:00:00+01:00", [
      kid("Emil", "unknown", 0, true),
    ]);
    expect(preDawn.phase).toBe("night_calm");
    expect(preDawn.allChildrenCheckedOut).toBe(false);
    const morning = run(
      "2026-11-26T06:45:00+01:00",
      resets.map((lbl, i) => kid(`Barn${i}`, lbl, 0, true)),
    );
    expect(morning.allChildrenCheckedOut).toBe(false);
    expect(morning.phase).toBe("morning_rush");
  });

  it("formats micro-chip helper, renders button-free Ugens radar with checked items, and unifies OverblikTab", () => {
    expect(formatMicroChipLabel(bagToday).chipText).toBe("🎒 Idrætstøj ✓");
    const onToggleChecked = vi.fn();
    const circadian = run(
      "2026-11-26T07:15:00+01:00",
      [kid("Emil", "Ikke kommet", 0, false, { selfDeciderStartTime: "14:45" })],
      ["today-bag"],
    );

    const radarProps = {
      circadian,
      selectedChild: "ALL",
      upcomingWeekActions: actions,
      checkedIds: ["today-bag", "fri-tur"],
    };
    const headerCollapsed = renderToString(
      h(OverblikCircadianHeader, radarProps),
    );
    expect(headerCollapsed).toContain("Ugens radar");
    expect(headerCollapsed).toContain('aria-expanded="false"');

    const headerHtml = renderToString(
      h(OverblikCircadianHeader, { ...radarProps, defaultOpen: true }),
    );
    for (const s of 'Ugens radar|Fre 27/11|Skovtur med madpakke|aria-label="Klaret"|text-ink-muted|+2 pakke-punkter senere på ugen'.split(
      "|",
    ))
      expect(headerHtml).toContain(s);
    expect(headerHtml.match(/<button\b/g) ?? []).toHaveLength(1);
    expect(headerHtml).not.toMatch(
      /Vis alle|Hele overblikket|Ingen ture eller frister resten af ugen/,
    );

    expect(
      renderToString(
        h(OverblikCircadianHeader, { circadian, upcomingWeekActions: [] }),
      ),
    ).toBe("");

    const baseProps = {
      todayIso: THU,
      now: "2026-11-26T21:30:00+01:00",
      actions,
      checkedIds: ["fri-bag", "fri-tur"],
      presence: [basePresence],
      lunchMenus: [],
      selectedChild: "ALL",
      showTomorrow: true,
      copiedBox: null,
      onToggleChecked,
      onCopyMobilePay: vi.fn(),
      onOpenUrl: vi.fn(),
      onOpenIntake: vi.fn(),
    };
    const pendingPayHtml = renderToString(h(OverblikTab, baseProps));
    for (const s of "Nattero · 1 betaling / svarfrist mangler|1 betaling til i morgen|Betal klassekasse|Husk biblioteksbøger|Alle (2)".split(
      "|",
    ))
      expect(pendingPayHtml).toContain(s);
    expect(pendingPayHtml).not.toMatch(
      /Vis alle|Hele overblikket|Alt er parat til i morgen 🎉/,
    );

    const monTrip = mkAction("mon-tur", "Julemarked på skolen", MON, "tur");
    const calmIds = ["fri-bag", "fri-tur", "today-pay", "mon-tur"];
    const calmWithPackHtml = renderToString(
      h(OverblikTab, {
        ...baseProps,
        actions: [...actions, monTrip],
        checkedIds: calmIds,
      }),
    );
    for (const s of "Nattero · Alt er klaret til i morgen|Ugens radar|1 på vej · +1 pak".split(
      "|",
    ))
      expect(calmWithPackHtml).toContain(s);
    expect(calmWithPackHtml.split("</section>")[0]).not.toContain(
      "Julemarked på skolen",
    );
    expect(calmWithPackHtml).not.toMatch(
      /Ingen ture eller frister resten af ugen|Vis alle/,
    );
    const openCalmRadar = renderToString(
      h(OverblikCircadianHeader, {
        circadian: run("2026-11-26T21:30:00+01:00", [basePresence], calmIds),
        upcomingWeekActions: [...actions, monTrip],
        checkedIds: calmIds,
        defaultOpen: true,
      }),
    );
    for (const s of 'Man 30/11|Julemarked på skolen|aria-label="Klaret"|+1 pakke-punkter senere på ugen'.split(
      "|",
    ))
      expect(openCalmRadar).toContain(s);

    const allDoneHtml = renderToString(
      h(OverblikTab, {
        ...baseProps,
        actions: [...actions, monTrip],
        checkedIds: [...actions.map((a) => a.id), "mon-tur"],
      }),
    );
    expect(allDoneHtml).toContain("Alt er parat til i morgen — godnat 🎉");
    expect(allDoneHtml).toContain("Ugens radar");
    expect(allDoneHtml).toContain("1 punkt");
    expect(allDoneHtml).not.toContain("pakke-punkter senere på ugen");
  });

  it("resolves focus day consistently across Friday->Monday, weekend, eveningWindowEnabled, and overrides", () => {
    const [SAT, SUN] = ["2026-11-28", "2026-11-29"];
    for (const [iso, hr, opts, exp] of [
      [THU, 10, undefined, THU],
      [THU, 20, undefined, FRI],
      [THU, 20, { eveningWindowEnabled: false }, THU],
      [
        THU,
        20,
        { eveningWindowEnabled: false, showTomorrowOverride: true },
        FRI,
      ],
      [THU, 10, { showTomorrowOverride: true }, FRI],
      [THU, 20, { showTomorrowOverride: false }, THU],
      [FRI, 14, undefined, FRI],
      [FRI, 16, undefined, MON],
      [FRI, 20, undefined, MON],
      [SAT, 11, undefined, MON],
      [SUN, 20, undefined, MON],
      [SUN, 20, { eveningWindowEnabled: false }, SUN],
    ] as const) {
      expect(resolveFocusDayIso(iso, hr, opts)).toBe(exp);
    }
  });
});

describe("Hard 100% Read-Only Aula contract", () => {
  it("contains ZERO Aula write or mark-read RPCs across apps/taskero-mobile/src/aula/**", async () => {
    const aulaDir = resolve(import.meta.dirname, "../src/aula");
    const files = readdirSync(aulaDir, { recursive: true })
      .map(String)
      .filter((f) => /\.(?:ts|tsx)$/.test(f))
      .map((f) => join(aulaDir, f));
    expect(files.length).toBeGreaterThan(10);
    const forbiddenRpcRe =
      /\b(?:messaging\.(?:mark\w*|send\w*|create\w*|reply\w*|delete\w*|update\w*)|threads\.mark\w*|posts\.(?:create\w*|update\w*|delete\w*|comment\w*|like\w*|reply\w*)|calendar\.(?:create\w*|update\w*|delete\w*|book\w*|rsvp\w*)|presence\.(?:update\w*|create\w*|set\w*|register\w*|delete\w*)|profiles\.(?:update\w*|set\w*|delete\w*))\b/i;

    for (const file of files) {
      const src = readFileSync(file, "utf8");
      expect(src, `Forbidden RPC in ${file}`).not.toMatch(forbiddenRpcRe);
      expect(src, `Forbidden HTTP write in ${file}`).not.toMatch(
        /\bmethod\s*:\s*["'](?:PUT|PATCH|DELETE)["']/i,
      );
      for (const m of src.matchAll(
        /\bmethod=([a-zA-Z0-9_]+\.[a-zA-Z0-9_]+)/g,
      )) {
        const rpc = m[1] ?? "";
        expect(rpc.split(".")[1] ?? "", `Non-read RPC ${rpc}`).toMatch(
          /^(?:get|list|fetch|read|search)/i,
        );
      }
    }

    const { bridge, requests } = createFakeAulaBridge();
    await syncLiveAula(buildDemoState(THU), bridge, THU);
    const aulaCalls = requests.filter((r) =>
      r.url.includes("www.aula.dk/api/"),
    );
    expect(aulaCalls.length).toBeGreaterThan(0);
    for (const req of aulaCalls) {
      expect(req.url).not.toMatch(forbiddenRpcRe);
      if (req.method === "POST")
        expect(req.url).toContain(
          "method=calendar.getEventsByProfileIdsAndResourceIds",
        );
    }
  });
});
