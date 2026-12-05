import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { OverblikCircadianHeader } from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikFloatingActions } from "../src/components/OverblikFloatingActions.tsx";
import {
  filterActivePresencePills,
  OverblikHeroCard,
} from "../src/components/OverblikHeroCard.tsx";
import type { ChildPresence } from "../src/types.ts";

const baseAct = buildDemoState("2026-11-26").actions[0] as ExtractedAction;
const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  ...baseAct,
  child: "Alma",
  type: "husk",
  deadline: null,
  date: "2026-12-02",
  ...over,
});

const mkPres = (
  childName: string,
  statusLabel: string,
  statusCode: number,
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
  isPickedUp: false,
  ...extra,
});

describe("Overblik sharpness upgrade: Hero presence, Ugens radar & floating thumb actions", () => {
  it("strips action buttons from OverblikHeroCard and filters dead presence pills smartly", () => {
    const deadIdle = mkPres("Alma", "Ikke kommet", 0);
    const deadUnknown = mkPres("Bo", "unknown", 3);
    const deadUnavail = mkPres("Cecilie", "unavailable", 0);
    const todayScheduled = mkPres("Emil", "Ikke kommet", 0, {
      selfDeciderStartTime: "14:45",
    });
    const activeChild = mkPres("Freja", "Til stede", 3);

    expect(
      filterActivePresencePills(
        [deadIdle, deadUnknown, deadUnavail, todayScheduled, activeChild],
        false,
      ).map((p) => p.childName),
    ).toEqual(["Emil", "Freja"]);

    expect(
      filterActivePresencePills(
        [deadIdle, deadUnknown, deadUnavail, todayScheduled, activeChild],
        true,
      ).map((p) => p.childName),
    ).toEqual(["Freja"]);

    const heroHtml = renderToString(
      h(OverblikHeroCard, {
        todayIso: "2026-11-26",
        showTomorrow: true,
        pendingActions: [],
        doneCount: 0,
        presence: [deadIdle, todayScheduled, activeChild],
        onOpenIntake: vi.fn(),
        onOpenMissedReport: vi.fn(),
      }),
    );
    expect(heroHtml).not.toContain("Scan seddel");
    expect(heroHtml).not.toContain("Mangler noget?");
    expect(heroHtml).not.toContain("Alma:");
    expect(heroHtml).not.toContain("Emil:");
    expect(heroHtml).toContain("Freja: Til stede");
  });

  it("renders UGENS RADAR sorted strictly by date, keeps checked items with Klaret badge, and hides when empty", () => {
    const circadian = resolveCircadianPhase({
      now: "2026-11-30T19:00:00+01:00",
      actions: [],
    });
    expect(circadian.focusIso).toBe("2026-12-01");

    const upcoming: ExtractedAction[] = [
      mkAct({
        id: "same-day",
        title: "Allerede i fokus",
        date: "2026-12-01",
        type: "tur",
      }),
      mkAct({
        id: "too-far",
        title: "For langt ude",
        date: "2026-12-10",
        type: "tur",
      }),
      mkAct({
        id: "pack-1",
        title: "Husk frugt",
        date: "2026-12-02",
        type: "husk",
      }),
      mkAct({
        id: "pack-2",
        title: "Husk regntøj",
        date: "2026-12-03",
        type: "husk",
      }),
      mkAct({
        id: "chg-1",
        title: "Mødetid kl. 09",
        date: "2026-12-04",
        type: "aendring",
      }),
      mkAct({
        id: "pay-1",
        title: "Klassekasse",
        date: "2026-12-03",
        type: "betaling",
      }),
      mkAct({
        id: "rsvp-1",
        title: "Legegruppe",
        date: "2026-12-02",
        type: "svarfrist",
      }),
      mkAct({
        id: "trip-1",
        title: "Skovtur",
        date: "2026-12-04",
        type: "tur",
        child: "Emil",
      }),
      mkAct({
        id: "bday-1",
        title: "Fødselsdag",
        date: "2026-12-03",
        type: "foedselsdag",
        child: "Freja",
      }),
    ];

    const collapsedHtml = renderToString(
      h(OverblikCircadianHeader, {
        circadian,
        selectedChild: "ALL",
        upcomingWeekActions: upcoming,
        checkedIds: ["bday-1", "pack-1"],
      }),
    );
    expect(collapsedHtml).toContain("Ugens radar");
    expect(collapsedHtml).toContain('aria-expanded="false"');
    expect(collapsedHtml).not.toContain("Skovtur");

    const radarHtml = renderToString(
      h(OverblikCircadianHeader, {
        circadian,
        selectedChild: "ALL",
        upcomingWeekActions: upcoming,
        checkedIds: ["bday-1", "pack-1"],
        defaultOpen: true,
      }),
    );
    expect(radarHtml).toContain("Ugens radar");
    expect(radarHtml).not.toContain("Vis alle");
    expect(radarHtml).not.toContain("Hele overblikket");
    expect(radarHtml.match(/<button\b/g) ?? []).toHaveLength(1);
    expect(radarHtml).toContain("🎂");
    expect(radarHtml).toContain("Tor 3/12");
    expect(radarHtml).toContain("Freja");
    expect(radarHtml).toContain("🚌");
    expect(radarHtml).toContain("Fre 4/12");
    expect(radarHtml).toContain("Emil");
    expect(radarHtml).toContain("📝");
    expect(radarHtml).toContain("Ons 2/12");
    expect(radarHtml).toContain('aria-label="Klaret"');
    expect(radarHtml).toContain("text-ink-muted");
    expect(radarHtml).toContain("+1 pakke-punkter senere på ugen");
    expect(radarHtml.indexOf("Ons 2/12")).toBeLessThan(
      radarHtml.indexOf("Tor 3/12"),
    );
    expect(radarHtml.indexOf("Tor 3/12")).toBeLessThan(
      radarHtml.indexOf("Fre 4/12"),
    );
    expect(radarHtml).not.toContain("Allerede i fokus");
    expect(radarHtml).not.toContain("For langt ude");
    expect(radarHtml).not.toContain("Klaret · 1-tap Fortryd");
    expect(radarHtml).not.toContain("Mandag / næste skoledag");

    const emptyHtml = renderToString(
      h(OverblikCircadianHeader, {
        circadian,
        selectedChild: "ALL",
        upcomingWeekActions: [],
      }),
    );
    expect(emptyHtml).toBe("");
    expect(
      renderToString(
        h(OverblikCircadianHeader, {
          circadian,
          upcomingWeekActions: [upcoming[2] as ExtractedAction],
          checkedIds: ["pack-1"],
        }),
      ),
    ).toBe("");
  });

  it("renders OverblikFloatingActions expanded vs compact and reacts to passive window scroll", async () => {
    const expanded = renderToString(
      h(OverblikFloatingActions, {
        compact: false,
        onOpenIntake: vi.fn(),
        onOpenMissedReport: vi.fn(),
      }),
    );
    expect(expanded).toContain(
      "pointer-events-none fixed right-4 bottom-[84px] z-20 flex items-center gap-2",
    );
    expect(expanded).toContain("Mangler noget?");
    expect(expanded).toContain("Scan seddel");

    const compact = renderToString(
      h(OverblikFloatingActions, {
        compact: true,
        onOpenIntake: vi.fn(),
        onOpenMissedReport: vi.fn(),
      }),
    );
    expect(compact).toContain('aria-label="Mangler noget?"');
    expect(compact).toContain('aria-label="Scan seddel"');
    expect(compact).toContain("h-11 w-11");
    expect(compact).toContain("h-12 w-12");
    expect(compact).not.toContain(">Scan seddel<");

    const listeners: Record<string, Array<() => void>> = {};
    const propsMap = new WeakMap<object, Record<string, unknown>>();
    const mk = (tag?: string, nodeType = 1, data = "") => {
      const node: Record<string, unknown> = {
        nodeType,
        parentNode: null,
        childNodes: [] as unknown[],
        props: {} as Record<string, unknown>,
        listeners: {} as Record<string, Array<() => void>>,
        onclick: null,
        ...(tag ? { tagName: tag.toUpperCase() } : {}),
        ...(data ? { data } : {}),
        setAttribute(k: string, v: string) {
          (this.props as Record<string, unknown>)[k] = v;
        },
        removeAttribute(k: string) {
          delete (this.props as Record<string, unknown>)[k];
        },
        insertBefore(
          n: Record<string, unknown>,
          ref?: Record<string, unknown> | null,
        ) {
          n.parentNode = this;
          const arr = this.childNodes as unknown[];
          const i = ref ? arr.indexOf(ref) : -1;
          if (i >= 0) arr.splice(i, 0, n);
          else arr.push(n);
          return n;
        },
        removeChild(n: Record<string, unknown>) {
          const arr = this.childNodes as unknown[];
          const i = arr.indexOf(n);
          if (i >= 0) arr.splice(i, 1);
          n.parentNode = null;
          return n;
        },
        addEventListener(t: string, fn: () => void) {
          const map = this.listeners as Record<string, Array<() => void>>;
          map[t] = [...(map[t] ?? []), fn];
        },
        removeEventListener(t: string, fn: () => void) {
          const map = this.listeners as Record<string, Array<() => void>>;
          map[t] = (map[t] ?? []).filter((f) => f !== fn);
        },
      };
      propsMap.set(node, node.props as Record<string, unknown>);
      return node;
    };
    const textOf = (n: Record<string, unknown>): string =>
      n.nodeType === 3
        ? String(n.data ?? "")
        : (n.childNodes as Array<Record<string, unknown>>).map(textOf).join("");

    const g = globalThis as Record<string, unknown>;
    const prev = {
      doc: g.document,
      win: g.window,
      raf: options.requestAnimationFrame,
    };
    const winObj = {
      scrollY: 0,
      addEventListener: (t: string, fn: () => void) => {
        listeners[t] = [...(listeners[t] ?? []), fn];
      },
      removeEventListener: (t: string, fn: () => void) => {
        listeners[t] = (listeners[t] ?? []).filter((f) => f !== fn);
      },
    };
    g.window = winObj;
    g.document = {
      createElement: (t: string) => mk(t, 1),
      createElementNS: (_: string, t: string) => mk(t, 1),
      createTextNode: (d: string) => mk(undefined, 3, d),
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    const root = mk("div");
    try {
      render(
        h(OverblikFloatingActions, {
          onOpenIntake: vi.fn(),
          onOpenMissedReport: vi.fn(),
        }),
        root as unknown as Element,
      );
      await flush();
      expect(textOf(root)).toContain("Scan seddel");
      winObj.scrollY = 96;
      for (const fn of listeners.scroll ?? []) fn();
      await flush();
      expect(textOf(root)).not.toContain("Scan seddel");
      expect((listeners.scroll ?? []).length).toBe(1);
    } finally {
      render(null, root as unknown as Element);
      await flush();
      expect((listeners.scroll ?? []).length).toBe(0);
      g.document = prev.doc;
      g.window = prev.win;
      options.requestAnimationFrame = prev.raf;
    }
  });
});
