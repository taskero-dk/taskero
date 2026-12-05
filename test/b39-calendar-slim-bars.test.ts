import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtractedAction, ItemType } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import * as calModel from "../src/aula/calendar-events-model.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { recordNoiseFlag } from "../src/aula/noise-learning.ts";
import { buildCalendarPushProps } from "../src/components/CalendarAndPushTab.tsx";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { SkoleHjemMeetingsCard } from "../src/components/SkoleHjemMeetingsCard.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const noop = () => undefined;
const flush = () => new Promise<void>((r) => setTimeout(r, 15));

class N {
  nodeType: number;
  onclick = null;
  style = {};
  parentNode: N | null = null;
  childNodes: N[] = [];
  on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(
    public tagName?: string,
    public data?: string,
  ) {
    this.nodeType = tagName ? 1 : 3;
  }
  get nextSibling(): N | null {
    const s = this.parentNode?.childNodes;
    return s?.[s.indexOf(this) + 1] ?? null;
  }
  setAttribute = noop;
  removeAttribute = noop;
  removeEventListener = noop;
  insertBefore = (c: N, r?: N | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(
      r ? this.childNodes.indexOf(r) : this.childNodes.length,
      0,
      c,
    );
    return c;
  };
  removeChild = (c: N) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f];
  };
}

const txt = (n: N): string => n.data ?? n.childNodes.map(txt).join("");
const btns = (n: N): N[] => [
  ...(n.tagName === "BUTTON" ? [n] : []),
  ...n.childNodes.flatMap(btns),
];
const BASE = JSON.parse(
  '{"source":"prose","deadline":null,"timePlace":null,"rsvpPhone":null,"mobilePayBox":null,"amountDkk":null,"url":null,"prepLeadDays":1,"smsRsvpHref":null}',
);
const act = (
  id: string,
  title: string,
  date: string | null,
  type: ItemType = "husk",
  over: Partial<ExtractedAction> = {},
): ExtractedAction =>
  Object.assign(
    {},
    BASE,
    { id, title, date, type, child: "Emil", quote: title },
    over,
  );

