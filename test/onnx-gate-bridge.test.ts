import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { OnnxGateScore } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { classifyAiEngineKind } from "../src/aula/telemetry-types.ts";
import { parseDeviceLlmRuntimeInfo } from "../src/bridge/native-bridge.ts";
import { IosEngineStatusCard } from "../src/components/IosEngineStatusCard.tsx";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import { OnnxGateStatusBadge } from "../src/components/OnnxGateStatusBadge.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const mkScore = (
  label: OnnxGateScore["label"],
  probs: OnnxGateScore["probs"],
): OnnxGateScore => ({
  label,
  confidence: probs[label],
  probs,
});

describe("taskero-mobile Android CPU ONNX gate bridge & chunk fusion", () => {
  it("parses onnx-gate runtime metadata and classifies engine kind cleanly", () => {
    const info = parseDeviceLlmRuntimeInfo({
      manufacturer: "Google",
      model: "Pixel",
      sdkInt: 35,
      totalMemMb: 8192,
      availMemMb: 3200,
      lowMemory: false,
      activeModelKey: "skole-gate-da-fp16.onnx",
      modelFormat: "onnx-gate",
      backend: "CPU",
      gpuInitFailed: false,
      gpuInitError: null,
      lastInitMs: null,
      lastError: null,
    });
    expect(info?.modelFormat).toBe("onnx-gate");
    expect(info?.backend).toBe("CPU");
    expect(classifyAiEngineKind("Dansk Hybrid + ONNX CPU", "onnx-gate")).toBe(
      "onnx_gate",
    );

    const badgeHtml = renderToString(
      h(OnnxGateStatusBadge, {
        status: {
          available: true,
          ready: true,
          modelId: "skole-gate-da-v1",
          sizeBytes: 26 * 1024 * 1024,
          backend: "CPU",
          lastLatencyMs: 18,
        },
        llmInfo: info,
      }),
    );
    expect(badgeHtml).toContain("Lokalt dansk tekstfilter aktivt");
    expect(badgeHtml).toContain("26 MB CPU");
    expect(badgeHtml).toContain("sidst 18 ms");
  });

  it("batches ONNX gate calls in extractChunkWithCache, shields noise, protects hard anchors, and rescues implicit tasks", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const classifySpy = vi.fn(async (texts: string[]) => ({
      available: true,
      modelId: "skole-gate-da-v1",
      latencyMs: 14,
      noiseThreshold: 0.82,
      rescueThreshold: 0.85,
      results: texts.map((t) => {
        if (/vandresko|boller/i.test(t)) {
          return mkScore("pakke", {
            stoej: 0.03,
            pakke: 0.91,
            opgave: 0.04,
            aendring: 0.02,
          });
        }
        return mkScore("stoej", {
          stoej: 0.95,
          pakke: 0.02,
          opgave: 0.02,
          aendring: 0.01,
        });
      }),
    }));

    const androidBridge = {
      ...base,
      classifySentencesOnnx: classifySpy,
    };

    const text = [
      "Torsdag d. 3/12: Børnene har hygget sig i skoven.",
      "Det er en fordel med solide vandresko på torsdag.",
      "Indbetal 150 kr. til klassekassen på MobilePay 4455AB senest fredag d. 4/12.",
    ].join("\n");

    const res = await extractChunkWithCache({
      bridge: androidBridge,
      text,
      todayIso: "2026-11-30",
      weekLabel: "2026-W49",
      sourceLabel: "EasyIQ ugeplan",
      child: "Freja",
      source: "prose",
      weekStartIso: "2026-11-30",
      cache: {},
      useGemma: false,
      modelKey: "onnx-gate",
    });

    expect(classifySpy).toHaveBeenCalledTimes(1);
    expect(res.engine).toBe("Dansk Hybrid + ONNX CPU");
    expect(res.producedBy).toBe("onnx+hybrid");
    expect(res.trace.ms).toBe(14);
    expect(res.actions.some((a) => a.mobilePayBox === "4455AB")).toBe(true);
    expect(res.actions.some((a) => /vandresko/i.test(a.title))).toBe(true);
    expect(res.actions.some((a) => /hygget/i.test(a.title))).toBe(false);
  });

  it("degrades cleanly to Dansk Hybrid-motor when classifySentencesOnnx is unavailable or throws", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const flakyBridge = {
      ...base,
      classifySentencesOnnx: async () => {
        throw new Error("ORT native error");
      },
    };
    const res = await extractChunkWithCache({
      bridge: flakyBridge,
      text: "Husk idrætstøj onsdag d. 2/12.",
      todayIso: "2026-11-30",
      weekLabel: "2026-W49",
      sourceLabel: "EasyIQ ugeplan",
      child: "Freja",
      source: "prose",
      weekStartIso: "2026-11-30",
      cache: {},
      useGemma: false,
      modelKey: "heuristic",
    });
    expect(res.engine).toBe("Dansk Hybrid-motor");
    expect(res.producedBy).toBe("heuristic");
    expect(res.actions).toHaveLength(1);

    const cardHtml = renderToString(
      h(LocalGemmaCard, {
        bridge: base,
        devInfo: {
          ramGb: 8,
          modelPath: null,
          sdkInt: 35,
          hasCalendarPerm: true,
          hasNotificationPerm: true,
        },
        diagnostics: {
          lastSyncAt: null,
          apiVersion: 25,
          channels: [],
          providers: [],
          cacheHits: 0,
          cacheMisses: 0,
          aiEngine: "Dansk Hybrid-motor",
          lastError: null,
          logLines: [],
        },
        onDeviceInfoChange: () => undefined,
      }),
    );
    expect(cardHtml).toContain("Dansk Hybrid-motor");
  });

  it("supports iOS CoreML backend metadata, engine string, and IosEngineStatusCard badge", async () => {
    const info = parseDeviceLlmRuntimeInfo({
      manufacturer: "Apple",
      model: "iPhone",
      sdkInt: 18,
      totalMemMb: 6144,
      availMemMb: 2800,
      lowMemory: false,
      activeModelKey: "SkoleGateV7",
      modelFormat: "onnx-gate",
      backend: "CoreML",
      gpuInitFailed: false,
      gpuInitError: null,
      lastInitMs: null,
      lastError: null,
    });
    expect(info).not.toBeNull();
    expect(info?.modelFormat).toBe("onnx-gate");
    expect(info?.backend).toBe("CoreML");
    expect(classifyAiEngineKind("Dansk Hybrid + Core ML", undefined)).toBe(
      "onnx_gate",
    );
    expect(
      classifyAiEngineKind(
        "Apple Intelligence + Dansk Hybrid",
        "foundation-models",
      ),
    ).toBe("apple_intelligence");

    const { bridge: base } = createFakeAulaBridge();
    const iosBridge = {
      ...base,
      classifySentencesOnnx: vi.fn(async (texts: string[]) => ({
        available: true,
        backend: "CoreML" as const,
        modelId: "skole-gate-da-v7",
        latencyMs: 9,
        noiseThreshold: 0.8,
        rescueThreshold: 0.99,
        results: texts.map(() =>
          mkScore("pakke", {
            stoej: 0.03,
            pakke: 0.94,
            opgave: 0.02,
            aendring: 0.01,
          }),
        ),
      })),
    };
    const extracted = await extractChunkWithCache({
      bridge: iosBridge,
      text: "Det er en fordel med solide gummistøvler på torsdag.",
      todayIso: "2026-11-30",
      weekLabel: "2026-W49",
      sourceLabel: "EasyIQ ugeplan",
      child: "Freja",
      source: "prose",
      weekStartIso: "2026-11-30",
      cache: {},
      useGemma: false,
      modelKey: "onnx-gate",
    });
    expect(extracted.producedBy).toBe("onnx+hybrid");
    expect(extracted.engine).toBe("Dansk Hybrid + Core ML");
    expect(extracted.trace.ms).toBe(9);

    const badgeHtml = renderToString(
      h(OnnxGateStatusBadge, {
        status: {
          available: true,
          ready: true,
          modelId: "skole-gate-da-v7",
          version: 7,
          sizeBytes: 27777267,
          backend: "CoreML",
          lastLatencyMs: 9,
        },
        llmInfo: info,
      }),
    );
    expect(badgeHtml).toContain("Lokalt dansk tekstfilter aktivt");
    expect(badgeHtml).toContain("~26 MB Core ML (ANE/CPU)");
    expect(badgeHtml).toContain("sidst 9 ms");

    const iosHtml = renderToString(
      h(IosEngineStatusCard, {
        devInfo: {
          ramGb: 6,
          modelPath: null,
          sdkInt: 18,
          osVersion: "18.2",
          hasCalendarPerm: true,
          hasNotificationPerm: true,
        },
        diagnostics: {
          lastSyncAt: null,
          apiVersion: 25,
          channels: [],
          providers: [],
          cacheHits: 0,
          cacheMisses: 0,
          aiEngine: "Apple Vision + Dansk Hybrid",
          lastError: null,
          logLines: [],
        },
      }),
    );
    expect(iosHtml).toContain("Apple Vision + Dansk Hybrid");
  });

  it("ships v7-fp16 model metadata and iOS Core ML gate files without committed weights", () => {
    const mobileRoot = resolve(import.meta.dirname, "..");
    const modelsDir = resolve(mobileRoot, "android/app/src/main/assets/models");
    const meta = JSON.parse(
      readFileSync(resolve(modelsDir, "model_meta.json"), "utf8"),
    ) as {
      modelId: string;
      version: number;
      modelFile: string;
      fp16Asset?: string;
      iosModelName: string;
      iosReleaseTag: string;
      fp32Asset: string;
      fp32Sha256: string;
      sha256: string;
      sizeBytes: number;
      noiseThreshold: number;
      rescueThreshold: number;
    };
    expect(meta.modelId).toBe("skole-gate-da-v7");
    expect(meta.version).toBe(7);
    expect(meta.modelFile).toBe("skole-gate-da-fp16.onnx");
    expect(meta.fp16Asset).toBe("skole-gate-v7-fp16.onnx");
    expect(meta.iosModelName).toBe("SkoleGateV7");
    expect(meta.iosReleaseTag).toBe("skole-gate-v7-assets");
    expect(meta.fp32Asset).toBe("skole-gate-v7-fp16.onnx");
    expect(meta.fp32Sha256).toBe(
      "3db5377f3caa9bf9ac68717efe2b14feb635b0a167ff8502be23057286cdc239",
    );
    expect(meta.sizeBytes).toBe(27777267);
    expect(meta.sha256).toBe(
      "3db5377f3caa9bf9ac68717efe2b14feb635b0a167ff8502be23057286cdc239",
    );
    expect(meta.noiseThreshold).toBe(0.8);
    expect(meta.rescueThreshold).toBe(0.99);

    const iosRoot = resolve(mobileRoot, "ios");
    const projectYml = readFileSync(resolve(iosRoot, "project.yml"), "utf8");
    expect(projectYml).toContain("Taskero/Resources/models");
    expect(existsSync(resolve(modelsDir, "vocab.txt"))).toBe(true);
    const iosModelsDir = resolve(iosRoot, "Taskero/Resources/models");
    if (existsSync(iosModelsDir)) {
      expect(existsSync(resolve(iosModelsDir, "model_meta.json"))).toBe(true);
      expect(existsSync(resolve(iosModelsDir, "vocab.txt"))).toBe(true);
      const iosModelEntries = readdirSync(iosModelsDir);
      expect(
        iosModelEntries.some((f) => /\.(onnx|pt|mlpackage|mlmodelc)$/i.test(f)),
      ).toBe(false);
    }
    expect(
      existsSync(resolve(iosRoot, "Taskero/Services/WordPieceTokenizer.swift")),
    ).toBe(true);
    expect(
      existsSync(resolve(iosRoot, "Taskero/Services/CoreMlGateEngine.swift")),
    ).toBe(true);
    expect(
      existsSync(resolve(iosRoot, "TaskeroTests/CoreMlGateTests.swift")),
    ).toBe(true);
    const coreMlTestsSwift = readFileSync(
      resolve(iosRoot, "TaskeroTests/CoreMlGateTests.swift"),
      "utf8",
    );
    expect(coreMlTestsSwift).toMatch(
      new RegExp(`status\\["version"\\][^\\n]*,\\s*${meta.version}\\)`),
    );
    expect(coreMlTestsSwift).toMatch(
      new RegExp(
        `status\\["noiseThreshold"\\][^\\n]*,\\s*${meta.noiseThreshold.toFixed(1)}0?,`,
      ),
    );
    expect(coreMlTestsSwift).toMatch(
      new RegExp(
        `status\\["rescueThreshold"\\][^\\n]*,\\s*${meta.rescueThreshold},`,
      ),
    );
    const dispatcherSwift = readFileSync(
      resolve(iosRoot, "Taskero/Services/TaskeroBridgeDispatcher.swift"),
      "utf8",
    );
    expect(dispatcherSwift).toContain("services.gateEngine.getStatusDict()");
    expect(dispatcherSwift).toContain("services.gateEngine.classifyBatch");

    const modelEntries = readdirSync(modelsDir);
    expect(
      modelEntries.some((f) => /\.(onnx|pt|mlpackage|mlmodelc)$/i.test(f)),
    ).toBe(false);
    const iosServicesEntries = readdirSync(
      resolve(iosRoot, "Taskero/Services"),
    );
    expect(
      iosServicesEntries.some((f) =>
        /\.(onnx|pt|mlpackage|mlmodelc)$/i.test(f),
      ),
    ).toBe(false);
  });
});
