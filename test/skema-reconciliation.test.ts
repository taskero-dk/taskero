import { extractHeuristicActions } from "skole-parser";
import { describe, expect, it } from "vitest";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import {
  runSyncExtractionPipeline,
  type SyncRunChunkFn,
} from "../src/aula/sync-pipeline-helpers.ts";
import type { ChildPresence, UgeplanDocument } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-26";

function makeDoc(overrides: Partial<UgeplanDocument>): UgeplanDocument {
  return {
    id: overrides.id ?? "EasyIQ:c1:naeste_uge",
    childId: overrides.childId ?? "c1",
    childName: overrides.childName ?? "Alma",
    weekKey: overrides.weekKey ?? "naeste_uge",
    isoWeek: overrides.isoWeek ?? "2026-W49",
    provider: overrides.provider ?? "EasyIQ",
    plainText: overrides.plainText ?? "",
    sections: overrides.sections ?? [],
    contentHash: "h1",
    ...overrides,
  };
}

function makePresence(statusCode: number, statusLabel: string): ChildPresence {
  return {
    childId: "c1",
    childName: "Alma",
    statusCode,
    statusLabel,
    location: null,
    checkInTime: null,
    checkOutTime: null,
    exitTime: null,
    exitWith: null,
    selfDeciderStartTime: null,
    selfDeciderEndTime: null,
    spareTimeActivity: null,
    comment: null,
    isPickedUp: false,
  };
}

const runHeuristicChunk: SyncRunChunkFn = async (c) => ({
  actions: extractHeuristicActions(c.text, {
    today: TODAY,
    child: c.child,
    source: c.source,
    weekStartIso: c.weekStartIso,
    subjectHint: c.subjectHint,
    publishedDateIso: c.publishedDateIso,
  }),
  cacheHit: false,
  cacheKey: "k",
  engine: "Dansk Hybrid-motor",
  producedBy: "heuristic",
  actionProducedBy: {},
  trace: {
    sourceId: c.sourceId ?? "src",
    source: c.source,
    charsIn: c.text.length,
    truncated: false,
    cacheHit: false,
    ms: 1,
    outcome: "heuristic",
    actionCount: 0,
  },
});

