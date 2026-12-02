import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { OverblikFloatingActions } from "../src/components/OverblikFloatingActions.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MENU_LABELS =
  "Vis ordret kildecitat|Vis hele kildebeskeden|Støj|Forkert barn|Forkert dato|Rapportér".split(
    "|",
  );
const OWNED_FILES =
  "OverblikHeroCard.tsx ActionCard.tsx ActionCardMenu.tsx OverblikFloatingActions.tsx OverblikTab.tsx OverblikCircadianHeader.tsx OverblikWeekGroups.tsx OverblikSuppressedAndMenus.tsx OverblikLunchMenus.tsx SchoolHighlightsStrip.tsx".split(
    " ",
  );

const DEMO = buildDemoState("2026-11-30");
const BASE_ACT = DEMO.actions[0] as ExtractedAction;
const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  ...BASE_ACT,
  child: "Emil",
  date: "2026-12-02",
  deadline: null,
  type: "husk",
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: over.title,
  smsRsvpHref: null,
  ...over,
});

describe("3B Papir & Ler Overblik UI, 3-tier CTAs, ActionCardMenu & FAB", () => {
  const handlers = {
    copiedBox: null,
    onCheck: vi.fn(),
    onCopyMobilePay: vi.fn(),
    onOpenUrl: vi.fn(),
    onOpenSource: vi.fn(),
    onQuickFlag: vi.fn(),
    onReport: vi.fn(),
  };
  const renderCard = (action: ExtractedAction, defaultMenuOpen = false) =>
    renderToString(h(ActionCard, { action, defaultMenuOpen, ...handlers }));

  it("renders 3B matte paper ActionCard with 3-tier CTAs and ochre/ok inline pills", () => {
    const urgentHtml = renderCard(
      mkAct({
        id: "a1",
        child: "Freja",
        title: "Ekstra madpakke",
        date: "2026-12-03",
        deadline: "2026-12-02",
      }),
    );
    for (const tok of [
      "paper-card rounded-[20px] border border-hairline bg-card p-3.5",
      "var(--child-2)",
      "bg-clay-tint text-clay-ink",
      "bg-pine text-pine-ink",
      "min-h-[44px]",
    ]) {
      expect(urgentHtml).toContain(tok);
    }

    const routineHtml = renderCard(
      mkAct({ id: "a2", title: "Husk idrætstøj" }),
    );
    expect(routineHtml).toContain("var(--child-1)");
    expect(routineHtml).toContain(
      "border border-pine-border bg-pine-soft text-pine-soft-ink",
    );

    const payHtml = renderCard(
      mkAct({
        id: "a3",
        type: "betaling",
        title: "Klassekasse · 200 kr.",
        mobilePayBox: "1234AB",
        amountDkk: 200,
        smsRsvpHref: "sms:12345678",
        rsvpPhone: "12345678",
      }),
    );
    for (const cls of [
      "border border-hairline bg-tinted text-ink",
      "bg-ochre-tint",
      "text-ochre-ink",
      "bg-ok-tint",
      "text-ok-ink",
    ]) {
      expect(payHtml).toContain(cls);
    }
  });

  it("hides secondary source/flag controls behind ⋯ menu by default and exposes all 6 when open", () => {
    const act = mkAct({
      id: "m1",
      title: "Guf til fællesbord",
      quote: "Medbring guf.",
    });
    const closedHtml = renderCard(act, false);
    expect(closedHtml).toContain('aria-label="Flere handlinger"');
    expect(closedHtml).toContain('aria-expanded="false"');
    for (const label of MENU_LABELS) expect(closedHtml).not.toContain(label);

    const openHtml = renderCard(act, true);
    expect(openHtml).toContain('aria-expanded="true"');
    for (const label of MENU_LABELS) expect(openHtml).toContain(label);
  });

  it("renders matte Hero card with mixed-case eyebrow, Lora headline, progress bar, micro-pills & presence dots", () => {
    const html = renderToString(
      h(OverblikHeroCard, {
        todayIso: "2026-11-30",
        showTomorrow: true,
        pendingActions: [mkAct({ id: "p1", title: "Ekstra madpakke" })],
        doneCount: 2,
        doneActions: [
          mkAct({ id: "d1", title: "Vinkelmåler" }),
          mkAct({ id: "d2", title: "Læsebog" }),
        ],
        presence: DEMO.presence,
      }),
    );
    for (const token of [
      "hero-surface rounded-[22px] p-4",
      "Forbered i morgen · Tirsdag",
      "font-display text-[23.5px] font-medium",
      "h-[4.5px]",
      "Vinkelmåler",
      "Læsebog",
      "hero-chip",
      "var(--child-1)",
      "var(--child-2)",
    ]) {
      expect(html).toContain(token);
    }

    const dayHtml = renderToString(
      h(OverblikHeroCard, {
        todayIso: "2026-11-30",
        showTomorrow: false,
        pendingActions: [],
        doneCount: 0,
        presence: [],
      }),
    );
    expect(dayHtml).toContain("Dagens overblik");
  });

  it("renders 3B Scan seddel FAB at bottom-[84px] right-4 and has zero legacy palette leaks in owned components", () => {
    const fabHtml = renderToString(
      h(OverblikFloatingActions, {
        compact: false,
        onOpenIntake: vi.fn(),
        onOpenMissedReport: vi.fn(),
      }),
    );
    for (const token of [
      "right-4 bottom-[84px]",
      "bg-brand",
      "text-brand-ink",
      "scan-fab-shadow",
      "border-hairline bg-card/95",
    ]) {
      expect(fabHtml).toContain(token);
    }

    for (const file of OWNED_FILES) {
      const src = readFileSync(
        resolve(MOBILE_ROOT, "src/components", file),
        "utf8",
      );
      expect(src, file).not.toMatch(
        /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/,
      );
    }
  });
});
