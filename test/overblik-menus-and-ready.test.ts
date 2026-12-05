import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import type { CircadianPhaseId } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { OverblikEmptyCard } from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import {
  DoneAndMenusBar,
  selectVisibleLunchMenus,
} from "../src/components/OverblikSuppressedAndMenus.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { LunchMenuNote } from "../src/types.ts";

const MOBILE_ROOT = resolve(import.meta.dirname, "..");
const baseAct: ExtractedAction = {
  ...(buildDemoState("2026-11-26").actions[0] as ExtractedAction),
  child: "Alma",
  type: "husk",
  deadline: null,
};
const mkAct = (id: string, title: string, date = "2026-11-27") => ({
  ...baseAct,
  id,
  title,
  date,
});
const mkMenu = (over: Partial<LunchMenuNote>): LunchMenuNote => ({
  postId: "p-menu",
  title: "Menuplan uge 48",
  institution: "Solstuen SFO",
  summary: "Mandag: Fiskefrikadeller",
  publishedAt: "2026-11-26T08:00:00Z",
  ...over,
});

class StubEl {
  parentNode: StubEl | null = null;
  childNodes: StubEl[] = [];
  props: Record<string, unknown> = {};
  listeners: Record<string, Array<(e: unknown) => void>> = {};
  onclick = null;
  constructor(
    public nodeType: number,
    public tagName?: string,
    public data?: string,
  ) {}
  setAttribute = (k: string, v: string) => (this.props[k] = v);
  removeAttribute = (k: string) => delete this.props[k];
  insertBefore = (n: StubEl, ref?: StubEl | null) => {
    n.parentNode = this;
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i >= 0) this.childNodes.splice(i, 0, n);
    else this.childNodes.push(n);
    return n;
  };
  removeChild = (n: StubEl) => {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  };
  addEventListener = (t: string, fn: (e: unknown) => void) =>
    (this.listeners[t] = [...(this.listeners[t] ?? []), fn]);
  removeEventListener = (t: string, fn: (e: unknown) => void) =>
    (this.listeners[t] = (this.listeners[t] ?? []).filter((f) => f !== fn));
  text = (): string =>
    this.nodeType === 3
      ? (this.data ?? "")
      : this.childNodes.map((c) => c.text()).join("");
  findAll = (pred: (n: StubEl) => boolean): StubEl[] => [
    ...(pred(this) ? [this] : []),
    ...this.childNodes.flatMap((c) => c.findAll(pred)),
  ];
}

