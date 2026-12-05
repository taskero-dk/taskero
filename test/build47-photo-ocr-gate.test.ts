import { describe, expect, it, vi } from "vitest";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-02";

describe("Build 47 photo OCR pre-LLM gate", () => {
  it("drops short garbled photo OCR fragments before calling local LLM / Apple Intelligence", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const llmSpy = vi.fn(async () => ({
      available: true,
      modelName: "apple-foundation-models",
      output: JSON.stringify({
        items: [
          {
            type: "betaling",
            title: "Aflevere MUf fIN",
            deadline: TODAY,
            time_place: "Klokkeslæt og sted ordret eller null",
            quote: "•MUf fIN -SCENEN",
          },
        ],
      }),
    }));
    const bridge = { ...base, runLocalGemmaPrompt: llmSpy };
    const cache = {};

    for (const badOcr of [
      "MUT TAN CENEN",
      "•MUf fIN -SCENEN",
      "TOILE",
      "ARMY",
    ]) {
      const res = await extractChunkWithCache({
        bridge,
        text: badOcr,
        todayIso: TODAY,
        weekLabel: "2026-W49",
        sourceLabel: "foto.jpg",
        sourceId: `post:1#att:${badOcr}`,
        source: "photo",
        publishedDateIso: "2026-12-01",
        cache,
        useGemma: true,
        modelKey: "apple-foundation-models",
      });
      expect(res.actions).toHaveLength(0);
      expect(res.producedBy).toBe("ocr");
      expect(res.trace.outcome).toBe("ocr");
    }
    expect(llmSpy).not.toHaveBeenCalled();

    const cachedRepeat = await extractChunkWithCache({
      bridge,
      text: "MUT TAN CENEN",
      todayIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "foto.jpg",
      sourceId: "post:1#att:MUT TAN CENEN",
      source: "photo",
      publishedDateIso: "2026-12-01",
      cache,
      useGemma: true,
      modelKey: "apple-foundation-models",
    });
    expect(cachedRepeat.cacheHit).toBe(true);
    expect(cachedRepeat.actions).toHaveLength(0);
    expect(llmSpy).not.toHaveBeenCalled();
  });

  it("drops prompt-echo and ungrounded board-minutes hallucinations even when photo OCR passes length gate", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const longMinutes = [
      "Referat fra forældrebestyrelsesmøde",
      "Status på økonomi 2026 og 2027:",
      "Der er afsat 700.000-800.000 kr. til næste regnskabsår i vuggestuen.",
    ].join("\n");
    const llmSpy = vi.fn(async () => ({
      available: true,
      modelName: "apple-foundation-models",
      output: JSON.stringify({
        items: [
          {
            type: "betaling",
            title: "700.000-800.000 kr. til næste regnskabsår",
            date: "2027-03-02",
            time_place: "Klokkeslæt og sted ordret eller null",
            quote: "700.000-800.000 kr. til næste regnskabsår",
          },
        ],
      }),
    }));
    const bridge = { ...base, runLocalGemmaPrompt: llmSpy };

    const res = await extractChunkWithCache({
      bridge,
      text: longMinutes,
      todayIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "referat.pdf",
      sourceId: "post:2#att:referat",
      source: "photo",
      publishedDateIso: TODAY,
      cache: {},
      useGemma: true,
      modelKey: "apple-foundation-models",
    });
    expect(res.actions).toHaveLength(0);
  });
});
