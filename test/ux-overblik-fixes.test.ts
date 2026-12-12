import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  DEADLINE_MILESTONE_SUFFIX,
  expandDualDateMilestones,
  getOverdueDeadlineIso,
} from "../src/aula/action-milestones.ts";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { ActionCardMenu } from "../src/components/ActionCardMenu.tsx";
import { BottomDockNav } from "../src/components/BottomDockNav.tsx";
import { OverblikCircadianHeader } from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import { LunchMenusList } from "../src/components/OverblikLunchMenus.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { TopHeader } from "../src/components/TopHeader.tsx";
import type { LunchMenuNote } from "../src/types.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const noop = () => undefined;
const mk = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  child: "Freja",
  source: "prose",
  date: "2026-12-09",
  deadline: null,
  type: "husk",
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: over.title,
  prepLeadDays: 1,
  smsRsvpHref: null,
  ...over,
});
const menu = (
  id: string,
  title: string,
  institution: string,
): LunchMenuNote => ({
  postId: id,
  title,
  institution,
  summary: `${title} ret`,
  publishedAt: "2026-12-04T08:00:00Z",
});

class N {
  nodeType = 1;
  onclick = null;
  ontouchstart = null;
  ontouchmove = null;
  ontouchend = null;
  ontouchcancel = null;
  style: Record<string, string> = {};
  parentNode: N | null = null;
  childNodes: N[] = [];
  attrs: Record<string, string> = {};
  on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(
    public tagName = "",
    public data?: string,
  ) {
    if (data !== undefined) this.nodeType = 3;
  }
  get nextSibling(): N | null {
    const s = this.parentNode?.childNodes;
    return s?.[s.indexOf(this) + 1] ?? null;
  }
  setAttribute = (k: string, v: string) => {
    this.attrs[k] = String(v);
  };
  removeAttribute = (k: string) => {
    delete this.attrs[k];
  };
  removeEventListener = noop;
  insertBefore = (c: N, r?: N | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
    return c;
  };
  removeChild = (c: N) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f.bind(this)];
  };
}
const txt = (n: N): string => n.data ?? n.childNodes.map(txt).join("");
const walk = (n: N): N[] => [n, ...n.childNodes.flatMap(walk)];
const flush = () => new Promise<void>((r) => setTimeout(r, 15));

