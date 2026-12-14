import type { ExtractedAction, OnnxGateScore } from "skole-parser";
import { describe, expect, it, vi } from "vitest";
import { buildChunkCacheKey } from "../src/aula/chunk-cache-helpers.ts";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { processAttachmentOcr } from "../src/aula/sync-diagnostics.ts";
import { scrubDanishAddressesAndPostalCodes } from "../src/auth/bundle-address-scrub.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const WEEK = "2026-W49";

const mkScore = (
  label: OnnxGateScore["label"],
  probs: OnnxGateScore["probs"],
): OnnxGateScore => ({
  label,
  confidence: probs[label],
  probs,
});

describe("§7.6 Danish address scrubber: place + date preservation vs real addresses", () => {
  it("preserves Danish place + date/ordinal phrases without eating the place name", () => {
    const safeDatePhrases = [
      "Dyrehaven 14. december",
      "Dyrehaven 14-16. december",
      "Dyrehaven 14–16. december",
      "Dyrehaven 14 - 16. december",
      "Skovparken 3. marts",
      "Møllegården 1. maj",
      "Dyrehaven 14. kl. 10",
      "Skovparken 3. klasse",
      "Birketoften 2. uge",
      "Tur til Solhaven 8. januar og Engparken 22. oktober.",
    ];
    for (const phrase of safeDatePhrases) {
      expect(scrubDanishAddressesAndPostalCodes(phrase)).toBe(phrase);
    }
  });

  it("still scrubs real Danish street addresses (including house ranges, units, and postal codes)", () => {
    expect(scrubDanishAddressesAndPostalCodes("Dyrehaven 14")).toBe(
      "[adresse]",
    );
    expect(scrubDanishAddressesAndPostalCodes("Dyrehaven 14, 2930")).toBe(
      "[adresse], 2930",
    );
    expect(
      scrubDanishAddressesAndPostalCodes("Dyrehaven 14, 2930 Klampenborg"),
    ).toBe("[adresse], [postnr by]");
    expect(scrubDanishAddressesAndPostalCodes("Skovparken 3B")).toBe(
      "[adresse]",
    );
    expect(scrubDanishAddressesAndPostalCodes("Vestergade 14B")).toBe(
      "[adresse]",
    );
    expect(scrubDanishAddressesAndPostalCodes("Søndergade 4B, 2. th")).toBe(
      "[adresse]",
    );
    expect(scrubDanishAddressesAndPostalCodes("Nørreallé 14A, st. tv.")).toBe(
      "[adresse].",
    );
    expect(scrubDanishAddressesAndPostalCodes("Dyrehaven 14-16")).toBe(
      "[adresse]",
    );
    expect(scrubDanishAddressesAndPostalCodes("Solhaven 15.")).toBe(
      "[adresse].",
    );
    expect(scrubDanishAddressesAndPostalCodes("Skovvej 12, 2. sal")).toBe(
      "[adresse]",
    );
    expect(
      scrubDanishAddressesAndPostalCodes("På Skovvej 12, 3. december."),
    ).toBe("På [adresse], 3. december.");
    expect(
      scrubDanishAddressesAndPostalCodes(
        "Vi mødes på Dyrehaven 14, 15. januar.",
      ),
    ).toBe("Vi mødes på [adresse], 15. januar.");
  });
});

