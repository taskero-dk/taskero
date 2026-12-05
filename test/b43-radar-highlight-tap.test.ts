import type {
  ExtractedAction,
  TimetableLesson,
} from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  extractSchoolDayHighlights,
  resolveHighlightSource,
  type SchoolDayHighlight,
} from "../src/aula/school-highlights.ts";
import { OverblikCircadianHeader } from "../src/components/OverblikCircadianHeader.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { SchoolHighlightsStrip } from "../src/components/SchoolHighlightsStrip.tsx";
import type { UgeplanDocument } from "../src/types.ts";
import { useSourceMessage } from "../src/useSourceMessage.ts";

const TODAY = "2026-11-30";
const TOMORROW = "2026-12-01";
const FRIDAY = "2026-12-04";
const noop = () => undefined;
const flush = () => new Promise<void>((r) => setTimeout(r, 15));

const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  source: "prose",
  date: TOMORROW,
  deadline: null,
  type: "tur",
  child: "Sofie",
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

const SOFIE_UGE: UgeplanDocument = {
  id: "uge-sofie-49",
  childId: "c1",
  childName: "Sofie",
  weekKey: "denne_uge",
  isoWeek: "2026-W49",
  provider: "EasyIQ",
  plainText: "",
  sections: [
    {
      heading: "Tirsdag 1/12",
      body: "Tirsdag: musikkoncert i festsalen med hele indskolingen.\nTirsdag: julemorgensang m. 0. klasser.",
    },
  ],
  contentHash: "h-49",
};

type Fn = (e: unknown) => void;
class DomNode {
  nodeType = 1;
  onclick = null;
  parentNode?: DomNode;
  childNodes: DomNode[] = [];
  on: Record<string, Fn[]> = {};
  attrs: Record<string, string> = {};
  style: Record<string, string> = {};
  setAttribute = (k: string, v: string) => {
    this.attrs[k] = String(v);
  };
  removeAttribute = (k: string) => {
    delete this.attrs[k];
  };
  removeEventListener = noop;
  constructor(
    public tagName = "",
    public data?: string,
  ) {
    if (data !== undefined) this.nodeType = 3;
  }
  removeChild = (c: DomNode) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  };
  insertBefore = (c: DomNode, r?: DomNode | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
    return c;
  };
  addEventListener = (t: string, f: Fn) => {
    this.on[t] = [...(this.on[t] ?? []), f];
  };
  dispatch = (t: string) => {
    for (const f of this.on[t] ?? []) f.call(this, { type: t, target: this });
  };
}
const textOf = (n: DomNode): string =>
  n.data ?? n.childNodes.map(textOf).join("");
const walkNodes = (n: DomNode): DomNode[] => [
  n,
  ...n.childNodes.flatMap(walkNodes),
];

