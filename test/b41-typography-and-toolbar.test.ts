import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, options, render } from "preact";
import { renderToString as rs } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { BottomDockNav } from "../src/components/BottomDockNav.tsx";
import {
  DoneActionsAccordion,
  DoneAndMenusBar,
} from "../src/components/OverblikSuppressedAndMenus.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { TopHeader } from "../src/components/TopHeader.tsx";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-30";
const DEMO = buildDemoState(TODAY);
const [D0, M0, U0] = [DEMO.actions[0], DEMO.lunchMenus[0], DEMO.ugeplaner[0]];
const noop = () => undefined;
const MENUS = M0 ? [M0, { ...M0, postId: "m2", title: "Mad" }] : [];
const HW_TXT =
  "2026-12-01 · Dansk\nLektier til kommende uge:\nTirsdag: Læsebogen: “Stjerner” s. 12-14";
const HW = U0 ? [{ ...U0, plainText: HW_TXT }] : [];
const tabProps = {
  todayIso: TODAY,
  now: `${TODAY}T19:00:00+01:00`,
  actions: DEMO.actions,
  checkedIds: D0 ? [D0.id] : [],
  presence: DEMO.presence,
  ugeplaner: HW,
  lunchMenus: MENUS,
  selectedChild: "ALL",
  showTomorrow: true,
  copiedBox: null,
  noiseProfile: {
    dismissedIds: DEMO.actions[1] ? [DEMO.actions[1].id] : [],
    flagEvents: [],
    learnedRules: [],
  },
  onToggleChecked: noop,
  onCopyMobilePay: noop,
  onOpenUrl: noop,
  onOpenIntake: noop,
};
const ROW_RE =
  /<div class="no-scrollbar flex flex-nowrap items-center gap-1\.5 overflow-x-auto">[\s\S]*?<\/div>/;