describe("Build 39 Calendar slim bars model, tab & Indstillinger foldout", () => {
  const demo = buildDemoState(TODAY);
  const [b0, m0] = [demo.birthdays[0], demo.meetings[0]];

  it("merges actions/meetings/birthdays, splits deadlines, dedupes birthdays & builds Mon-Sun grid", () => {
    expect(b0 && m0).toBeTruthy();
    if (!b0 || !m0) return;
    const flagged = act("a-n", "Kaffebod", TODAY);
    const { nextProfile } = recordNoiseFlag(undefined, flagged, TODAY);
    const events = calModel.buildCalendarSlimEvents({
      actions: [
        flagged,
        act("a-u", "Uden dato", null),
        act("a-t", "Skovtur", "2026-12-10", "tur", {
          deadline: "2026-12-02",
          rsvpPhone: "12345678",
        }),
        act("a-r", "Idræt (fra skema)", "2026-12-01", "husk", {
          source: "timetable",
        }),
        act("a-b", "Fødselsdag hos Maja Lind", b0.nextDateIso, "foedselsdag"),
      ],
      checkedActionIds: ["a-t"],
      noiseProfile: nextProfile,
      selectedChild: "Emil",
      meetings: demo.meetings,
      birthdays: [
        b0,
        { ...b0, profileId: "b2", name: "Noah K", nextDateIso: "2026-12-15" },
      ],
    });
    expect(
      events.map((e) => `${e.id}@${e.dateIso}:${e.kind}:${e.isRoutine}`),
    ).toEqual([
      "act:a-r@2026-12-01:husk:true",
      "act:a-t:deadline@2026-12-02:deadline:false",
      `meet:${m0.id}@${m0.startIso.slice(0, 10)}:meeting:false`,
      "act:a-t:event@2026-12-10:tur:false",
      "bday:Emil:b2:2026-12-15@2026-12-15:foedselsdag:false",
      `act:a-b@${b0.nextDateIso}:foedselsdag:false`,
    ]);
    const g0 = calModel.buildMonthCalendarGrid("2026-11", TODAY, events);
    const cell = (d: string) => g0.flat().find((x) => x.isoDate === d);
    expect([
      events[2]?.timeLabel,
      events[1]?.title,
      events[3]?.checked,
      g0[0]?.[0]?.isoDate,
      g0[0]?.[0]?.inMonth,
      cell(TODAY)?.isToday,
      cell("2026-12-01")?.events.length,
    ]).toEqual([
      "15:15–15:30",
      "S.U.: Skovtur",
      true,
      "2026-10-26",
      false,
      true,
      1,
    ]);
    expect(calModel.shiftYearMonth("2026-12", 1)).toBe("2027-01");
    expect(calModel.shiftYearMonth("2026-01", -1)).toBe("2025-12");
    expect(calModel.formatDanishMonthYear("2026-11")).toBe("November 2026");
  });

  it("renders slim bars, Vigtige/Alle filter, +N overflow, tap handlers & #taskero-calendar-settings", async () => {
    const g = globalThis as Record<string, unknown>;
    const [pd, pw, pr] = [g.document, g.window, options.requestAnimationFrame];
    const mk = (t: string) => new N(t.toUpperCase());
    Object.assign(g, {
      document: {
        createElement: mk,
        createElementNS: (_: string, t: string) => mk(t),
        createTextNode: (d: string) => new N(undefined, d),
      },
      window: { addEventListener: noop, removeEventListener: noop },
    });
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const root = new N("DIV");
    const [openSrc, openCal] = [vi.fn(), vi.fn()];
    const click = async (p: (x: N) => boolean, last = false) => {
      const hits = btns(root).filter(p);
      const b = last ? hits.at(-1) : hits[0];
      for (const f of b?.on.click ?? [])
        f.call(b, { type: "click", target: b });
      await flush();
    };
    try {
      render(
        h(CalendarEventsTab, {
          todayIso: TODAY,
          checkedActionIds: ["i1"],
          selectedChild: "ALL",
          onOpenActionSource: openSrc,
          canOpenActionSource: (a) => a.id === "i1",
          onOpenCalendarSettings: openCal,
          actions: [
            act("r1", "Lektie: Læs s. 12", "2026-12-01"),
            act("i1", "Juleklip", "2026-12-01"),
            act("i2", "Kagemand", "2026-12-01", "aendring"),
            act("i3", "Betaling", "2026-12-01", "betaling"),
            act("i4", "Skovtur", "2026-12-01", "tur"),
          ],
        }),
        root as unknown as Element,
      );
      await flush();
      expect(txt(root)).toMatch(/November 2026.*\+1/);
      expect(txt(root)).not.toContain("Lektie: Læs s. 12");
      await click((x) => txt(x) === "Alle");
      expect(txt(root)).toContain("Lektie: Læs s. 12");
      await click((x) => txt(x).includes("Juleklip"), true);
      expect(openSrc.mock.calls[0]?.[0]?.id).toBe("i1");
      await click((x) => txt(x).includes("Skovtur"), true);
      expect(txt(root)).toContain("“Skovtur”");
      await click((x) => txt(x).trim() === "2", true);
      expect(txt(root)).toContain("Ingen aftaler den Ons 2/12");
      await click((x) => txt(x).includes("Kalender-synk"));
      expect(openCal).toHaveBeenCalledTimes(1);
    } finally {
      render(null, root as unknown as Element);
      await flush();
      Object.assign(g, { document: pd, window: pw });
      options.requestAnimationFrame = pr;
    }

    const { bridge } = createFakeAulaBridge();
    const cal = buildCalendarPushProps(
      {
        state: demo,
        updateState: noop,
        handleSyncCalendarNow: async () => undefined,
      },
      bridge,
    );
    const tabHtml = (cp?: typeof cal) =>
      renderToString(
        h(PrivacyAndEngineTab, {
          bridge,
          mode: "demo",
          session: demo.session,
          childrenCount: 2,
          diagnostics: demo.diagnostics,
          calendarPush: cp,
        } as never),
      );
    expect(tabHtml()).not.toContain("taskero-calendar-settings");
    expect(tabHtml(cal)).toMatch(
      /id="taskero-calendar-settings"[\s\S]*Kalender-synk, Push &amp; Hjemmeskærm-widget[\s\S]*Aktiv[\s\S]*Synkronisér kalender nu/,
    );
    const srcDir = resolve(import.meta.dirname, "../src");
    const banned =
      /rolig|hjælp os forbedre|\bassistent|\bstøtter Aula\b|hvis du stadig driller/i;
    for (const rel of "aula/calendar-events-model.ts components/CalendarEventsTab.tsx components/CalendarAndPushTab.tsx components/PrivacyAndEngineTab.tsx".split(
      " ",
    )) {
      expect(readFileSync(resolve(srcDir, rel), "utf8")).not.toMatch(banned);
    }
  });

  it("renders sync status bar and Copenhagen-local meeting times in CalendarEventsTab & SkoleHjemMeetingsCard", () => {
    const mtg = {
      id: "m1",
      title: "Samtale",
      childId: "c1",
      childName: "Freja",
      booked: true,
      startIso: "2026-12-09T14:15:00Z",
      endIso: "2026-12-09T14:30:00Z",
      location: "Lok 4",
      teacher: "Mette",
    };
    const offHtml = renderToString(
      h(CalendarEventsTab, {
        todayIso: "2026-12-04",
        actions: [],
        meetings: [mtg],
        selectedChild: "ALL",
        autoCalendarSync: false,
        selectedCalendarId: "cal-1",
      }),
    );
    expect(offHtml).toContain("Slået fra (kun manuel synk)");
    expect(offHtml).toContain("15:15–15:30");

    const cardHtml = renderToString(
      h(SkoleHjemMeetingsCard, { meetings: [mtg] }),
    );
    expect(cardHtml).toContain("15:15-15:30");
    expect(cardHtml).not.toContain("14:15");
  });
});