async function withDom(
  fn: (
    root: DomNode,
    mount: (v: unknown) => Promise<void>,
    clickByText: (needle: string) => Promise<boolean>,
  ) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const prev = { w: g.window, d: g.document, r: options.requestAnimationFrame };
  g.document = {
    createElement: (t: string) => new DomNode(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new DomNode(t.toUpperCase()),
    createTextNode: (d: string) => new DomNode("", d),
  };
  g.window = { addEventListener: noop, removeEventListener: noop };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const root = new DomNode("DIV");
  const mount = async (v: unknown) => {
    render(v as never, root as unknown as Element);
    await flush();
  };
  const clickByText = async (needle: string) => {
    const btn = walkNodes(root).find(
      (n) => n.tagName === "BUTTON" && textOf(n).includes(needle),
    );
    if (!btn) return false;
    btn.dispatch("click");
    await flush();
    return true;
  };
  try {
    await fn(root, mount, clickByText);
  } finally {
    await mount(null);
    Object.assign(g, { window: prev.w, document: prev.d });
    options.requestAnimationFrame = prev.r;
  }
}

afterEach(() => vi.restoreAllMocks());

describe("Build 43 tap-to-source on Ugens radar, hero rows & På skolen highlights", () => {
  it("preserves ugeplan provenance across skema merges and resolves SourceMessageView or Skema jump", async () => {
    const lessons: TimetableLesson[] = [
      {
        child: "Sofie",
        date: TOMORROW,
        subject: "Musik · Koncert med Trio Biserka i festsalen",
        note: "10:00-10:45",
      },
      {
        child: "Sofie",
        date: FRIDAY,
        subject: "Teater i multisalen",
        note: "09:00-10:00",
      },
    ];
    const highlights = extractSchoolDayHighlights({
      ugeplaner: [SOFIE_UGE],
      lessons,
      todayIso: TODAY,
    });
    const koncert = highlights.find((h) =>
      /Koncert med Trio Biserka/i.test(h.title),
    );
    const morgensang = highlights.find((h) => /Julemorgensang/i.test(h.title));
    const teater = highlights.find((h) => /Teater i multisalen/i.test(h.title));

    expect([koncert?.source, koncert?.ugeplanId]).toEqual([
      "skema",
      "uge-sofie-49",
    ]);
    expect(koncert?.quote).toContain("musikkoncert i festsalen");
    expect([morgensang?.source, morgensang?.ugeplanId]).toEqual([
      "ugeplan",
      "uge-sofie-49",
    ]);
    expect(teater?.ugeplanId).toBeUndefined();

    const state = { ...buildDemoState(TODAY), ugeplaner: [SOFIE_UGE] };
    const resolved = resolveHighlightSource(
      state,
      koncert as SchoolDayHighlight,
      "ALL",
    );
    expect(resolved).toMatchObject({
      kind: "ugeplan",
      sourceKey: "uge:uge-sofie-49",
      focusQuote: koncert?.quote,
      focusTitle: koncert?.title,
      focusDate: TOMORROW,
    });
    expect(resolved?.aulaTarget?.subTab).toBe("ugeplaner");
    expect(
      resolveHighlightSource(state, teater as SchoolDayHighlight, "ALL"),
    ).toBeNull();

    const setSelectedChild = vi.fn();
    const setTab = vi.fn();
    let ctrl!: ReturnType<typeof useSourceMessage>;
    await withDom(async (_root, mount) => {
      await mount(
        h(() => {
          ctrl = useSourceMessage({
            state,
            selectedChild: "ALL",
            setSelectedChild,
            setTab,
            updateState: noop,
          });
          return null;
        }, null),
      );
      ctrl.openHighlightSource(morgensang as SchoolDayHighlight);
      await flush();
      expect(ctrl.sourceView?.sourceKey).toBe("uge:uge-sofie-49");
      expect(ctrl.sourceView?.focusQuote).toContain("julemorgensang");

      ctrl.closeSourceView();
      ctrl.openHighlightSource(teater as SchoolDayHighlight);
      await flush();
      expect(setSelectedChild).toHaveBeenCalledWith("Sofie");
      expect(ctrl.aulaSubTab).toBe("skema");
      expect(setTab).toHaveBeenCalledWith("aula");
    });
  });

  it("renders tappable buttons on OverblikCircadianHeader radar rows honoring canOpenSource", async () => {
    const withSource = mkAct({
      id: "radar-tur",
      title: "Skovtur i Dyrehaven",
      date: FRIDAY,
      type: "tur",
    });
    const noSource = mkAct({
      id: "radar-pay",
      title: "Klassekasse",
      date: "2026-12-05",
      type: "betaling",
    });
    const circadian = resolveCircadianPhase({
      now: `${TODAY}T11:00:00+01:00`,
      todayIso: TODAY,
      presence: [],
      lessons: [],
      actions: [withSource, noSource],
      doneIds: [],
    });
    const onOpenSource = vi.fn();
    const canOpenSource = (a: ExtractedAction) => a.id === "radar-tur";
    const props = {
      circadian,
      upcomingWeekActions: [withSource, noSource],
      onOpenSource,
      canOpenSource,
    };

    const html = renderToString(h(OverblikCircadianHeader, props));
    expect(html).toContain("Ugens radar");
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Skovtur i Dyrehaven");

    const openHtml = renderToString(
      h(OverblikCircadianHeader, { ...props, defaultOpen: true }),
    );
    expect((openHtml.match(/aria-haspopup="dialog"/g) ?? []).length).toBe(1);

    await withDom(async (root, mount, clickByText) => {
      await mount(h(OverblikCircadianHeader, props));
      expect(
        walkNodes(root).filter((n) => n.tagName === "BUTTON"),
      ).toHaveLength(1);
      expect(await clickByText("Ugens radar")).toBe(true);
      const buttons = walkNodes(root).filter((n) => n.tagName === "BUTTON");
      expect(buttons).toHaveLength(2);
      expect(buttons[1]?.attrs["aria-haspopup"]).toBe("dialog");
      expect(await clickByText("Skovtur i Dyrehaven")).toBe(true);
      expect(await clickByText("Klassekasse")).toBe(false);
      expect(onOpenSource).toHaveBeenCalledWith(withSource);
    });
  });

  it("wires SchoolHighlightsStrip, OverblikHeroCard preview rows & OverblikTab highlight taps without checkboxes", async () => {
    const ugeHl: SchoolDayHighlight = {
      id: "hl-uge",
      date: TOMORROW,
      child: "Sofie",
      title: "Julemorgensang m. 0. klasser",
      source: "ugeplan",
      ugeplanId: "uge-sofie-49",
      quote: "Tirsdag: julemorgensang med de andre 0. klasser.",
    };
    const skemaHl: SchoolDayHighlight = {
      id: "hl-skema",
      date: FRIDAY,
      child: "Sofie",
      title: "Teater i multisalen",
      source: "skema",
    };

    for (const variant of ["hero", "week"] as const) {
      expect(
        renderToString(
          h(SchoolHighlightsStrip, { highlights: [ugeHl], variant }),
        ),
      ).not.toContain("<button");
      const html = renderToString(
        h(SchoolHighlightsStrip, {
          highlights: [ugeHl, skemaHl],
          variant,
          onOpenHighlight: noop,
        }),
      );
      expect(html).toContain("<button");
      expect(html).not.toContain('type="checkbox"');
      expect(html).not.toContain("Pakket");
      expect(html).not.toContain("Udført");
    }

    const heroAct = mkAct({
      id: "hero-1",
      title: "Tur til Planetariet",
      date: TOMORROW,
      type: "tur",
    });
    const [onOpenActionSource, onOpenHighlight, onTabHighlight] = [
      vi.fn(),
      vi.fn(),
      vi.fn(),
    ];

    await withDom(async (_root, mount, clickByText) => {
      await mount(
        h(OverblikHeroCard, {
          todayIso: TODAY,
          showTomorrow: true,
          pendingActions: [heroAct],
          doneCount: 0,
          presence: [],
          schoolHighlights: [ugeHl],
          onOpenActionSource,
          canOpenActionSource: () => true,
          onOpenHighlight,
        }),
      );
      expect(await clickByText("Tur til Planetariet")).toBe(true);
      expect(await clickByText("Julemorgensang")).toBe(true);
      expect(onOpenActionSource).toHaveBeenCalledWith(heroAct);
      expect(onOpenHighlight).toHaveBeenCalledWith(ugeHl);

      await mount(
        h(OverblikTab, {
          todayIso: TODAY,
          now: "2026-11-30T19:00:00+01:00",
          actions: [heroAct],
          checkedIds: [],
          presence: [],
          ugeplaner: [SOFIE_UGE],
          lessons: [
            { child: "Sofie", date: FRIDAY, subject: "Teater i multisalen" },
          ],
          lunchMenus: [],
          selectedChild: "Sofie",
          showTomorrow: true,
          copiedBox: null,
          onToggleChecked: noop,
          onCopyMobilePay: noop,
          onOpenUrl: noop,
          onOpenIntake: noop,
          onOpenActionSource: noop,
          onOpenHighlight: onTabHighlight,
        }),
      );
      expect(await clickByText("Julemorgensang m. 0. klasser")).toBe(true);
      expect(await clickByText("Teater i multisalen")).toBe(true);
      expect(onTabHighlight).toHaveBeenCalledTimes(2);
    });
  });
});
