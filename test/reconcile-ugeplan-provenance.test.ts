import { resolveActionCompletionKind } from "skole-parser";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import {
  createBlankSlipDraft,
  extractSlipDrafts,
  splitTimeAndAddress,
} from "../src/aula/slip-draft.ts";
import { resolveActionSource } from "../src/aula/source-message-lookup.ts";
import type { ActionProvenance } from "../src/aula/telemetry-types.ts";
import type { UgeplanDocument } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-29";

function makeDoc(overrides: Partial<UgeplanDocument>): UgeplanDocument {
  return {
    id: overrides.id ?? "EasyIQ:doc:naeste_uge",
    childId: overrides.childId ?? "c1",
    childName: overrides.childName ?? "Freja",
    weekKey: overrides.weekKey ?? "naeste_uge",
    isoWeek: overrides.isoWeek ?? "2026-W49",
    provider: overrides.provider ?? "EasyIQ",
    plainText: overrides.plainText ?? "",
    sections: overrides.sections ?? [],
    contentHash: "h-prov",
    ...overrides,
  };
}

describe("Build 31 ugeplan vs skema provenance & slip-draft street suffixes", () => {
  it("labels ugeplan-sourced gear with source='prose', uge:<doc.id>, (fra ugeplan) and working Vis besked link", () => {
    const frejaDoc = makeDoc({
      id: "EasyIQ:freja:naeste_uge",
      childId: "c-freja",
      childName: "Freja",
      sections: [
        {
          heading: "2026-11-30 · Generelt om ugen",
          body: "Torsdag går vi på biblioteket - husk bøger.",
        },
        {
          heading: "2026-12-03 · Børnehaveklassen",
          body: "Vælg selv, trivsel og bibliotek",
        },
      ],
      plainText:
        "2026-11-30 · Generelt om ugen\nTorsdag går vi på biblioteket - husk bøger.\n2026-12-03 · Børnehaveklassen\nVælg selv, trivsel og bibliotek",
    });

    const noahDoc = makeDoc({
      id: "EasyIQ:noah:naeste_uge",
      childId: "c-noah",
      childName: "Noah",
      sections: [
        {
          heading: "2026-12-03 · Dansk",
          body: "Bibliotek og mini-bib",
        },
        {
          heading: "2026-12-01 · Skema",
          body: "08:00-09:00 Idræt\n10:00-11:00 Svømning",
        },
      ],
      plainText: [
        "2026-12-01 · Skema",
        "08:00-09:00 Idræt",
        "10:00-11:00 Svømning",
        "2026-12-03 · Dansk",
        "Bibliotek og mini-bib",
      ].join("\n"),
    });

    const actionSourceMap: Record<string, string> = {};
    const actionProducedBy: Record<string, ActionProvenance> = {};

    const res = reconcileSkemaAndUgeplan({
      todayIso: TODAY,
      calendarLessons: [
        { child: "Noah", date: "2026-12-01", subject: "Idræt" },
        { child: "Noah", date: "2026-12-03", subject: "Matematik" },
        { child: "Noah", date: "2026-12-03", subject: "Dansk" },
        { child: "Freja", date: "2026-12-04", subject: "Udeskole" },
      ],
      weekPlanDocs: [frejaDoc, noahDoc],
      extractedActions: [],
      actionSourceMap,
      actionProducedBy,
    });

    const noahLib = res.actions.find(
      (a) => a.child === "Noah" && a.date === "2026-12-03",
    );
    expect(noahLib).toBeDefined();
    if (!noahLib) throw new Error("Missing Noah library action");
    expect(noahLib.source).toBe("prose");
    expect(noahLib.title).toBe("Husk biblioteksbøger (fra ugeplan)");
    expect(noahLib.quote).toBe(
      "Ugeplanen nævner bibliotek — tilføjet automatisk som påmindelse.",
    );
    expect(actionSourceMap[noahLib.id]).toBe("uge:EasyIQ:noah:naeste_uge");
    expect(actionProducedBy[noahLib.id]).toBe("heuristic");
    expect(resolveActionCompletionKind(noahLib)).toBe("pakket");

    // Noah's Idræt appears in both ugeplan and calendarLessons -> ugeplan provenance wins without duplicate skema card
    const noahDec1 = res.actions.filter(
      (a) => a.child === "Noah" && a.date === "2026-12-01",
    );
    expect(noahDec1.map((a) => a.title)).toEqual([
      "Husk idrætstøj (fra ugeplan)",
      "Husk badetøj og håndklæde (fra ugeplan)",
    ]);
    for (const item of noahDec1) {
      expect(item.source).toBe("prose");
      expect(actionSourceMap[item.id]).toBe("uge:EasyIQ:noah:naeste_uge");
      expect(actionProducedBy[item.id]).toBe("heuristic");
    }

    // Freja's fixed-only Udeskole keeps timetable / (fra skema)
    const frejaUdeskole = res.actions.find(
      (a) => a.child === "Freja" && a.date === "2026-12-04",
    );
    expect(frejaUdeskole).toMatchObject({
      source: "timetable",
      title: "Husk udetøj til udeskole (fra skema)",
    });
    expect(actionSourceMap[frejaUdeskole?.id ?? ""]).toBe("timetable");
    expect(actionProducedBy[frejaUdeskole?.id ?? ""]).toBe("timetable");

    // "Vis besked" lookup opens Noah's ugeplan directly via source_map
    const baseState = buildDemoState(TODAY);
    const state = {
      ...baseState,
      ugeplaner: [frejaDoc, noahDoc],
      actions: res.actions,
      actionSourceMap,
    };
    const view = resolveActionSource(state, noahLib, "ALL");
    expect(view).not.toBeNull();
    expect(view?.kind).toBe("ugeplan");
    expect(view?.matchedBy).toBe("source_map");
    expect(view?.sourceKey).toBe("uge:EasyIQ:noah:naeste_uge");
  });

  it("extracts definite Danish street suffixes in slip-draft.ts without leaking time into address", async () => {
    const { bridge } = createFakeAulaBridge();
    for (const addr of [
      "Engtoften 14, 2800 Lyngby",
      "Skovvejen 8B",
      "Nygaden 3",
      "Kornvænget 4",
      "Solbakken 11",
      "Strandparken 5",
      "Lindealléen 7",
      "Rådhuspladsen 1",
      "Axeltorvet 2",
    ]) {
      expect(splitTimeAndAddress(`kl. 14:00 - 16:00 ${addr}`)).toEqual({
        timeText: "kl. 14:00 - 16:00",
        address: addr,
      });
    }

    const res = await extractSlipDrafts({
      bridge,
      text: "Invitation til min\n6 års fødselsdag\nSøndag d. 6/12 kl. 10:00 - 12:30\nEngtoften 14\nSU på 12345678",
      child: "Emil",
      todayIso: TODAY,
      useGemma: false,
    });
    expect(res.drafts).toHaveLength(1);
    expect(res.drafts[0]?.title).toBe("6 års fødselsdag");
    expect(res.drafts[0]?.timeText).toContain("10:00");
    expect(res.drafts[0]?.address).toBe("Engtoften 14");

    const blankWithPostal = createBlankSlipDraft({
      child: "Emil",
      text: "Vi ses kl. 10:00 - 12:30\nEngtoften 14, 2800 Lyngby",
    });
    expect(blankWithPostal.address).toBe("Engtoften 14, 2800 Lyngby");
    expect(blankWithPostal.timeText).toBe("kl. 10:00 - 12:30");

    for (const sufAddr of [
      "Skovvejen 8B, 2800 Lyngby",
      "Solbakken 11, 2. th",
      "Lindealléen 7, 2800 Lyngby",
      "Rådhuspladsen 1",
    ]) {
      expect(createBlankSlipDraft({ text: sufAddr }).address).toBe(sufAddr);
    }

    const mlKitOcr = [
      "invitation til min 6 ars fodselsdag",
      "Du inviteres hermed til ?6 rs fødselsdag",
      "d. 19. december kl. 10-12",
      "9 Soltoften 6",
      "SU. på 12345678 senest d. 10. december.",
      "",
      "Mange hilsner",
      "Kasper",
    ].join("\n");
    const mlKitDrafts = await extractSlipDrafts({
      bridge,
      text: mlKitOcr,
      child: "Emil",
      todayIso: TODAY,
      useGemma: false,
    });
    expect(mlKitDrafts.drafts).toHaveLength(1);
    expect(mlKitDrafts.drafts[0]?.title).toBe("6 års fødselsdag – Kasper");
    expect(mlKitDrafts.drafts[0]?.address).toBe("Soltoften 6");
    expect(mlKitDrafts.drafts[0]?.timeText).toBe("kl. 10-12");
    expect(splitTimeAndAddress("kl. 10-12, Soltoften 6")).toEqual({
      timeText: "kl. 10-12",
      address: "Soltoften 6",
    });
  });
});