describe("§8(c) PDF vs photo ONNX routing and OCR normalization parity", () => {
  it("routes PDF attachments as prose + normalizeOcr through ONNX gate while keeping image attachments on photo without ONNX", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const seenChunkCalls: Array<{
      sourceId?: string;
      source: "photo" | "prose";
      normalizeOcr?: boolean;
    }> = [];
    const seenOnnxInputs: string[][] = [];

    const classifySpy = vi.fn(async (texts: string[]) => {
      seenOnnxInputs.push(texts);
      return {
        available: true,
        backend: "CPU" as const,
        modelId: "skole-gate-da-v7",
        latencyMs: 12,
        noiseThreshold: 0.8,
        rescueThreshold: 0.85,
        results: texts.map((t) => {
          if (/vandresko/i.test(t)) {
            return mkScore("pakke", {
              stoej: 0.03,
              pakke: 0.94,
              opgave: 0.02,
              aendring: 0.01,
            });
          }
          return mkScore("stoej", {
            stoej: 0.96,
            pakke: 0.02,
            opgave: 0.01,
            aendring: 0.01,
          });
        }),
      };
    });

    const pdfOcrText = [
      "--- SIDE 1 ---",
      "Torsdag d. 3/12: Børnene har hygget sig i skoven.",
      "Det er en fordel med solide van-",
      "dresko på torsdag.",
      "Indbetal 150 kr. til klassekassen på MobilePay 4455AB senest fredag d. 4/12.",
    ].join("\n");

    const photoOcrText =
      "6 års fødselsdag fredag d. 4/12 kl. 14:00-17:00 på Skovvej 12. SU til 22334455.";

    const bridge = {
      ...base,
      classifySentencesOnnx: classifySpy,
      extractImageOrPdfText: vi.fn(async (req: { fileName?: string }) => ({
        ok: true,
        text: req.fileName?.endsWith(".pdf") ? pdfOcrText : photoOcrText,
        pages: 1,
        engine: req.fileName?.endsWith(".pdf") ? "pdfbox" : "mlkit",
      })),
    };

    const chunkCache = {};
    const actionSourceMap: Record<string, string> = {};
    const actionProducedBy: Record<
      string,
      "llm" | "llm+hybrid" | "onnx+hybrid" | "heuristic" | "calendar" | "ocr"
    > = {};
    const extracted: ExtractedAction[] = [];

    const runChunk = async (
      chunkParams: Parameters<
        Parameters<typeof processAttachmentOcr>[0]["runChunk"]
      >[0],
    ) => {
      seenChunkCalls.push({
        sourceId: chunkParams.sourceId,
        source: chunkParams.source,
        normalizeOcr: chunkParams.normalizeOcr,
      });
      return extractChunkWithCache({
        ...chunkParams,
        bridge,
        todayIso: TODAY,
        cache: chunkCache,
        useGemma: false,
        modelKey: "onnx-gate",
      });
    };

    await processAttachmentOcr({
      attachments: [
        {
          id: "att-pdf-1",
          name: "ugebrev.pdf",
          kind: "pdf",
          url: "https://media.aula.dk/files/ugebrev.pdf",
        },
        {
          id: "att-img-1",
          name: "seddel.jpg",
          kind: "image",
          url: "https://media.aula.dk/files/seddel.jpg",
        },
      ],
      sourceKey: "post:42",
      childName: "Freja",
      subjectHint: "Ugebrev",
      pubIso: TODAY,
      isRecent: true,
      bridge,
      attCache: {},
      attBudget: 6,
      thisWeek: WEEK,
      todayIso: TODAY,
      runChunk,
      actionSourceMap,
      actionProducedBy,
      extracted,
    });

    expect(seenChunkCalls).toEqual([
      {
        sourceId: "post:42#att:att-pdf-1",
        source: "prose",
        normalizeOcr: true,
      },
      {
        sourceId: "post:42#att:att-img-1",
        source: "photo",
        normalizeOcr: undefined,
      },
    ]);

    // ONNX gate ran ONCE (for the PDF only; image attachment stayed on photo path).
    expect(classifySpy).toHaveBeenCalledTimes(1);
    const onnxBatch = seenOnnxInputs[0] ?? [];
    // Soft line-wrap hyphenation ("van-\ndresko") was repaired via normalizeOcrText before ONNX rescue.
    expect(onnxBatch.some((t) => /vandresko/i.test(t))).toBe(true);
    expect(onnxBatch.some((t) => /--- SIDE 1 ---/.test(t))).toBe(false);

    const pdfRescued = extracted.find((a) => /vandresko/i.test(a.title));
    expect(pdfRescued).toBeDefined();
    expect(pdfRescued?.source).toBe("prose");
    if (pdfRescued) {
      expect(actionProducedBy[pdfRescued.id]).toBe("onnx+hybrid");
      expect(actionSourceMap[pdfRescued.id]).toBe("post:42");
    }

    const pdfMobilePay = extracted.find((a) => a.mobilePayBox === "4455AB");
    expect(pdfMobilePay).toBeDefined();

    const photoAction = extracted.find((a) => a.rsvpPhone === "22334455");
    expect(photoAction).toBeDefined();
    expect(photoAction?.source).toBe("photo");
    if (photoAction) {
      expect(actionProducedBy[photoAction.id]).toBe("ocr");
      expect(actionSourceMap[photoAction.id]).toBe("post:42");
    }
  });

  it("short-circuits garbled scanned-PDF OCR before LLM and ONNX and caches empty result", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const llmSpy = vi.fn(async () => ({
      available: true,
      modelName: "apple-foundation-models",
      output: '{"items":[]}',
    }));
    const onnxSpy = vi.fn(async () => ({
      available: true,
      modelId: "skole-gate-da-v7",
      latencyMs: 5,
      results: [],
    }));
    const bridge = {
      ...base,
      runLocalGemmaPrompt: llmSpy,
      classifySentencesOnnx: onnxSpy,
    };
    const cache = {};

    for (const garbled of ["MUT TAN CENEN", "•MUf fIN -SCENEN", "ARMY"]) {
      const res = await extractChunkWithCache({
        bridge,
        text: garbled,
        todayIso: TODAY,
        weekLabel: WEEK,
        sourceLabel: "scan.pdf",
        sourceId: `post:99#att:${garbled}`,
        source: "prose",
        normalizeOcr: true,
        publishedDateIso: TODAY,
        cache,
        useGemma: true,
        modelKey: "apple-foundation-models",
      });
      expect(res.actions).toHaveLength(0);
      expect(res.producedBy).toBe("ocr");
      expect(res.trace.outcome).toBe("ocr");
      expect(res.trace.source).toBe("prose");
    }

    expect(llmSpy).not.toHaveBeenCalled();
    expect(onnxSpy).not.toHaveBeenCalled();

    const cachedRepeat = await extractChunkWithCache({
      bridge,
      text: "MUT TAN CENEN",
      todayIso: TODAY,
      weekLabel: WEEK,
      sourceLabel: "scan.pdf",
      sourceId: "post:99#att:MUT TAN CENEN",
      source: "prose",
      normalizeOcr: true,
      publishedDateIso: TODAY,
      cache,
      useGemma: true,
      modelKey: "apple-foundation-models",
    });
    expect(cachedRepeat.cacheHit).toBe(true);
    expect(cachedRepeat.actions).toHaveLength(0);
  });

  it("produces distinct chunk cache keys for photo vs prose vs OCR-normalized prose", () => {
    const base = {
      versionCode: 62,
      modelKey: "onnx-gate",
      anchorDateIso: TODAY,
      todayIso: TODAY,
      child: "Freja",
      text: "Husk gummistøvler torsdag d. 3/12.",
    };
    const kPhoto = buildChunkCacheKey({ ...base, source: "photo" });
    const kProse = buildChunkCacheKey({ ...base, source: "prose" });
    const kPdfProse = buildChunkCacheKey({
      ...base,
      source: "prose",
      normalizeOcr: true,
    });
    expect(new Set([kPhoto, kProse, kPdfProse]).size).toBe(3);
  });
});
