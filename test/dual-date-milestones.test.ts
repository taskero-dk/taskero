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
  resolveMilestoneCompletionKind,
} from "../src/aula/action-milestones.ts";
import { buildCalendarSlimEvents } from "../src/aula/calendar-events-model.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { recordNoiseFlag } from "../src/aula/noise-learning.ts";
import { syncWidgetAndNotifications } from "../src/aula/sync-helpers.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function makeJulehygge(over: Partial<ExtractedAction> = {}): ExtractedAction {
  return {
    id: "julehygge-2a",
    child: "Freja",
    source: "photo",
    date: "2026-12-09",
    deadline: "2026-12-04",
    type: "husk",
    title: "Julehygge for 2.a – medbring egen skål og ske",
    timePlace: "17.15-19.00, Bevægelsesrummet",
    rsvpPhone: "12345678",
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote:
      "Alle bedes medbringe deres egen skål og ske. SU. senest fredag 4/12 til Lærke på 12345678.",
    prepLeadDays: 1,
    smsRsvpHref: "sms:12345678?body=SU",
    ...over,
  };
}

const noop = () => undefined;

function baseOverblikProps(
  actions: ExtractedAction[],
  checkedIds: string[],
  over: Partial<Parameters<typeof OverblikTab>[0]> = {},
): Parameters<typeof OverblikTab>[0] {
  return {
    todayIso: "2026-12-04",
    now: "2026-12-04T09:00:00+01:00",
    actions,
    checkedIds,
    presence: [],
    lunchMenus: [],
    selectedChild: "ALL",
    showTomorrow: false,
    copiedBox: null,
    onToggleChecked: noop,
    onCopyMobilePay: noop,
    onOpenUrl: noop,
    onOpenIntake: noop,
    ...over,
  };
}