async function withDom(
  fn: (
    root: N,
    put: (v: Parameters<typeof render>[0]) => Promise<void>,
    tap: (needle: string) => Promise<boolean>,
  ) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const prev = { d: g.document, w: g.window, r: options.requestAnimationFrame };
  g.document = {
    createElement: (t: string) => new N(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new N(t.toUpperCase()),
    createTextNode: (d: string) => new N("", d),
  };
  g.window = { addEventListener: noop, removeEventListener: noop };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const root = new N("DIV");
  const put = async (v: Parameters<typeof render>[0]) => {
    render(v, root as unknown as Element);
    await flush();
  };
  const tap = async (needle: string) => {
    const b = walk(root).find(
      (n) =>
        n.tagName === "BUTTON" &&
        (txt(n).includes(needle) || n.attrs["aria-label"]?.includes(needle)),
    );
    if (!b) return false;
    for (const f of b.on.click ?? []) f.call(b, { type: "click" });
    await flush();
    return true;
  };
  try {
    await fn(root, put, tap);
  } finally {
    await put(null);
    Object.assign(g, { document: prev.d, window: prev.w });
    options.requestAnimationFrame = prev.r;
  }
}

describe("Overblik & dual-date UX fixes", () => {
  it("P0-4: preserves RSVP/MobilePay and marks overdue events when unchecked, clearing when deadline checked", () => {
    const payTrip = mk({
      id: "pay-trip",
      type: "betaling",
      title: "Teatertur med 2.a",
      deadline: "2026-12-04",
      mobilePayBox: "4455XY",
      amountDkk: 85,
      rsvpPhone: "22334455",
      smsRsvpHref: "sms:22334455?body=Ja",
      quote: "Betal 85 kr. på MobilePay 4455XY senest 4/12.",
    });

    const [ev] = expandDualDateMilestones([payTrip], "2026-12-05");
    expect(ev && getOverdueDeadlineIso(ev)).toBe("2026-12-04");
    expect([
      ev?.mobilePayBox,
      ev?.amountDkk,
      ev?.rsvpPhone,
      ev?.smsRsvpHref,
    ]).toEqual(["4455XY", 85, "22334455", "sms:22334455?body=Ja"]);

    const html = renderToString(
      h(ActionCard, {
        action: ev as ExtractedAction,
        copiedBox: "4455XY",
        onCheck: noop,
        onCopyMobilePay: noop,
        onOpenUrl: noop,
      }),
    );
    expect(html).toContain("Betaling var d. 4/12");
    expect(html).toContain("Betalt ✓");
    expect(html).not.toContain("Frist overskredet");
    expect(html).toContain("Kopieret - husk at trykke Udført efter betaling");
    expect(html).toContain("Åbn SMS-svar (22334455)");
    expect(html).not.toContain("1-klik SMS SU");

    const [doneEv] = expandDualDateMilestones([payTrip], "2026-12-05", [
      `${payTrip.id}${DEADLINE_MILESTONE_SUFFIX}`,
    ]);
    expect(getOverdueDeadlineIso(doneEv as ExtractedAction)).toBeNull();
    expect(doneEv?.mobilePayBox).toBeNull();
    expect(doneEv?.rsvpPhone).toBeNull();
  });

  it("P0/P1: scopes Hero done actions, enables direct Hero checkoff, folds Ugens radar, defaults Fælles & keeps night menus", async () => {
    const tod = mk({ id: "tod", date: "2026-12-04", title: "Husk svømmetøj" });
    const nxt = mk({ id: "nxt", date: "2026-12-11", title: "Fremtidig" });
    const shared = mk({
      id: "sh1",
      child: undefined,
      date: "2026-12-04",
      title: "Fælles møde",
      type: "svarfrist",
      deadline: "2026-12-04",
    });
    const radar = mk({
      id: "rad",
      date: "2026-12-08",
      type: "tur",
      title: "Skovtur næste uge",
    });
    const menus = [
      menu("m1", "Menu uge 49", "SFO Nord"),
      menu("m2", "Menu uge 50", "SFO Syd"),
      menu("m3", "Julemenu", "Børnehus"),
    ];
    const tabHtml = renderToString(
      h(OverblikTab, {
        todayIso: "2026-12-04",
        now: "2026-12-04T21:30:00+01:00",
        actions: [tod, nxt, shared, radar],
        checkedIds: ["nxt"],
        presence: [],
        lunchMenus: menus,
        selectedChild: "Freja",
        showTomorrow: false,
        copiedBox: null,
        onToggleChecked: noop,
        onCopyMobilePay: noop,
        onOpenUrl: noop,
        onOpenIntake: noop,
      }),
    );
    const radarSection =
      tabHtml.split("Ugens radar")[1]?.split("</section>")[0] ?? "";
    expect(tabHtml.split("</section>")[0]).not.toContain("Fremtidig");
    expect(tabHtml).toContain("Fælles (1) ✓");
    expect(tabHtml).toContain("Fælles møde");
    expect(tabHtml).toContain("Menuplaner (3)");
    expect(tabHtml).toContain("Ugens radar");
    expect(radarSection).not.toContain("Skovtur næste uge");

    const circ = resolveCircadianPhase({
      now: "2026-12-04T07:15:00+01:00",
      actions: [tod, radar],
    });
    const [onChk, onSrc, onRadSrc] = [vi.fn(), vi.fn(), vi.fn()];
    await withDom(async (root, put, tap) => {
      await put(
        h(OverblikHeroCard, {
          todayIso: "2026-12-04",
          showTomorrow: false,
          pendingActions: [
            {
              ...shared,
              id: "su:deadline",
              date: null,
              milestoneRole: "deadline",
              milestoneEventDate: "2026-12-09",
            } as ExtractedAction,
            tod,
          ],
          doneCount: 0,
          presence: [],
          onToggleChecked: onChk,
          onOpenActionSource: onSrc,
        }),
      );
      expect(txt(root)).toContain("Frist: Fælles møde");
      expect(txt(root)).toContain("Frist (afholdes 9/12)");
      expect(txt(root)).not.toContain("(event ");
      expect(await tap("Husk svømmetøj")).toBe(true);
      expect(onSrc).toHaveBeenCalledWith(tod);
      expect(await tap("Marker Husk svømmetøj som pakket")).toBe(true);
      expect(onChk).toHaveBeenCalledWith("tod");

      await put(
        h(OverblikCircadianHeader, {
          circadian: circ,
          upcomingWeekActions: [radar],
          onOpenSource: onRadSrc,
        }),
      );
      expect(txt(root)).not.toContain("Skovtur næste uge");
      expect(await tap("Ugens radar")).toBe(true);
      expect(await tap("Skovtur næste uge")).toBe(true);
      expect(onRadSrc).toHaveBeenCalledWith(radar);

      await put(h(LunchMenusList, { lunchMenus: menus, onOpenMenu: noop }));
      expect(txt(root)).not.toContain("Julemenu");
      expect(await tap("Vis alle 3 menuplaner")).toBe(true);
      expect(txt(root)).toContain("Julemenu");
      expect(await tap("Vis færre menuplaner")).toBe(true);
      expect(txt(root)).not.toContain("Julemenu");
    });
  });

  it("P1/P2: swipe bg, share error/cancel, touch targets, TopHeader Næste dag & BottomDockNav safe-bottom", async () => {
    const act = mk({ id: "sw", date: "2026-12-04", title: "Husk idrætstøj" });
    vi.stubGlobal("navigator", {});
    try {
      await withDom(async (root, put, tap) => {
        await put(
          h(ActionCard, {
            action: act,
            copiedBox: null,
            onCheck: noop,
            onCopyMobilePay: noop,
            onOpenUrl: noop,
          }),
        );
        const art = walk(root).find((n) => n.tagName === "ARTICLE");
        const touch = (ev: string, x: number, y: number) => {
          const pt = [{ clientX: x, clientY: y }];
          for (const f of art?.on[ev] ?? []) {
            f.call(art, { type: ev, touches: pt, changedTouches: pt });
          }
        };
        touch("touchstart", 10, 100);
        touch("touchmove", 58, 102);
        await flush();
        expect(txt(root)).toContain("✓ Pakket");
        touch("touchcancel", 58, 102);
        await flush();

        const trg = walk(root).find(
          (n) => n.attrs["aria-label"] === "Flere handlinger",
        );
        expect(trg?.attrs.class).toContain("min-h-[44px] min-w-[44px]");

        const menuProps = {
          action: act,
          sourceLabel: "Aula-opslag",
          showQuote: false,
          onToggleQuote: noop,
          onOpenSource: noop,
          onReport: noop,
          onQuickFlag: noop,
        };
        await put(h(ActionCardMenu, menuProps));
        const btns = walk(root).filter((n) => n.tagName === "BUTTON");
        expect(btns.length).toBeGreaterThanOrEqual(6);
        for (const b of btns) expect(b.attrs.class).toContain("min-h-[44px]");
        expect(await tap("Del med medforælder")).toBe(true);
        expect(walk(root).some((n) => n.attrs.role === "alert")).toBe(true);

        vi.stubGlobal("navigator", {
          share: () => Promise.reject({ name: "AbortError" }),
        });
        await put(null);
        await put(h(ActionCardMenu, menuProps));
        expect(await tap("Del med medforælder")).toBe(true);
        expect(walk(root).some((n) => n.attrs.role === "alert")).toBe(false);
      });
    } finally {
      vi.unstubAllGlobals();
    }

    const demo = buildDemoState("2026-12-04");
    const hdr = (todayIso: string) =>
      renderToString(
        h(TopHeader, {
          mode: "demo",
          session: demo.session,
          syncing: false,
          childrenList: demo.children,
          selectedChild: "ALL",
          showTomorrow: true,
          isDark: false,
          todayIso,
          onSelectChild: noop,
          onToggleTomorrow: noop,
          onSyncNow: noop,
          onToggleTheme: noop,
        }),
      );
    expect(hdr("2026-12-04")).toContain("Næste dag");
    expect(hdr("2026-12-04")).not.toContain(">I morgen<");
    expect(hdr("2026-11-30")).toContain(">I morgen<");
    expect(
      renderToString(
        h(BottomDockNav, {
          activeTab: "overblik",
          onSelectTab: noop,
          onClearAulaFocus: noop,
        }),
      ),
    ).toContain("safe-bottom");

    const owned =
      "aula/action-milestones.ts components/overblik-radar-helpers.ts components/OverblikHeroCard.tsx components/OverblikCircadianHeader.tsx components/OverblikTab.tsx components/ActionCard.tsx components/ActionCardMenu.tsx components/OverblikLunchMenus.tsx components/TopHeader.tsx components/BottomDockNav.tsx".split(
        " ",
      );
    for (const rel of owned) {
      expect(
        readFileSync(resolve(ROOT, "src", rel), "utf8").split("\n").length,
        rel,
      ).toBeLessThan(400);
    }
  });
});
