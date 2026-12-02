import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  resolveActionSource,
  resolveJumpTargetForSelection,
} from "../src/aula/source-message-lookup.ts";
import { buildSourceSegmentHighlight } from "../src/aula/source-segment-highlight.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { SourceHighlightedBody } from "../src/components/SourceHighlightedBody.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const noop = () => undefined;
const must = <T>(x: T | undefined | null): T => {
  if (!x) throw new Error("Missing test fixture");
  return x;
};
const S = buildDemoState("2026-11-27");
const Q = "Husk indendørssko og drikkedunk i tasken";
const F = { focusQuote: Q, focusTitle: "Idræt", focusDate: "2026-12-01" };
const UGE = [
  "Mandag:\nVi læser s. 12-15 i danskbogen sammen og øver ordkort.",
  `Tirsdag:\nIdræt kl. 09:45. ${Q}.`,
  "Onsdag:\nMatematik med brøker. Ingen ekstra lektier til i morgen.",
  "Praktisk:\nHusk madpakke på fredag da salatbaren er lukket hele dagen pga. møde.",
].join("\n\n");

describe("Build 41 Ugebrev & source segment highlight UX", () => {
  it("extracts exact quote, >=12-char clause, AI paraphrase & short spans", () => {
    const ex = buildSourceSegmentHighlight(UGE, F);
    expect(ex).toMatchObject({
      isLongMultiSegment: true,
      matchKind: "exact_quote",
      matchedText: Q,
    });
    expect(ex.bestSegment?.heading).toBe("Tirsdag");
    expect(ex.bodyText.slice(ex.bodyMatchStart, ex.bodyMatchEnd)).toBe(Q);

    const cl = buildSourceSegmentHighlight(UGE, {
      focusQuote: "Vigtigt: husk madpakke på fredag da salatbaren er lukket",
      focusTitle: "Madpakke",
    });
    expect([cl.matchKind, cl.bestSegment?.heading]).toEqual([
      "clause",
      "Praktisk",
    ]);
    expect(cl.matchedText.length).toBeGreaterThanOrEqual(12);

    const pa = buildSourceSegmentHighlight(UGE, {
      focusQuote: "Medbring rene sko tirsdag",
      focusTitle: "Gymnastik i hallen",
      focusDate: "2026-12-01",
    });
    expect([pa.matchKind, pa.bestSegment?.heading]).toEqual([
      "keyword",
      "Tirsdag",
    ]);
    expect(pa.matchedText).toContain("Husk indendørssko");

    const shTxt = "Mandag: Dansk.\n\nTirsdag: Husk sko.";
    const sh = buildSourceSegmentHighlight(shTxt, { focusQuote: "Husk sko" });
    expect(sh.isLongMultiSegment).toBe(false);
    expect(sh.matchedText).toBe("Husk sko");
  });

  it("populates focus context on resolveActionSource and highlightQuery on jump", () => {
    const doc = must(S.ugeplaner[0]);
    const act = {
      ...must(S.actions[0]),
      id: "b41-uge-act",
      child: "Emil",
      title: "Indendørssko",
      quote: "Husk indendørssko",
      date: "2026-12-01",
    };
    const sec = [{ heading: "Ugebrev", body: UGE }];
    const st = {
      ...S,
      ugeplaner: [{ ...doc, plainText: UGE, sections: sec }],
      actionSourceMap: { [act.id]: `uge:${doc.id}` },
      chunkActionCache: { c1: [{ ...act, quote: Q }] },
    };
    const view = must(resolveActionSource(st, act, "Emil"));
    expect(view.focusQuote).toBe(Q);
    expect(view.focusTitle).toBe("Indendørssko");
    expect(view.focusDate).toBe("2026-12-01");
    expect(resolveJumpTargetForSelection(view, "ALL")?.highlightQuery).toBe(Q);
  });

  it("renders Focused Segment Card, <details> accordion & highlighted OCR", () => {
    const longHtml = renderToString(
      h(SourceHighlightedBody, { bodyText: UGE, ...F, sourceKind: "ugeplan" }),
    );
    const need =
      'data-focused-segment="true"|Udvalgt afsnit|Tirsdag|data-source-highlight="true"|Vis hele ugeplanen ▾|<details';
    for (const s of need.split("|")) expect(longHtml).toContain(s);

    const shProps = { bodyText: "Husk regntøj.", focusQuote: "Husk regntøj" };
    const shortHtml = renderToString(h(SourceHighlightedBody, shProps));
    expect(shortHtml).toContain("text-[15.5px]");
    expect(shortHtml).toContain('data-source-highlight="true"');
    expect(shortHtml).not.toContain("<details");

    const pAct = must(S.actions.find((a) => a.source === "post"));
    const att = {
      ...must(S.posts[0]).attachments[0],
      id: "att-b41",
      name: "seddel.pdf",
      kind: "pdf" as const,
      url: "#att",
      ocrText: `Praktisk info: ${Q} fredag.`,
    };
    const source = {
      ...must(resolveActionSource(S, pAct, "ALL")),
      bodyText: UGE,
      ...F,
      attachments: [att],
    };
    const modalHtml = renderToString(
      h(SourceMessageModal, {
        source,
        bridge: createFakeAulaBridge().bridge,
        mode: "demo",
        sessionConnected: false,
        apiVersion: 25,
        onClose: noop,
        onJumpToAula: noop,
        onOpenUrl: noop,
      }),
    );
    expect(modalHtml).toContain("Vis hele beskeden ▾");
    expect(
      (modalHtml.match(/data-source-highlight="true"/g) ?? []).length,
    ).toBeGreaterThanOrEqual(3);
    expect(modalHtml).not.toMatch(/text-\[1[01]px\]/);
  });

  it("highlights matching segment when jumping to Aula Ugeplaner & Indbakke", () => {
    const [doc, post, th] = [
      must(S.ugeplaner[0]),
      must(S.posts[0]),
      must(S.threads[0]),
    ];
    const ugeplaner = [
      {
        ...doc,
        plainText: UGE,
        sections: [{ heading: "Tirsdag", body: `${Q}.` }],
      },
    ];
    const base = {
      ...S,
      todayIso: "2026-11-27",
      childrenList: S.children,
      ugeplaner,
      posts: [{ ...post, bodyText: UGE }],
      threads: [{ ...th, bodyText: UGE }],
      seenKeys: [],
      selectedChild: "ALL",
      onMarkSeen: noop,
      onScanAttachment: async () => {},
      onOpenUrl: noop,
    };
    const targets = [
      ["ugeplaner", `uge:${doc.id}`],
      ["indbakke", `post:${post.postId}`],
      ["indbakke", `th:${th.threadId}`],
    ] as const;
    for (const [subTab, focusKey] of targets) {
      const focusRequest = {
        subTab,
        focusKey,
        weekKey: doc.weekKey,
        includeAllInInbox: true,
        includeSharedInInbox: true,
        highlightQuery: "Husk indendørssko og drikkedunk",
        seq: 2,
      };
      expect(
        renderToString(
          h(AulaChannelsTab, { ...base, activeSubTab: subTab, focusRequest }),
        ),
        focusKey,
      ).toContain('data-source-highlight="true"');
    }
  });

  it("enforces file line caps & Papir & Ler copy across owned Build 41 files", () => {
    const root = resolve(__dirname, "..");
    const ban =
      /\b(?:rolig|assistent|støtter Aula|hjælp os forbedre|hvis du stadig driller|træne)\b/i;
    const leg =
      /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/;
    const spec =
      "src/aula/source-segment-highlight.ts:200|src/components/SourceHighlightedBody.tsx:190|src/aula/source-message-types.ts:398|src/aula/source-message-lookup.ts:400|src/components/SourceMessageModal.tsx:365|src/components/AulaChannelsTab.tsx:398|src/components/AulaInboxAndSchedule.tsx:340|src/components/AulaInboxCards.tsx:400|test/b41-ugebrev-highlight.test.ts:220";
    for (const row of spec.split("|")) {
      const [rel, cap] = row.split(":");
      const txt = readFileSync(resolve(root, rel ?? ""), "utf8");
      expect(txt.split("\n").length, rel).toBeLessThan(Number(cap));
      if (!rel?.startsWith("test/")) {
        expect(txt, rel).not.toMatch(ban);
        expect(txt, rel).not.toMatch(leg);
      }
    }
  });
});