describe("Build 41-42 toolbar alignment, 2-row Overblik & mobile typography scale", () => {
  it("aligns homework, shared tasks, done summary, and Menuplaner in one non-wrapping DoneAndMenusBar row and toggles live", async () => {
    expect(
      rs(
        h(DoneAndMenusBar, { done: [], lunchMenus: [], onToggleChecked: noop }),
      ),
    ).toBe("");
    if (D0)
      expect(
        rs(h(DoneActionsAccordion, { done: [D0], onToggleChecked: noop })),
      ).toContain("1 ");
    const row =
      rs(
        h(DoneAndMenusBar, {
          done: D0 ? [D0] : [],
          lunchMenus: MENUS,
          showHomework: true,
          matchingHomeworkCount: 2,
          unassignedCount: 3,
          showSharedOnChild: false,
          onToggleSharedOnChild: vi.fn(),
          onToggleHomework: vi.fn(),
          onToggleChecked: noop,
        }),
      ).match(ROW_RE)?.[0] ?? "";
    for (const t of "Lektier (2) ✓|Fælles (3)|ml-auto|Menuplaner (2)".split(
      "|",
    ))
      expect(row).toContain(t);

    const g = globalThis as Record<string, unknown>;
    const [d0, w0, r0] = [g.document, g.window, options.requestAnimationFrame];
    class N {
      nodeType: number;
      parentNode: N | null = null;
      childNodes: N[] = [];
      style: Record<string, string> = {};
      onclick = null;
      on: Record<string, Array<(e: unknown) => void>> = {};
      constructor(
        public tagName?: string,
        public data?: string,
      ) {
        this.nodeType = data === undefined ? 1 : 3;
      }
      setAttribute = noop;
      removeAttribute = noop;
      removeEventListener = noop;
      addEventListener(k: string, f: (e: unknown) => void) {
        this.on[k] = [...(this.on[k] ?? []), f];
      }
      insertBefore(c: N, r?: N | null) {
        c.parentNode = this;
        const i = r ? this.childNodes.indexOf(r) : -1;
        this.childNodes.splice(i >= 0 ? i : 999, 0, c);
        return c;
      }
      removeChild(c: N) {
        this.childNodes = this.childNodes.filter((x) => x !== c);
        return c;
      }
      txt(): string {
        return this.data ?? this.childNodes.map((c) => c.txt()).join("");
      }
    }
    const el = (t: string) => new N(t.toUpperCase());
    g.document = {
      createElement: el,
      createElementNS: (_: string, t: string) => el(t),
      createTextNode: (d: string) => new N(undefined, d),
    };
    g.window = { addEventListener: noop, removeEventListener: noop };
    options.requestAnimationFrame = queueMicrotask;
    const root = new N("DIV");
    const tick = () => new Promise((r) => setTimeout(r, 15));
    try {
      render(h(OverblikTab, tabProps), root as unknown as Element);
      await tick();
      expect(root.txt()).toContain("Lektier (1) ✓");
      const walk = (n: N): N[] => [n, ...n.childNodes.flatMap(walk)];
      const tog = async (yes: boolean) => {
        const b = walk(root).find(
          (x) => x.tagName === "BUTTON" && x.txt().includes("Lektier (1)"),
        );
        b?.on.click?.[0]?.call(b, { type: "click" });
        await tick();
        expect(root.txt().includes("Lektier (1) ✓")).toBe(yes);
      };
      await tog(false);
      await tog(true);
    } finally {
      render(null, root as unknown as Element);
      Object.assign(g, { document: d0, window: w0 });
      options.requestAnimationFrame =
        r0 as typeof options.requestAnimationFrame;
    }
  });

  it("bumps mobile typography scale across Overblik, cards, header, and dock while enforcing line caps", () => {
    const radar = rs(h(OverblikTab, tabProps));
    const all = rs(h(OverblikTab, { ...tabProps, defaultShowAll: true }));
    const hdr = rs(
      h(TopHeader, {
        mode: "demo",
        session: DEMO.session,
        syncing: false,
        childrenList: DEMO.children,
        selectedChild: "ALL",
        showTomorrow: false,
        isDark: false,
        todayIso: TODAY,
        onSelectChild: noop,
        onToggleTomorrow: noop,
        onSyncNow: noop,
        onToggleTheme: noop,
      }),
    );
    const dock = rs(
      h(BottomDockNav, {
        activeTab: "overblik",
        onSelectTab: noop,
        onClearAulaFocus: noop,
      }),
    );
    const tabRow = radar.match(ROW_RE)?.[0] ?? "";
    expect(tabRow).toContain("Lektier (1)");
    expect(tabRow).toContain("Menuplaner (2)");
    expect(radar.match(/Lektier \(1\)/g)).toHaveLength(1);
    for (const tok of "Ugens radar|Alle (|Taske (|Opgaver (|Info (".split("|"))
      expect(radar).toContain(tok);
    expect(radar).not.toMatch(/Vis alle|Hele overblikket/);
    expect(all).toContain("Taske (");
    expect(all).not.toMatch(/paper-card[^>]*>[\s\S]{0,180}Hele overblikket/);
    for (const [html, toks] of [
      [
        radar,
        "text-[13px] text-[23.5px] text-[14.5px] py-1.5 text-[15px] px-3.5 text-[13.5px] text-[16px] min-h-[44px] text-xs",
      ],
      [all, "min-h-[36px] px-3 text-[13px] text-[15.5px] flex-nowrap text-xs"],
      [hdr, "min-h-[36px] text-[13.5px] text-[12.5px]"],
      [dock, "text-[11.5px]"],
    ] as const)
      for (const t of toks.split(" ")) expect(html).toContain(t);
    const caps =
      "components/OverblikTab.tsx:395 components/OverblikSuppressedAndMenus.tsx:375 components/OverblikLunchMenus.tsx:120 components/OverblikHeroCard.tsx:315 components/OverblikCircadianHeader.tsx:375 components/OverblikWeekGroups.tsx:400 components/ActionCard.tsx:398 components/TopHeader.tsx:400 components/BottomDockNav.tsx:100 ../test/b41-typography-and-toolbar.test.ts:210";
    for (const r of caps.split(" ")) {
      const [rel = "", max = "400"] = r.split(":");
      expect(
        readFileSync(resolve(ROOT, "src", rel), "utf8").split("\n").length,
        rel,
      ).toBeLessThan(Number(max));
    }
  });
});
