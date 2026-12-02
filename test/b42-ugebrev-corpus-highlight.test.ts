import {
  type ExtractedAction,
  extractHeuristicActions,
  type HeuristicOptions,
} from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { buildUgeplanView } from "../src/aula/source-message-types.ts";
import { buildSourceSegmentHighlight } from "../src/aula/source-segment-highlight.ts";
import { SourceHighlightedBody } from "../src/components/SourceHighlightedBody.tsx";
import type { UgeplanDocument } from "../src/types.ts";

const runHeur = (text: string, opts: Partial<HeuristicOptions> = {}) =>
  extractHeuristicActions(text, {
    today: "2026-11-30",
    weekStartIso: "2026-11-30",
    source: "prose",
    ...opts,
  });

function mkDoc(
  id: string,
  childName: string,
  provider: string,
  rows: string[],
): UgeplanDocument {
  const sections = rows.map((r) => {
    const [heading = "", body = ""] = r.split("|");
    return { heading, body };
  });
  return {
    id,
    childId: `c-${childName}`,
    childName,
    weekKey: "denne_uge",
    isoWeek: "2026-W49",
    provider,
    sections,
    plainText: sections.map((x) => `${x.heading}\n${x.body}`).join("\n"),
    contentHash: id,
  };
}

function hit(
  bodyText: string,
  action: ExtractedAction,
  sourceKind: "ugeplan" | "post",
  label: string,
  longOnly = false,
) {
  expect(action.quote.trim().length, `${label} quote`).toBeGreaterThan(0);
  const focus = {
    focusQuote: action.quote,
    focusTitle: action.title,
    focusDate: action.date,
  };
  const res = buildSourceSegmentHighlight(bodyText, focus);
  expect(res.matchKind, `${label} kind`).not.toBe("none");
  expect(res.bodyMatchStart, `${label} start`).toBeGreaterThanOrEqual(0);
  expect(res.bodyMatchEnd, `${label} end`).toBeGreaterThan(res.bodyMatchStart);
  expect(res.matchedText.length, `${label} matched`).toBeGreaterThan(0);
  if (res.segments.length >= 2 && res.bestSegment) {
    expect(res.bestSegment.text.length, `${label} focused`).toBeLessThan(
      res.bodyText.length,
    );
  }
  const html = renderToString(
    h(SourceHighlightedBody, { bodyText, ...focus, sourceKind }),
  );
  expect(html, `${label} mark`).toContain('data-source-highlight="true"');
  expect(html, `${label} <mark>`).toContain("<mark");
  if (longOnly) {
    expect(res.isLongMultiSegment, `${label} long`).toBe(true);
    expect(html, `${label} focused`).toContain('data-focused-segment="true"');
    expect(html, `${label} details`).toContain("<details");
  }
  return res;
}

describe("Ugebrev multi-heading & Danish typography highlight coverage", () => {
  it("segments multi-heading UgeplanDocuments (single-newline & view) without over-capturing", () => {
    const docs = [
      mkDoc("EasyIQ:freja:w49", "Freja", "EasyIQ", [
        "Generelt om ugen|Fokus i 2.A er julefortællinger og “Lille Virgil”.",
        "2026-12-01 · Dansk|Forløb: Nordiske historier – læs s. 16–19.",
        "2026-12-03 · Madkundskab|Vi laver julesmåkager. Husk forklæde og en ren plastikbøtte til rester.",
        "Vigtig information:|Torsdag d. 3/12 skal alle medbringe penalhus, saks og limstift.",
        "Til kalenderen:|• 4/12: Juleafslutning i kirken kl. 10.00\n• 8/12: Teatertur med bussen kl. 8.45",
      ]),
      mkDoc("Meebook:oskar:w49", "Oskar", "Meebook", [
        "2026-11-30 · Udeskole|Vi samler kogler og grene i skoven hele formiddagen. Husk drikkedunk.",
        "2026-12-01 · Udeskole|Vi går til “Mølleskoven” kl. 09:00–12:30. Husk drikkedunk.",
        "2026-12-04 · Billedkunst|Opgave i Meebook: Medbring syltetøjsglas med låg senest fredag d. 4/12.",
      ]),
    ];

    for (const d of docs) {
      const view = buildUgeplanView(d, [], "source_map", "ALL");
      for (const body of [d.plainText, view.bodyText]) {
        const actions = runHeur(body, { child: d.childName });
        expect(actions.length).toBeGreaterThanOrEqual(2);
        for (const a of actions) {
          const res = hit(body, a, "ugeplan", `${d.id}:${a.title}`, true);
          expect(res.segments.length).toBe(d.sections.length);
        }
      }
    }

    const tie = buildSourceSegmentHighlight(docs[1]?.plainText ?? "", {
      focusQuote: "Husk drikkedunk.",
      focusTitle: "Udeskole",
      focusDate: "2026-12-01",
    });
    expect(tie.bestSegment?.heading).toBe("2026-12-01 · Udeskole");
  });

  it("handles Danish æ/ø/å, smart quotes, en-dashes, bullets & truncated quotes", () => {
    const body = [
      "Ugebrev uge 49 – Østerbro Friskole & Ådalens SFO",
      "Mandag d. 30. november:\n• Husk ekstra skiftetøj samt regntøj og gummistøvler til skovlegepladsen.",
      "Onsdag d. 2/12:\n• Vi besøger “Æblelunden” kl. 09:00–13:30 – alle skal medbringe “Blå Bog”, æblemost, varme sokker, gummistøvler, ekstra vanter, drikkedunk samt en stor madpakke i en lille turrygsæk så vi kan spise ved bålhytten i godt vejr.",
      "Til kalenderen:\n4/12: Tur\n8/12: “Juleklip” – medbring saks og limstift",
    ].join("\n\n");

    const actions = runHeur(body, { child: "Freja" });
    expect(actions.length).toBe(4);
    expect(actions.some((a) => a.quote.endsWith("…"))).toBe(true);
    for (const a of actions) hit(body, a, "ugeplan", a.title, true);
  });
});
