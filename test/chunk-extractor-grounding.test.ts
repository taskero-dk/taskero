import { describe, expect, it } from "vitest";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-01";

describe("B43 chunk-extractor LLM grounding & stale handover fixes", () => {
  it("passes sourceText and subjectHint to normalizeLlmOutput so ungrounded hallucinations drop", async () => {
    const { bridge } = createFakeAulaBridge();
    const res = await extractChunkWithCache({
      bridge: {
        ...bridge,
        runLocalGemmaPrompt: async () => ({
          available: true,
          modelName: "Apple Intelligence",
          output: JSON.stringify({
            items: [
              {
                date: null,
                deadline: TODAY,
                type: "betaling",
                title: "Aflevere MUf fIN",
                time_place: "Klokkeslæt og sted ordret eller null",
                quote: "Aflevere MUf fIN",
              },
              {
                date: null,
                deadline: TODAY,
                type: "betaling",
                title: "Tur til CENEN",
                time_place: "Kl. 10:00, CENEN",
                quote: "Nisseradio",
              },
            ],
          }),
        }),
      },
      text: "Nisseradio\nHver formiddag hører børnene nisseradio på stuen.",
      todayIso: TODAY,
      publishedDateIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "nisseradio.jpg",
      source: "photo",
      subjectHint: "Nisseradio",
      cache: {},
      useGemma: true,
      modelKey: "apple-foundation-models",
    });

    expect(res.actions).toEqual([]);
    expect(res.llmOutcome).toBe("empty");
    expect(res.trace.actionCount).toBe(0);
  });

  it("keeps grounded actions while filtering co-emitted prompt-echo hallucinations", async () => {
    const { bridge } = createFakeAulaBridge();
    const res = await extractChunkWithCache({
      bridge: {
        ...bridge,
        runLocalGemmaPrompt: async () => ({
          available: true,
          modelName: "Apple Intelligence",
          output: JSON.stringify({
            items: [
              {
                date: "2026-12-04",
                deadline: null,
                type: "husk",
                title: "Medbring saks til juleklip",
                time_place: "Klokkeslæt og sted ordret eller null",
                quote: "Juleklip fredag d. 4/12. Husk saks.",
              },
              {
                date: null,
                deadline: TODAY,
                type: "husk",
                title: "Kort dansk handling",
                time_place: "Dato/ugedag ordret fra teksten",
                quote: "Omskriv ikke",
              },
            ],
          }),
        }),
      },
      text: "Juleklip fredag d. 4/12. Husk saks.",
      todayIso: TODAY,
      publishedDateIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "Aula-opslag",
      source: "post",
      subjectHint: "Juleklip",
      cache: {},
      useGemma: true,
      modelKey: "apple-foundation-models",
    });

    expect(res.actions).toHaveLength(1);
    expect(res.actions[0]?.title).toBe("Medbring saks til juleklip");
    expect(res.actions[0]?.date).toBe("2026-12-04");
    expect(res.actions[0]?.timePlace).toBeNull();
    expect(res.llmOutcome).toBe("used");
    expect(res.producedBy).toBe("llm");
  });

  it("propagates subjectHint date onto undated photo items when sourceText grounds the action", async () => {
    const { bridge } = createFakeAulaBridge();
    const res = await extractChunkWithCache({
      bridge: {
        ...bridge,
        runLocalGemmaPrompt: async () => ({
          available: true,
          modelName: "Apple Intelligence",
          output: JSON.stringify({
            items: [
              {
                date: null,
                deadline: null,
                type: "husk",
                title: "Medbring egen kop",
                quote: "Husk at medbringe egen kop.",
              },
            ],
          }),
        }),
      },
      text: "Husk at medbringe egen kop.",
      todayIso: TODAY,
      publishedDateIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "seddel.jpg",
      source: "photo",
      subjectHint: "Skolefest d. 11/12-26",
      cache: {},
      useGemma: true,
      modelKey: "apple-foundation-models",
    });

    expect(res.actions).toHaveLength(1);
    expect(res.actions[0]?.date).toBe("2026-12-11");
    expect(res.actions[0]?.title).toBe("Medbring egen kop");
  });

  it("resolves stale handover EasyIQ thread via extractChunkWithCache", async () => {
    const { bridge } = createFakeAulaBridge();
    const res = await extractChunkWithCache({
      bridge,
      text: [
        "I dag får jeres børn en invitation med hjem til julehygge.",
        "I dag får jeres børn en invitation med hjem til klassearrangement d. 9. december kl. 17.00.",
      ].join("\n\n"),
      todayIso: TODAY,
      publishedDateIso: "2026-10-27",
      weekLabel: "2026-W49",
      sourceLabel: "Aula-besked",
      source: "prose",
      subjectHint: "Invitation til klassearrangement",
      cache: {},
      useGemma: false,
      modelKey: "heuristic",
    });

    expect(res.actions).toHaveLength(1);
    expect(res.actions[0]?.date).toBe("2026-12-09");
    expect(res.actions[0]?.title).toMatch(/^Klassearrangement/);
    expect(res.actions[0]?.title).not.toMatch(/I dag får jeres børn/i);
  });
});
