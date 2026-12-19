import { extractHeuristicActions } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { appendSkoleportalSections } from "../src/aula/easyiq-parser.ts";
import {
  isAssignmentGradeChild,
  isUdskolingChild,
} from "../src/aula/udskoling-sfo.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import {
  isAssignmentAction,
  resolveAccentPill,
} from "../src/components/action-card-meta.ts";

const TODAY = "2026-12-07";

describe("Udskoling (5.-9. kl.) vs indskoling (0.-4. kl.) EasyIQ Opgaver (0128)", () => {
  it("distinguishes 5.-9. kl. assignment grades while preserving 7.-9. kl. SFO-tab hiding", () => {
    expect(isAssignmentGradeChild({ className: "4.B" })).toBe(false);
    expect(isAssignmentGradeChild({ className: "5.A" })).toBe(true);
    expect(isAssignmentGradeChild({ className: "9.C" })).toBe(true);
    expect(isUdskolingChild({ className: "5.A" })).toBe(false);
    expect(isUdskolingChild({ className: "7.A" })).toBe(true);
  });

  it("keeps routine 0128 daily homework out of packing list for indskoling unless explicit deadline/bring/parent cues exist", () => {
    const sections: Array<{ heading: string; body: string }> = [];
    appendSkoleportalSections(
      sections,
      JSON.stringify({
        IsVisible: true,
        Homework: [
          {
            Subject: "Dansk",
            Title: "Læsebogen s. 10-12",
            Deadline: "2026-12-09",
          },
          {
            Subject: "Matematik",
            Title: "Arbejdsbogen s. 14",
            StartTime: "2026-12-09",
          },
        ],
        Assignments: [
          {
            Subject: "Dansk",
            Title: "Husk biblioteksbøger",
            StartTime: "2026-12-10",
          },
        ],
      }),
      "[]",
      { isAssignmentsWidget: true },
    );
    const plain = sections.map((s) => `${s.heading}\n${s.body}`).join("\n\n");
    const actions = extractHeuristicActions(plain, {
      today: TODAY,
      child: "Lukas",
      source: "prose",
    });
    expect(actions.some((a) => /læsebogen|arbejdsbogen/i.test(a.title))).toBe(
      false,
    );
    expect(actions.some((a) => /biblioteksbøger/i.test(a.title))).toBe(true);
  });

  it("surfaces written hand-in deadlines (aflevering/stil/rapport/opgave/prøve/fremlæggelse) with an Aflevering badge", () => {
    const sections: Array<{ heading: string; body: string }> = [];
    appendSkoleportalSections(
      sections,
      JSON.stringify({
        IsVisible: true,
        Assignments: [
          {
            Subject: "Dansk",
            Title: "Stil om klima",
            Type: "Aflevering",
            Deadline: "2026-12-11",
          },
          {
            Subject: "Fysik",
            Title: "Rapport om energi",
            Deadline: "2026-12-12",
          },
          {
            Subject: "Matematik",
            Title: "Prøve i brøker",
            Deadline: "2026-12-14",
          },
          {
            Subject: "Historie",
            Title: "Fremlæggelse om oplysningstiden",
            Deadline: "2026-12-15",
          },
        ],
      }),
      "[]",
      { isAssignmentsWidget: true },
    );
    const plain = sections.map((s) => `${s.heading}\n${s.body}`).join("\n\n");
    const actions = extractHeuristicActions(plain, {
      today: TODAY,
      child: "Freja",
      source: "prose",
    });
    expect(actions.length).toBeGreaterThanOrEqual(4);
    for (const kw of ["stil", "rapport", "prøve", "fremlæggelse"]) {
      const hit = actions.find((a) =>
        `${a.title} ${a.quote}`.toLowerCase().includes(kw),
      );
      expect(hit, `missing ${kw}`).toBeDefined();
      if (!hit) continue;
      expect(isAssignmentAction(hit)).toBe(true);
      const pill = resolveAccentPill(hit, "11/12", "11/12");
      expect(pill?.label).toBe("Aflevering · 11/12");
      expect(pill?.toneClass).toContain("bg-brand-tint");

      const html = renderToString(
        h(ActionCard, {
          action: hit,
          copiedBox: null,
          onCheck: vi.fn(),
          onCopyMobilePay: vi.fn(),
          onOpenUrl: vi.fn(),
        }),
      );
      expect(html).toContain("Aflevering ·");
    }

    const rsvp = {
      id: "rsvp-1",
      source: "post" as const,
      date: "2026-12-18",
      deadline: "2026-12-11",
      type: "svarfrist" as const,
      title: "Tilmelding til julefest",
      timePlace: null,
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      quote: "Tilmelding senest 11/12",
      prepLeadDays: 2,
      smsRsvpHref: null,
    };
    expect(isAssignmentAction(rsvp)).toBe(false);
    expect(resolveAccentPill(rsvp, "18/12", "11/12")?.label).toBe(
      "S.U. senest 11/12",
    );
  });
});
