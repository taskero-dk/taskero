import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-02";
const DEMO = buildDemoState(TODAY);

describe("Build 47 Variant B Pine headers across SFO, Calendar agenda & Ugeplaner", () => {
  it("renders unified Variant B Pine card for SfoWeekCard with active/picked-up contrast and daycare parity", () => {
    const childSchool = DEMO.children[0];
    const basePres = DEMO.presence[0];
    if (!childSchool || !basePres) throw new Error("Missing demo SFO fixtures");
    const childDaycare = {
      ...childSchool,
      id: "dc-1",
      firstName: "Mille",
      name: "Mille Holm",
      institutionName: "Solstrålen Vuggestue",
      institutionCode: "VUG",
      className: "Mariehønestuen",
    };
    const activePres = {
      ...basePres,
      childId: childSchool.id,
      childName: childSchool.firstName,
      statusCode: 7,
      statusLabel: "I SFO",
      location: "Skovbunden",
      isPickedUp: false,
      checkOutTime: null,
      comment: "Husk regntøj",
    };
    const pickedPres = {
      ...activePres,
      childId: childDaycare.id,
      childName: childDaycare.firstName,
      statusCode: 8,
      statusLabel: "Hentet / Gået",
      location: null,
      isPickedUp: true,
      checkOutTime: "15:10",
      comment: null,
    };

    const schoolHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [childSchool],
        presence: [activePres],
        sfoHistory: {
          [childSchool.id]: {
            [TODAY]: [{ time: "07:51", kind: "checkin", label: "Tjekket ind" }],
          },
        },
        selectedChild: "ALL",
      }),
    );
    expect(schoolHtml).toContain(
      "paper-card overflow-hidden rounded-[20px] border border-hairline bg-card",
    );
    expect(schoolHtml).toContain("bg-pine px-3.5 py-3 text-pine-ink");
    expect(schoolHtml).toContain("SFO-ugen · Komme &amp; Gå");
    expect(schoolHtml).toContain("bg-pine-ink text-pine");
    expect(schoolHtml).toContain("border-t border-hairline");
    expect(schoolHtml).toContain(
      "border-t border-hairline bg-tinted px-3.5 py-2.5",
    );

    const daycareHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [childDaycare],
        presence: [pickedPres],
        lessons: [],
        ugeplaner: [],
        hasScopePostsOrThreads: true,
        selectedChild: childDaycare.firstName,
      }),
    );
    expect(daycareHtml).toContain("bg-pine-ink/15 text-pine-ink");
    expect(daycareHtml).toContain("Komme &amp; Gå");
    expect(daycareHtml).not.toMatch(/\bSFO\b/i);
  });

  it("renders CalendarEventsTab agenda in one unified Variant B Pine card with hairline row dividers", () => {
    const baseAct = DEMO.actions[0] as ExtractedAction;
    const html = renderToString(
      h(CalendarEventsTab, {
        todayIso: TODAY,
        selectedChild: "ALL",
        actions: [
          {
            ...baseAct,
            id: "c1",
            date: "2026-12-03",
            deadline: null,
            type: "tur",
            title: "Skovtur",
          },
          {
            ...baseAct,
            id: "c2",
            date: "2026-12-03",
            deadline: null,
            type: "husk",
            title: "Madpakke med",
          },
          {
            ...baseAct,
            id: "c3",
            date: "2026-12-04",
            deadline: null,
            type: "aendring",
            title: "Mødetid flyttet",
          },
        ],
      }),
    );
    expect(html).toContain(
      "paper-card overflow-hidden rounded-[20px] border border-hairline bg-card",
    );
    expect(html).toContain("bg-pine px-3.5 py-3 text-pine-ink");
    expect(html).toContain("Kommende aftaler");
    expect(html).toContain("border-t border-hairline/60");
    expect(html).toContain("border-l-[3.5px] bg-card px-3.5 py-2.5");
    expect(html).not.toContain("border-l-4 bg-card px-3 py-2");
  });

  it("renders AulaChannelsTab Ugeplaner as unified Pine cards with hairline section dividers & search highlights", () => {
    const doc = DEMO.ugeplaner[0];
    if (!doc) throw new Error("Missing demo ugeplan");
    const ugeplaner = [
      {
        ...doc,
        isoWeek: "2026-W49",
        sections: [
          { heading: "Mandag", body: "Dansk og leg." },
          { heading: "Tirsdag", body: "Husk indendørssko." },
        ],
      },
    ];
    const html = renderToString(
      h(AulaChannelsTab, {
        todayIso: TODAY,
        childrenList: DEMO.children,
        presence: DEMO.presence,
        ugeplaner,
        threads: [],
        posts: [],
        lessons: [],
        meetings: [],
        birthdays: [],
        seenKeys: [],
        selectedChild: "ALL",
        activeSubTab: "ugeplaner",
        focusRequest: {
          subTab: "ugeplaner" as const,
          focusKey: `uge:${doc.id}`,
          weekKey: doc.weekKey,
          includeAllInInbox: true,
          includeSharedInInbox: true,
          highlightQuery: "indendørssko",
          seq: 1,
        },
        onMarkSeen: vi.fn(),
        onScanAttachment: vi.fn(async () => {}),
        onOpenUrl: vi.fn(),
        onReportUgeplan: vi.fn(),
      }),
    );
    expect(html).toContain("bg-pine px-3.5 py-3 text-pine-ink");
    expect(html).toContain(`${doc.childName} · 2026-W49`);
    expect(html).toContain("Rapportér");
    expect(html).toContain("border-t border-hairline");
    expect(html).toContain('data-source-highlight="true"');
    expect(html).not.toContain("rounded-xl bg-tinted p-3 text-xs");
  });

  it("enforces strict line caps, zero legacy palette tokens, and clean copy across owned components", () => {
    const caps = [
      ["src/components/SfoWeekCard.tsx", 400],
      ["src/components/CalendarEventsTab.tsx", 400],
      ["src/components/AulaUgeplanerSection.tsx", 400],
      ["src/components/AulaChannelsTab.tsx", 398],
    ] as const;
    for (const [rel, max] of caps) {
      const src = readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
      expect(src.split("\n").length, rel).toBeLessThan(max);
      expect(src, rel).not.toMatch(
        /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/,
      );
      expect(src.toLowerCase(), rel).not.toMatch(
        /rolig|hjælp os forbedre|assistent|støtter aula|hvis du stadig driller/,
      );
    }
  });
});
