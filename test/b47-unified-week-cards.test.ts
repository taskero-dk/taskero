import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import type { ActionCardRenderOptions } from "../src/components/action-card-meta.ts";
import { OverblikWeekGroups } from "../src/components/OverblikWeekGroups.tsx";
import {
  formatFullWeekdayAndShortDate,
  groupWeekItemsByDay,
} from "../src/components/week-grouping.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-06";
const BASE_ACTION = buildDemoState(TODAY).actions[0] as ExtractedAction;

const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  ...BASE_ACTION,
  child: "Emil",
  date: "2026-12-07",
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

const cardHandlers = {
  copiedBox: null,
  onCheck: vi.fn(),
  onCopyMobilePay: vi.fn(),
  onOpenUrl: vi.fn(),
};

describe("Build 47 Variant B unified pine week cards", () => {
  it("groups sorted week actions by chronological day, uses earlier deadline when todayIso provided, and omits label for no-date", () => {
    expect(formatFullWeekdayAndShortDate("2026-12-07")).toBe("Mandag · 7/12");
    expect(formatFullWeekdayAndShortDate("2026-12-09")).toBe("Onsdag · 9/12");

    const mon1 = mkAct({
      id: "m1",
      date: "2026-12-07",
      title: "Ændring i skema",
      type: "aendring",
    });
    const mon2 = mkAct({
      id: "m2",
      date: "2026-12-07",
      title: "Husk svømmetøj",
    });
    const rsvp = mkAct({
      id: "r1",
      date: "2026-12-19",
      deadline: "2026-12-09",
      type: "foedselsdag",
      title: "Fødselsdag – Mikkel",
    });
    const noDate = mkAct({
      id: "nd1",
      date: null,
      deadline: null,
      title: "Klassekasse",
      type: "betaling",
    });

    const days = groupWeekItemsByDay([mon1, mon2, rsvp], TODAY);
    expect(
      days.map((d) => ({
        date: d.date,
        dayLabel: d.dayLabel,
        ids: d.items.map((a) => a.id),
      })),
    ).toEqual([
      { date: "2026-12-07", dayLabel: "Mandag · 7/12", ids: ["m1", "m2"] },
      { date: "2026-12-09", dayLabel: "Onsdag · 9/12", ids: ["r1"] },
    ]);

    const noDateDays = groupWeekItemsByDay([noDate], TODAY);
    expect(noDateDays).toEqual([
      { date: null, dayLabel: null, items: [noDate] },
    ]);
  });

  it("renders unified Variant B pine card with day dividers, embedded flat ActionCard rows, and integrated highlights footer", () => {
    const mon1 = mkAct({
      id: "a-mon-1",
      date: "2026-12-07",
      type: "husk",
      title: "Husk svømmetøj",
    });
    const mon2 = mkAct({
      id: "a-mon-2",
      date: "2026-12-07",
      type: "tur",
      title: "Skovtur med klassen",
    });
    const wedRsvp = mkAct({
      id: "a-wed-rsvp",
      child: "Freja",
      date: "2026-12-19",
      deadline: "2026-12-09",
      type: "foedselsdag",
      rsvpPhone: "12345678",
      title: "Fødselsdag – Mikkel",
    });

    const friBday = mkAct({
      id: "a-fri-bday",
      child: "Freja",
      date: "2026-12-11",
      deadline: null,
      type: "foedselsdag",
      title: "Klassefødselsdag",
    });

    const renderCard = (
      action: ExtractedAction,
      opts?: ActionCardRenderOptions,
    ) =>
      h(ActionCard, {
        key: action.id,
        action,
        embedded: opts?.embedded,
        hideDateInPill: opts?.hideDateInPill,
        ...cardHandlers,
      });

    const html = renderToString(
      h(OverblikWeekGroups, {
        todayIso: TODAY,
        groups: [
          {
            key: "2026-W50",
            label: "Næste uge · Uge 50",
            rangeLabel: "7/12 – 13/12",
            defaultCollapsed: false,
            items: [mon1, mon2, wedRsvp, friBday],
          },
          {
            key: "2026-W51",
            label: "Uge 51",
            rangeLabel: "14/12 – 20/12",
            defaultCollapsed: true,
            items: [mon1],
          },
          {
            key: "no-date",
            label: "Uden fast dato",
            rangeLabel: null,
            defaultCollapsed: false,
            items: [
              mkAct({
                id: "nd-1",
                date: null,
                deadline: null,
                title: "Opdater kontaktoplysninger",
              }),
            ],
          },
        ],
        highlightsByWeek: new Map([
          [
            "2026-W50",
            [
              {
                id: "hl-1",
                date: "2026-12-11",
                child: "Emil",
                title: "Luciaoptog i festsalen",
                source: "ugeplan" as const,
                ugeplanId: "uge-1",
              },
            ],
          ],
        ]),
        collapsedWeeks: {},
        onToggleWeek: vi.fn(),
        onOpenHighlight: vi.fn(),
        renderCard,
      }),
    );

    expect(html).toContain(
      "paper-card overflow-hidden rounded-[20px] border border-hairline bg-card",
    );
    expect(html).toContain("bg-pine px-3.5 py-3 text-left text-pine-ink");
    expect(html).toContain("bg-pine-ink/15");
    expect(html).toContain("Mandag · 7/12");
    expect(html).toContain("Onsdag · 9/12");
    expect(html).toContain("border-t border-hairline/60");
    expect(html).toContain("border-t border-hairline");
    expect(html).toContain("border-t border-hairline bg-tinted px-3.5 py-2.5");
    expect(html).toContain("Luciaoptog i festsalen");
    expect(html).not.toContain('type="checkbox"');

    // Embedded rows omit outer rounded card shell and redundant date-only pill, keeping semantic/deadline pills.
    expect(html).not.toContain(">7/12</span>");
    expect(html).not.toContain("Tur · 7/12");
    expect(html).toContain(">Tur</span>");
    expect(html).not.toContain("Fødselsdag · 11/12");
    expect(html).toContain(">Fødselsdag</span>");
    expect(html).toContain("S.U. senest 9/12");
    expect(html).toContain("Afholdes 19/12");

    // Daycare empty-items week: header bottom border + embedded highlight without redundant top divider.
    const daycareHtml = renderToString(
      h(OverblikWeekGroups, {
        groups: [
          {
            key: "2026-W50",
            label: "Næste uge · Uge 50",
            rangeLabel: "7/12 – 13/12",
            defaultCollapsed: false,
            items: [],
          },
        ],
        highlightsByWeek: new Map([
          [
            "2026-W50",
            [
              {
                id: "hl-dc",
                date: "2026-12-08",
                child: "Mille",
                title: "Julehygge på stuen",
                source: "ugeplan" as const,
              },
            ],
          ],
        ]),
        collapsedWeeks: {},
        onToggleWeek: vi.fn(),
        isDaycareOnly: true,
        renderCard,
      }),
    );
    expect(daycareHtml).toContain("1 i institutionen");
    expect(daycareHtml).toContain("I institutionen");
    expect(daycareHtml).not.toContain("border-t border-hairline bg-tinted");

    // Standalone default ActionCard remains unchanged (paper-card + date in accent pill + tinted child badge).
    const standaloneHtml = renderToString(
      h(ActionCard, { action: mon2, ...cardHandlers }),
    );
    expect(standaloneHtml).toContain(
      "paper-card rounded-[20px] border border-hairline bg-card p-3.5",
    );
    expect(standaloneHtml).toContain("Tur · 7/12");
    expect(standaloneHtml).toContain("rounded-[7px] bg-tinted px-2 py-[2.5px]");
  });

  it("keeps S.U. senest / Frist deadline pills when embedded hideDateInPill is enabled", () => {
    const rsvp = mkAct({
      id: "a-rsvp",
      date: "2026-12-19",
      deadline: "2026-12-09",
      type: "foedselsdag",
      rsvpPhone: "12345678",
      title: "Fødselsdag – Mikkel",
    });
    const html = renderToString(
      h(ActionCard, {
        action: rsvp,
        embedded: true,
        hideDateInPill: true,
        ...cardHandlers,
      }),
    );
    expect(html).toContain("px-3.5 py-2.5 text-ink");
    expect(html).not.toContain("paper-card rounded-[20px]");
    expect(html).toContain("S.U. senest 9/12");
    expect(html).toContain("Afholdes 19/12");
    expect(html).toContain("text-xs font-semibold text-ink-muted");
  });

  it("contains zero legacy palette tokens or banned Danish phrases across modified files", () => {
    const files = [
      "src/components/action-card-meta.ts",
      "src/components/ActionCard.tsx",
      "src/components/OverblikWeekGroups.tsx",
      "src/components/SchoolHighlightsStrip.tsx",
      "src/components/week-grouping.ts",
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
      expect(src.split("\n").length, rel).toBeLessThan(400);
      expect(src, rel).not.toMatch(
        /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/,
      );
      expect(src.toLowerCase(), rel).not.toMatch(
        /rolig|hjælp os forbedre|assistent|støtter aula|hvis du stadig driller/,
      );
    }
  });
});