describe("Taskero skema/ugeplan reconciliation (Sections 1, 3, 4, 5)", () => {
  it("suspends fixed Skoleskema gear fallbacks during theme weeks and skips Generelt om ugen as an event", () => {
    const body =
      "I denne uge har vi fordybelsesuge. Næste uge (uge 50) er der temauge.";
    const doc = makeDoc({
      childName: "Alma",
      weekKey: "denne_uge",
      isoWeek: "2026-W48",
      sections: [
        { heading: "2026-11-23 · Generelt om ugen", body },
        { heading: "2026-11-23 · Dansk", body: "Arbejde med tema" },
        { heading: "2026-11-24 · Matematik", body: "Temaopgaver" },
      ],
      plainText: `2026-11-23 · Generelt om ugen\n${body}`,
    });
    const extracted = extractHeuristicActions(doc.plainText, {
      today: TODAY,
      child: "Alma",
      source: "prose",
      weekStartIso: "2026-11-23",
    });
    const res = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: [
        { child: "Alma", date: "2026-11-27", subject: "Idræt" },
        { child: "Alma", date: "2026-12-01", subject: "Svømning" },
        { child: "Alma", date: "2026-12-08", subject: "Udeskole" },
        { child: "Emil", date: "2026-11-27", subject: "IDR, KLA, 12" },
      ],
      weekPlanDocs: [doc],
      extractedActions: extracted,
      actionSourceMap: {},
      actionProducedBy: {},
    });
    expect(res.actions.some((a) => /generelt om ugen/i.test(a.title))).toBe(
      false,
    );
    expect(res.silentPeAlerts).toHaveLength(0);
    expect(res.actions.map((a) => `${a.child}:${a.date}:${a.title}`)).toEqual([
      "Emil:2026-11-27:Husk idrætstøj (fra skema)",
      "Alma:2026-12-01:Husk badetøj og håndklæde (fra skema)",
    ]);
  });

  it("detects silent PE cancellation when Idræt/IDR is in Skoleskema but absent from substantive Ugeplan", () => {
    const almaDoc = makeDoc({
      id: "EasyIQ:alma:w49",
      childName: "Alma",
      isoWeek: "2026-W49",
      sections: [
        { heading: "2026-11-30 · Generelt om ugen", body: "God uge til alle." },
        { heading: "2026-11-30 · Dansk", body: "Læsning i klassen" },
        { heading: "2026-12-01 · Matematik", body: "Geometri" },
        { heading: "2026-12-02 · Billedkunst", body: "Vi klipper" },
        { heading: "2026-12-03 · Musik", body: "Vi øver sange" },
      ],
      plainText:
        "2026-11-30 · Generelt om ugen\nGod uge.\nMandag 30/11\nDansk\nTirsdag 1/12\nMatematik\nOnsdag 2/12\nBilledkunst\nTorsdag 3/12\nMusik",
    });
    const emilDoc = makeDoc({
      id: "EasyIQ:emil:w49",
      childId: "c2",
      childName: "Emil",
      isoWeek: "2026-W49",
      sections: [
        {
          heading: "2026-11-30 · Generelt om ugen",
          body: "Husk gymnastik torsdag!",
        },
        { heading: "2026-11-30 · Dansk", body: "Staveord" },
        { heading: "2026-12-01 · Matematik", body: "Tabeller" },
      ],
      plainText: "2026-11-30 · Generelt om ugen\nHusk gymnastik torsdag!",
    });

    const sourceMap: Record<string, string> = {};
    const res = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: [
        { child: "Alma", date: "2026-12-02", subject: "IDR", note: "09:00" },
        { child: "Emil", date: "2026-12-03", subject: "Idræt" },
      ],
      weekPlanDocs: [almaDoc, emilDoc],
      extractedActions: [],
      actionSourceMap: sourceMap,
      actionProducedBy: {},
    });
    expect(res.silentPeAlerts).toHaveLength(1);
    const alert = res.silentPeAlerts[0];
    expect(alert).toMatchObject({
      child: "Alma",
      date: "2026-12-02",
      type: "aendring",
      title: "Ingen idræt i ugeplanen (står i skemaet)",
    });
    expect(sourceMap[alert?.id ?? ""]).toBe("uge:EasyIQ:alma:w49");
    expect(
      res.actions.some((a) => a.child === "Alma" && /idrætstøj/i.test(a.title)),
    ).toBe(false);
    expect(
      res.actions.some(
        (a) => a.child === "Emil" && a.title === "Husk idrætstøj (fra skema)",
      ),
    ).toBe(true);
  });

  it("enforces Messages/Docs > Ugeplan > Skoleskema and suppresses fallbacks on trips, cancels, and Syg/Ferie", () => {
    const doc = makeDoc({
      childName: "Alma",
      isoWeek: "2026-W49",
      sections: [
        {
          heading: "2026-11-30 · Generelt om ugen",
          body: "Svømning aflyst i denne uge. Husk idrætstøj fredag.",
        },
        { heading: "2026-12-01 · Udflugt", body: "Vi tager toget til museet." },
      ],
      plainText:
        "2026-11-30 · Generelt om ugen\nSvømning aflyst i denne uge.\n\nFredag 4/12\nHusk idrætstøj fredag.",
    });
    const sourceMap: Record<string, string> = {};
    const ugeActions = extractHeuristicActions(doc.plainText, {
      today: TODAY,
      child: "Alma",
      source: "prose",
      weekStartIso: "2026-11-30",
    });
    for (const a of ugeActions) sourceMap[a.id] = `uge:${doc.id}`;
    const msgActions = extractHeuristicActions(
      "Fredag i 2.A\nIdrætstøj skal ikke medbringes fredag 4/12.",
      { today: TODAY, child: "Alma", source: "prose" },
    );
    for (const a of msgActions) sourceMap[a.id] = "th:t-msg";

    const res = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: [
        { child: "Alma", date: TODAY, subject: "Idræt" },
        { child: "Alma", date: "2026-12-01", subject: "Udeskole" },
        { child: "Alma", date: "2026-12-02", subject: "Svømning" },
        { child: "Alma", date: "2026-12-04", subject: "IdrætSFO" },
        { child: "Alma", date: "2026-12-04", subject: "Bevægelsesrummet" },
      ],
      weekPlanDocs: [doc],
      extractedActions: [...ugeActions, ...msgActions],
      presence: [makePresence(2, "Ferie/Fri")],
      actionSourceMap: sourceMap,
      actionProducedBy: {},
    });
    expect(res.fallbacks).toHaveLength(0);
    expect(
      res.actions.some((a) => a.type === "husk" && /idrætstøj/i.test(a.title)),
    ).toBe(false);
    expect(
      res.actions.some(
        (a) => a.type === "aendring" && /skal ikke medbringes/i.test(a.quote),
      ),
    ).toBe(true);
  });

  it("runs runSyncExtractionPipeline end-to-end with priority ordering ahead of lektier and Minibib fallback", async () => {
    const { bridge } = createFakeAulaBridge();
    const doc = makeDoc({
      id: "EasyIQ:alma:w49",
      childName: "Alma",
      isoWeek: "2026-W49",
      sections: [
        {
          heading: "2026-11-30 · Generelt om ugen",
          body: "Torsdag 3/12 har Alma gå-selv kl. 14:45.",
        },
        {
          heading: "2026-12-03 · Lektier",
          body: "Månedsopgave i dansk afleveres senest 3/12.",
        },
      ],
      plainText: [
        "2026-11-30 · Generelt om ugen",
        "Husk gå-selv kl. 14:45 torsdag 3/12.",
        "Torsdag 3/12",
        "Månedsopgave i dansk afleveres senest 3/12.",
        "08:00-09:00 Bevægelsesbånd",
        "Fredag 4/12",
        "10:00-11:00 Minibib",
      ].join("\n"),
    });
    const out = await runSyncExtractionPipeline({
      bridge,
      todayIso: TODAY,
      thisWeek: "2026-W48",
      calendarActions: [],
      calendarLessons: [
        { child: "Alma", date: "2026-12-03", subject: "Idræt" },
      ],
      liveManualActions: [],
      weekPlanDocs: [doc],
      threads: [],
      posts: [
        {
          postId: "p-trip",
          title: "Tur til biblioteket og museet",
          author: "Lærer",
          institution: "Skole",
          groups: ["2.A"],
          publishedAt: "2026-11-26T09:00:00Z",
          childName: "Alma",
          bodyText: "Vi tager bussen til museet torsdag 3/12.",
          isImportant: false,
          actionable: true,
          takeaway: "",
          isMenu: false,
          attachments: [],
          googleDocLinks: [],
          contentHash: "hp",
        },
      ],
      attCache: {},
      runChunk: runHeuristicChunk,
    });
    const dec3 = out.actions.filter(
      (a) => a.date === "2026-12-03" || a.deadline === "2026-12-03",
    );
    expect(dec3.some((a) => /idrætstøj|generelt om ugen/i.test(a.title))).toBe(
      false,
    );
    const tripIdx = dec3.findIndex((a) => a.type === "tur");
    const goSelfIdx = dec3.findIndex((a) => /gå-?selv/i.test(a.title));
    const hwIdx = dec3.findIndex((a) => /månedsopgave/i.test(a.title));
    expect(tripIdx).toBeGreaterThanOrEqual(0);
    expect(goSelfIdx).toBeGreaterThan(tripIdx);
    expect(hwIdx).toBeGreaterThan(goSelfIdx);
    const minibib = out.actions.find(
      (a) =>
        a.date === "2026-12-04" &&
        a.title === "Husk biblioteksbøger (fra ugeplan)",
    );
    expect(minibib).toBeDefined();
    expect(minibib?.source).toBe("prose");
    expect(out.actionSourceMap[minibib?.id ?? ""]).toBe("uge:EasyIQ:alma:w49");
  });
});
