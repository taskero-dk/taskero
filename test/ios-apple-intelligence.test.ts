import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractSlipDrafts } from "../src/aula/slip-draft.ts";
import { parseDeviceLlmRuntimeInfo } from "../src/bridge/native-bridge.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("taskero-mobile iOS Apple Intelligence (FoundationModels)", () => {
  it("parses foundation-models ANE metadata via parseDeviceLlmRuntimeInfo", () => {
    const parsed = parseDeviceLlmRuntimeInfo({
      manufacturer: "Apple",
      model: "iPhone",
      sdkInt: 26,
      totalMemMb: 8192,
      availMemMb: null,
      lowMemory: false,
      activeModelKey: "apple-foundation-models",
      modelFormat: "foundation-models",
      backend: "ANE",
      gpuInitFailed: false,
      gpuInitError: null,
      lastInitMs: null,
      lastError: null,
    });
    expect(parsed).toEqual({
      manufacturer: "Apple",
      model: "iPhone",
      sdkInt: 26,
      totalMemMb: 8192,
      availMemMb: null,
      lowMemory: false,
      activeModelKey: "apple-foundation-models",
      modelFormat: "foundation-models",
      backend: "ANE",
      gpuInitFailed: false,
      gpuInitError: null,
      lastInitMs: null,
      lastError: null,
    });
  });

  it("combines Apple Intelligence slip drafts with deterministic skole-parser phone & metadata", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const aiBridge = {
      ...base,
      isAndroid: () => false,
      isIos: () => true,
      getPlatform: () => "ios" as const,
      getDeviceInfo: async () => ({
        ramGb: 8,
        modelPath: "apple-intelligence://apple-foundation-models",
        sdkInt: 26,
        platform: "ios" as const,
        osVersion: "26.0",
        hasCalendarPerm: true,
        hasNotificationPerm: true,
      }),
      runLocalGemmaPrompt: async () => ({
        available: true,
        modelName: "Apple Intelligence",
        output: JSON.stringify({
          ocrText: "Fødselsdag hos Noah 5/12 kl. 14:00 · SU 20304050",
          actions: [
            {
              type: "foedselsdag",
              title: "Noahs fødselsdag",
              date: "2026-12-05",
              deadline: null,
              timePlace: "kl. 14:00",
              quote: "Fødselsdag hos Noah",
            },
          ],
        }),
      }),
    };

    const res = await extractSlipDrafts({
      bridge: aiBridge,
      text: "Fødselsdag hos Noah 5/12 kl. 14:00 · SU 20304050",
      todayIso: "2026-11-28",
    });

    expect(res.engineLabel).toBe("Lokal AI (Apple Intelligence)");
    expect(res.drafts.length).toBeGreaterThanOrEqual(1);
    expect(res.drafts[0]?.rsvpPhone).toBe("20304050");
  });

  it("gates FoundationModels behind #available(iOS 26.0, *) with Danish locale and background guards", () => {
    const bridgeSwift = readFileSync(
      join(MOBILE_ROOT, "ios/Taskero/Services/AppleIntelligenceBridge.swift"),
      "utf8",
    );
    for (const token of [
      "#if canImport(FoundationModels)",
      "#available(iOS 26.0, *)",
      "SystemLanguageModel.default",
      "supportsLocale",
      "LanguageModelSession",
      "GenerationOptions",
      "isBackgroundSync",
    ]) {
      expect(bridgeSwift).toContain(token);
    }
  });
});