describe("Overblik collapsed Menuplan fold-out & celebratory ready states", () => {
  it("filters lunch menus by selectedChild (keeping unassigned) and dedupes without dropping extra menus", () => {
    const menus: LunchMenuNote[] = [
      mkMenu({ childName: "Emil", title: "Emil mad", institution: "Nord" }),
      mkMenu({ childName: "Alma", title: "Uge 48", institution: "Syd SFO" }),
      mkMenu({ childName: "Alma", title: "uge 48", institution: "syd sfo" }),
      mkMenu({ title: "Fælles madordning", institution: "Køkkenet" }),
      mkMenu({ childName: "Alma", title: "Ekstra", institution: "Syd SFO" }),
    ];
    expect(selectVisibleLunchMenus(menus, "Alma").map((m) => m.title)).toEqual([
      "Uge 48",
      "Fælles madordning",
      "Ekstra",
    ]);
    expect(selectVisibleLunchMenus(menus, "ALL")).toHaveLength(4);
  });

  it("renders DoneAndMenusBar collapsed by default, omits Menuplan without menus, and toggles open/closed", async () => {
    const doneItem = mkAct("d1", "Husk frugt");
    const m1 = mkMenu({ postId: "m1", childName: "Alma" });
    const m2 = mkMenu({
      postId: "m2",
      title: "Madordning",
      institution: "Børnehus",
    });
    const renderBar = (over: Record<string, unknown>) =>
      renderToString(
        h(DoneAndMenusBar, {
          done: [],
          lunchMenus: [],
          onToggleChecked: vi.fn(),
          ...over,
        }),
      );

    expect(renderBar({})).toBe("");
    const doneOnly = renderBar({
      done: [doneItem],
      lunchMenus: [m1],
      showMenusAllowed: false,
    });
    expect(doneOnly).toContain("1 pakket");
    expect(doneOnly).not.toContain("Menuplan");

    const menusOnly = renderBar({ lunchMenus: [m1, m2], onOpenMenu: vi.fn() });
    expect(menusOnly).toContain("ml-auto");
    expect(menusOnly).toContain("Menuplaner (2)");
    expect(menusOnly).toContain('aria-expanded="false"');
    expect(menusOnly).not.toContain("Fiskefrikadeller");

    const root = new StubEl(1, "DIV");
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.document;
    const prevRaf = options.requestAnimationFrame;
    g.document = {
      createElement: (t: string) => new StubEl(1, t.toUpperCase()),
      createElementNS: (_: string, t: string) => new StubEl(1, t.toUpperCase()),
      createTextNode: (d: string) => new StubEl(3, undefined, d),
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    const onOpenMenu = vi.fn();
    const onToggleChecked = vi.fn();
    try {
      render(
        h(DoneAndMenusBar, {
          done: [doneItem],
          lunchMenus: [m1],
          selectedChild: "Alma",
          onToggleChecked,
          onOpenMenu,
        }),
        root as unknown as Element,
      );
      await flush();
      const findBtn = (lbl: string) =>
        root.findAll(
          (n) => n.tagName === "BUTTON" && n.text().includes(lbl),
        )[0];
      const clickBtn = async (lbl: string) => {
        const b = findBtn(lbl);
        b?.listeners.click?.[0]?.call(b, { type: "click" });
        await flush();
      };

      expect(root.text()).not.toContain("Fiskefrikadeller");
      expect(findBtn("Menuplan")?.props["aria-expanded"]).toBe(false);
      await clickBtn("Menuplan");
      expect(findBtn("Menuplan")?.props["aria-expanded"]).toBe(true);
      expect(root.text()).toContain("Fiskefrikadeller");
      await clickBtn("Vis besked");
      expect(onOpenMenu).toHaveBeenCalledWith(m1);
      await clickBtn("Menuplan");
      expect(findBtn("Menuplan")?.props["aria-expanded"]).toBe(false);
      expect(root.text()).not.toContain("Fiskefrikadeller");
      await clickBtn("1 pakket");
      await clickBtn("Fortryd");
      expect(onToggleChecked).toHaveBeenCalledWith("d1");
    } finally {
      render(null, root as unknown as Element);
      await flush();
      g.document = prevDoc;
      options.requestAnimationFrame = prevRaf;
    }
  });

  it("shows celebratory ready headlines in HeroCard and EmptyCard when focus items are checked off", () => {
    const [tom, mon, tod] = [
      mkAct("t1", "Husk regntøj", "2026-11-27"),
      mkAct("m1", "Husk svømmetøj", "2026-11-30"),
      mkAct("d1", "Husk frugt", "2026-11-26"),
    ];
    const checkHero = (exp: string, over: Record<string, unknown>) =>
      expect(
        renderToString(
          h(OverblikHeroCard, {
            todayIso: "2026-11-26",
            showTomorrow: true,
            pendingActions: [],
            doneCount: 1,
            presence: [],
            onOpenIntake: vi.fn(),
            ...over,
          }),
        ),
      ).toContain(exp);
    const checkEmpty = (
      phase: CircadianPhaseId,
      exp: string,
      focusIso?: string,
      doneActions?: ExtractedAction[],
      showAll = false,
    ) =>
      expect(
        renderToString(
          h(OverblikEmptyCard, {
            showAll,
            phase,
            hiddenInPhaseCount: 0,
            unassignedCount: 0,
            todayIso: "2026-11-26",
            focusIso,
            doneActions,
          }),
        ),
      ).toContain(exp);

    checkHero("Alt er parat til i morgen 🎉", { doneActions: [tom] });
    checkHero("Alt er parat til næste skoledag 🎉", {
      focusIsoOverride: "2026-11-30",
      doneActions: [mon],
    });
    checkHero("Alt til i dag er klaret 🎉", {
      showTomorrow: false,
      doneActions: [tod],
    });
    checkHero("Intet særligt til i morgen", { doneActions: [tod] });
    checkHero("1 vigtig til i morgen", {
      pendingActions: [tom],
      doneActions: [tom],
    });

    checkEmpty(
      "night_calm",
      "Alt er parat til i morgen — godnat 🎉",
      "2026-11-27",
      [tom],
    );
    checkEmpty(
      "evening_prep",
      "Alt er parat til næste skoledag 🎉",
      "2026-11-30",
      [mon],
    );
    checkEmpty("morning_rush", "Alt til i dag er klaret 🎉", "2026-11-26", [
      tod,
    ]);
    checkEmpty("daytime_admin", "Alt er parat 🎉", undefined, [tom], true);
    checkEmpty(
      "daytime_admin",
      "Ingen forældreopgaver i dagtimerne lige nu",
      undefined,
      [],
    );
    checkEmpty("night_calm", "Alt til i morgen er klaret — godnat!");

    for (const [rel, maxLines] of [
      ["src/components/OverblikSuppressedAndMenus.tsx", 375],
      ["src/components/OverblikHeroCard.tsx", 315],
      ["src/components/OverblikCircadianHeader.tsx", 375],
      ["src/components/OverblikFloatingActions.tsx", 145],
    ] as const) {
      const src = readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
      expect(src.split("\n").length).toBeLessThan(maxLines);
      expect(src).not.toMatch(
        /rolig|hvis du stadig driller|hjælp os forbedre|aula[\s-]*assistent|andre\s+aula-løsninger/i,
      );
      expect(src).not.toMatch(/\bstøtter Aula\b/);
    }
  });

  it("wires OverblikTab with pb-20, Ugens radar, DoneAndMenusBar, EmptyCard focus dates, and floating actions", () => {
    const tomDone = mkAct("done-tom", "Husk regntøj", "2026-11-27");
    const wedTrip = {
      ...mkAct("trip-wed", "Skovtur", "2026-12-02"),
      type: "tur" as const,
    };
    const menu = mkMenu({ postId: "m1", childName: "Alma" });
    const base = {
      todayIso: "2026-11-26",
      actions: [tomDone, wedTrip],
      checkedIds: ["done-tom"],
      presence: [],
      lunchMenus: [menu],
      selectedChild: "Alma",
      showTomorrow: true,
      copiedBox: null,
      onToggleChecked: vi.fn(),
      onCopyMobilePay: vi.fn(),
      onOpenUrl: vi.fn(),
      onOpenIntake: vi.fn(),
      onOpenMissedReport: vi.fn(),
    };
    const eveHtml = renderToString(
      h(OverblikTab, { ...base, now: "2026-11-26T19:00:00+01:00" }),
    );
    expect(eveHtml).toContain("space-y-4 pb-20");
    expect(eveHtml).not.toContain("Vis alle");
    expect(eveHtml).not.toContain("Hele overblikket");
    expect(eveHtml).toContain("Ugens radar");
    expect(eveHtml).toContain("1 punkt");
    expect(eveHtml).toContain("Onsdag · 2/12");
    expect(eveHtml).toContain("1 pakket");
    expect(eveHtml).toContain("Menuplan");
    expect(eveHtml).not.toContain("Fiskefrikadeller");
    expect(eveHtml).toContain("Alt er parat til i morgen 🎉");
    expect(eveHtml).toContain("Alle (1)");
    expect(eveHtml).toContain("Skovtur");
    expect(eveHtml).toContain("Mangler noget?");
    expect(eveHtml).toContain("Scan seddel");

    const nightHtml = renderToString(
      h(OverblikTab, { ...base, now: "2026-11-26T21:30:00+01:00" }),
    );
    expect(nightHtml).toContain("Menuplan");
    expect(nightHtml).toContain("Nattero · Alt er klaret til i morgen");

    const nightDoneHtml = renderToString(
      h(OverblikTab, {
        ...base,
        now: "2026-11-26T21:30:00+01:00",
        checkedIds: ["done-tom", "trip-wed"],
      }),
    );
    expect(nightDoneHtml).toContain("Alt er parat til i morgen — godnat 🎉");
    expect(nightDoneHtml).toContain("Ugens radar");
    expect(nightDoneHtml).toContain("1 punkt");

    const emptyAllHtml = renderToString(
      h(OverblikTab, {
        ...base,
        now: "2026-11-26T19:00:00+01:00",
        actions: [tomDone],
      }),
    );
    expect(emptyAllHtml).not.toContain("Ugens radar");
  });
});