describe("Dual-date milestone projection (S.U. deadline day + event day)", () => {
  it("renders both Friday S.U. (4/12) and Wednesday event (9/12) in OverblikTab with independent CTAs", () => {
    const julehygge = makeJulehygge();
    const html = renderToString(
      h(OverblikTab, baseOverblikProps([julehygge], [])),
    );

    expect(html).toContain("Denne uge · Uge 49");
    expect(html).toContain("Fredag · 4/12");
    expect(html).toContain("S.U. senest 4/12");
    expect(html).toContain("Afholdes 9/12 · 17.15-19.00, Bevægelsesrummet");
    expect(html).toContain("Åbn SMS-svar (12345678)");
    expect(html).toContain("Udført");
    expect(html).toContain("Opgaver (1)");

    expect(html).toContain("Næste uge · Uge 50");
    expect(html).toContain("Onsdag · 9/12");
    expect(html).toContain("17.15-19.00, Bevægelsesrummet");
    expect(html).toContain("Pakket");
    expect(html).toContain("Taske (1)");

    expect(html.indexOf("Fredag · 4/12")).toBeLessThan(
      html.indexOf("Onsdag · 9/12"),
    );

    const expanded = expandDualDateMilestones([julehygge], "2026-12-04");
    expect(expanded.map((a) => resolveMilestoneCompletionKind(a))).toEqual([
      "udfoert",
      "pakket",
    ]);
  });

  it("checks off only S.U. deadline while keeping Wednesday packing event pending in Overblik, Kalender, and notifications", async () => {
    const julehygge = makeJulehygge();
    const deadlineId = `${julehygge.id}${DEADLINE_MILESTONE_SUFFIX}`;

    const afterSuHtml = renderToString(
      h(OverblikTab, baseOverblikProps([julehygge], [deadlineId])),
    );
    expect(afterSuHtml).toContain("S.U.: Julehygge for 2.a");
    expect(afterSuHtml).toContain("1 udført");
    expect(afterSuHtml).not.toContain("Fredag · 4/12");
    expect(afterSuHtml).not.toContain("S.U. senest 4/12");
    expect(afterSuHtml).toContain("Onsdag · 9/12");
    expect(afterSuHtml).toContain("Pakket");
    expect(afterSuHtml).toContain("Alle (1)");
    expect(afterSuHtml).toContain("Taske (1)");

    const slimEvents = buildCalendarSlimEvents({
      actions: [julehygge],
      checkedActionIds: [deadlineId],
      selectedChild: "ALL",
    });
    expect(slimEvents.map((e) => `${e.id}@${e.dateIso}:${e.checked}`)).toEqual([
      `act:${julehygge.id}:deadline@2026-12-04:true`,
      `act:${julehygge.id}:event@2026-12-09:false`,
    ]);

    const { bridge, notifications, widgetPayloads } = createFakeAulaBridge();
    const demo = buildDemoState("2026-12-08");
    await syncWidgetAndNotifications(
      {
        ...demo,
        actions: [julehygge],
        checkedActionIds: [deadlineId],
        notifiedActionKeys: [],
      },
      bridge,
      "2026-12-08",
      true,
    );
    expect(notifications).toHaveLength(1);
    expect(notifications[0]?.title).toBe("🎒 Forbered til i morgen (Freja)");
    expect(notifications[0]?.body).toContain("medbring egen skål og ske");
    expect(widgetPayloads.at(-1)?.items[0]?.id).toBe(julehygge.id);
  });

  it("supports legacy base-ID completion, preserves overdue S.U. controls after 4/12, and splits same-week dual dates", () => {
    const julehygge = makeJulehygge();
    const legacyDoneHtml = renderToString(
      h(OverblikTab, baseOverblikProps([julehygge], [julehygge.id])),
    );
    expect(legacyDoneHtml).not.toContain("Fredag · 4/12");
    expect(legacyDoneHtml).not.toContain("Onsdag · 9/12");
    expect(legacyDoneHtml).toContain("1 pakket");
    expect(legacyDoneHtml).not.toContain("2 pakket");

    const postDeadlineHtml = renderToString(
      h(
        OverblikTab,
        baseOverblikProps([julehygge], [], {
          todayIso: "2026-12-05",
          now: "2026-12-05T10:00:00+01:00",
        }),
      ),
    );
    expect(postDeadlineHtml).not.toContain("Fredag · 4/12");
    expect(postDeadlineHtml).not.toContain("S.U. senest 4/12");
    expect(postDeadlineHtml).toContain("Næste uge · Uge 50");
    expect(postDeadlineHtml).toContain("Onsdag · 9/12");
    expect(postDeadlineHtml).toContain("S.U. var d. 4/12");
    expect(postDeadlineHtml).toContain("Svaret ✓");
    expect(postDeadlineHtml).not.toContain("Frist overskredet");
    expect(postDeadlineHtml).toContain("Åbn SMS-svar (12345678)");
    expect(postDeadlineHtml).toContain("Pakket");

    const postDeadlineCheckedSuHtml = renderToString(
      h(
        OverblikTab,
        baseOverblikProps(
          [julehygge],
          [`${julehygge.id}${DEADLINE_MILESTONE_SUFFIX}`],
          {
            todayIso: "2026-12-05",
            now: "2026-12-05T10:00:00+01:00",
          },
        ),
      ),
    );
    expect(postDeadlineCheckedSuHtml).not.toContain("S.U. var");
    expect(postDeadlineCheckedSuHtml).not.toContain("Frist overskredet");
    expect(postDeadlineCheckedSuHtml).not.toContain("Åbn SMS-svar");
    expect(postDeadlineCheckedSuHtml).toContain("Pakket");

    const evePrepHtml = renderToString(
      h(
        OverblikTab,
        baseOverblikProps([julehygge], [], {
          todayIso: "2026-12-08",
          now: "2026-12-08T19:00:00+01:00",
          showTomorrow: true,
        }),
      ),
    );
    expect(evePrepHtml).toContain("Forbered i morgen · Onsdag");
    expect(evePrepHtml).toContain("1 vigtig til i morgen");
    expect(evePrepHtml).not.toContain("S.U. var");
    expect(evePrepHtml).not.toContain("Frist overskredet");
    expect(evePrepHtml).toContain(
      "Julehygge for 2.a – medbring egen skål og ske",
    );

    const sameWeek = makeJulehygge({
      id: "same-week-1",
      deadline: "2026-12-04",
      date: "2026-12-06",
    });
    const sameWeekHtml = renderToString(
      h(OverblikTab, baseOverblikProps([sameWeek], [])),
    );
    expect(sameWeekHtml).toContain("Fredag · 4/12");
    expect(sameWeekHtml).toContain("Søndag · 6/12");
    expect(sameWeekHtml).toContain("S.U. senest 4/12");
  });

  it("unwraps action callbacks (openSource, report, noise) and meets file/style gates", async () => {
    const julehygge = makeJulehygge();
    const openSrc = vi.fn((_a: ExtractedAction) => undefined);
    const canSrc = vi.fn((_a: ExtractedAction) => true);
    const onReport = vi.fn();
    const onQuickFlag = vi.fn();

    const g = globalThis as Record<string, unknown>;
    const [pd, pw, pr] = [g.document, g.window, options.requestAnimationFrame];
    type Listener = (e: unknown) => void;
    class DomNode {
      nodeType = 1;
      onclick = null;
      style: Record<string, string> = {};
      parentNode?: DomNode;
      childNodes: DomNode[] = [];
      on: Record<string, Listener[]> = {};
      constructor(
        public tagName = "",
        public data?: string,
      ) {
        if (data !== undefined) this.nodeType = 3;
      }
      attrs: Record<string, string> = {};
      setAttribute = (k: string, v: string) => {
        this.attrs[k] = String(v);
      };
      removeAttribute = (k: string) => {
        delete this.attrs[k];
      };
      removeEventListener = noop;
      insertBefore(c: DomNode, r?: DomNode | null) {
        c.parentNode?.removeChild(c);
        c.parentNode = this;
        this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
        return c;
      }
      removeChild(c: DomNode) {
        this.childNodes = this.childNodes.filter((x) => x !== c);
        return c;
      }
      addEventListener(t: string, f: Listener) {
        this.on[t] = [...(this.on[t] ?? []), f];
      }
    }
    const textOf = (n: DomNode): string =>
      n.data ?? n.childNodes.map(textOf).join("");
    const walk = (n: DomNode): DomNode[] => [n, ...n.childNodes.flatMap(walk)];

    g.document = {
      createElement: (t: string) => new DomNode(t.toUpperCase()),
      createElementNS: (_: string, t: string) => new DomNode(t.toUpperCase()),
      createTextNode: (d: string) => new DomNode("", d),
    };
    g.window = { addEventListener: noop, removeEventListener: noop };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const root = new DomNode("DIV");
    try {
      render(
        h(OverblikTab, {
          ...baseOverblikProps([julehygge], []),
          onOpenActionSource: openSrc,
          canOpenActionSource: canSrc,
          onReportAction: onReport,
          onQuickFlagAction: onQuickFlag,
        }),
        root as unknown as Element,
      );
      await new Promise((r) => setTimeout(r, 15));
      const srcBtn = walk(root).find(
        (n) => n.tagName === "BUTTON" && textOf(n).includes("Afholdes 9/12"),
      );
      expect(srcBtn).toBeTruthy();
      for (const f of srcBtn?.on.click ?? []) {
        f.call(srcBtn, { type: "click", target: srcBtn });
      }
      expect(openSrc).toHaveBeenCalledWith(julehygge);
      expect(canSrc.mock.calls.every(([a]) => a === julehygge)).toBe(true);

      const clickText = async (needle: string) => {
        const hit = walk(root).find(
          (n) =>
            n.tagName === "BUTTON" &&
            (textOf(n).includes(needle) ||
              n.attrs["aria-label"]?.includes(needle)),
        );
        if (!hit) return false;
        for (const f of hit.on.click ?? []) {
          f.call(hit, { type: "click", target: hit });
        }
        await new Promise((r) => setTimeout(r, 15));
        return true;
      };
      expect(await clickText("Flere handlinger")).toBe(true);
      expect(await clickText("Forkert dato")).toBe(true);
      expect(onReport).toHaveBeenCalledWith(julehygge, "wrong_date");
      expect(await clickText("Støj")).toBe(true);
      expect(onQuickFlag).toHaveBeenCalledWith(julehygge, "noise");
      const suCardHtml = renderToString(
        h(ActionCard, {
          action: expandDualDateMilestones(
            [julehygge],
            "2026-12-04",
          )[0] as ExtractedAction,
          copiedBox: null,
          defaultMenuOpen: true,
          onCheck: noop,
          onCopyMobilePay: noop,
          onOpenUrl: noop,
          onOpenSource: openSrc,
        }),
      );
      expect(suCardHtml).toContain("Vis hele kildebeskeden");
    } finally {
      render(null, root as unknown as Element);
      await new Promise((r) => setTimeout(r, 15));
      Object.assign(g, { document: pd, window: pw });
      options.requestAnimationFrame = pr;
    }

    const { nextProfile } = recordNoiseFlag(undefined, julehygge, "2026-12-04");
    const suppressedHtml = renderToString(
      h(
        OverblikTab,
        baseOverblikProps([julehygge], [], { noiseProfile: nextProfile }),
      ),
    );
    expect(suppressedHtml).not.toContain("Fredag · 4/12");
    expect(suppressedHtml).not.toContain("Onsdag · 9/12");
    expect(suppressedHtml).toContain("Skjult af dit støjfilter (1)");

    const src = readFileSync(
      resolve(MOBILE_ROOT, "src/aula/action-milestones.ts"),
      "utf8",
    );
    expect(src.split("\n").length).toBeLessThan(400);
    expect(src).not.toMatch(
      /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/,
    );
    expect(src.toLowerCase()).not.toMatch(
      /rolig|hjælp os forbedre|assistent|støtter aula|hvis du stadig driller/,
    );
  });
});
