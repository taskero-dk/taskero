import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, render } from "preact";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { extractSlipDrafts } from "../src/aula/slip-draft.ts";
import {
  parseDeviceLlmRuntimeInfo,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { IosEngineStatusCard } from "../src/components/IosEngineStatusCard.tsx";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import type { DeviceInfo } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";
import { withFakeDom } from "./ux-noise-dom-helper.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-26";

const IOS26_AI_DEV_INFO: DeviceInfo = {
  ramGb: 8,
  modelPath: "apple-intelligence://apple-foundation-models",
  sdkInt: 26,
  platform: "ios",
  osVersion: "26.0",
  hasCalendarPerm: true,
  hasNotificationPerm: true,
};

const IOS26_AI_LLM_INFO = {
  manufacturer: "Apple",
  model: "iPhone",
  sdkInt: 26,
  totalMemMb: 8192,
  availMemMb: null,
  lowMemory: false,
  activeModelKey: "apple-foundation-models",
  modelFormat: "foundation-models" as const,
  backend: "ANE" as const,
  gpuInitFailed: false,
  gpuInitError: null,
  lastInitMs: null,
  lastError: null,
};

describe("taskero-mobile iOS Apple Intelligence (FoundationModels)", () => {
  it("parses foundation-models ANE metadata via parseDeviceLlmRuntimeInfo", () => {
    expect(parseDeviceLlmRuntimeInfo(IOS26_AI_LLM_INFO)).toEqual(
      IOS26_AI_LLM_INFO,
    );
  });

  it("combines Apple Intelligence slip drafts with deterministic skole-parser phone & metadata", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const aiBridge: TaskeroBridge = {
      ...base,
      isAndroid: () => false,
      isIos: () => true,
      getPlatform: () => "ios",
      getDeviceInfo: async () => IOS26_AI_DEV_INFO,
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

  it("gates FoundationModels behind #available(iOS 26.0, *) with Danish locale and Swift background guards", () => {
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
    const dispatcherSwift = readFileSync(
      join(MOBILE_ROOT, "ios/Taskero/Services/TaskeroBridgeDispatcher.swift"),
      "utf8",
    );
    expect(dispatcherSwift).toContain(
      "isBackgroundSync: self.services.isBackgroundSyncActive",
    );
    expect(dispatcherSwift).toContain(
      "if aiState.isReady && !isBackgroundSync",
    );
    const coreMlTests = readFileSync(
      join(MOBILE_ROOT, "ios/TaskeroTests/CoreMlGateTests.swift"),
      "utf8",
    );
    expect(coreMlTests).toContain("isBackgroundSync: true");
  });

  it("renders IosEngineStatusCard opt-in toggle + badge states and Android sikkerhedsnet parity", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const iosBridge: TaskeroBridge = {
      ...base,
      isAndroid: () => false,
      isIos: () => true,
      getPlatform: () => "ios",
      getDeviceInfo: async () => IOS26_AI_DEV_INFO,
      getDeviceAndLlmInfo: async () => IOS26_AI_LLM_INFO,
      getOnnxGateStatus: async () => ({
        available: true,
        ready: true,
        modelId: "skole-gate-da-v7",
        version: 7,
        sizeBytes: 27_777_267,
        backend: "CoreML",
        lastLatencyMs: 9,
      }),
    };
    const diag = buildDemoState(TODAY).diagnostics;
    const toggled: boolean[] = [];

    await withFakeDom(async (root, _fire, flush) => {
      render(
        h(IosEngineStatusCard, {
          bridge: iosBridge,
          devInfo: IOS26_AI_DEV_INFO,
          diagnostics: { ...diag, aiEngine: "Dansk Hybrid + Core ML" },
          appleIntelligenceSyncEnabled: false,
          onToggleAppleIntelligenceSync: (v) => toggled.push(v),
        }),
        root as unknown as Element,
      );
      await flush();
      const offTxt = root.txt();
      expect(offTxt).toContain(
        "Apple Intelligence klar · slået fra til Aula-synk",
      );
      expect(offTxt).toContain("Lokalt dansk tekstfilter aktivt");
      expect(offTxt).not.toContain("sikkerhedsnet");
      const box = root.find(
        (n) => n.tagName === "INPUT" && n.attrs.type === "checkbox",
      )[0];
      expect(box?.checked).toBe(false);
      if (box) {
        box.checked = true;
        box.dispatch("change");
      }
      expect(toggled).toEqual([true]);

      render(
        h(IosEngineStatusCard, {
          bridge: iosBridge,
          devInfo: IOS26_AI_DEV_INFO,
          diagnostics: { ...diag, aiEngine: "Lokal Apple Intelligence" },
          appleIntelligenceSyncEnabled: true,
          onToggleAppleIntelligenceSync: (v) => toggled.push(v),
        }),
        root as unknown as Element,
      );
      await flush();
      const onTxt = root.txt();
      expect(onTxt).toContain(
        "Apple Intelligence aktiv til Aula-synk (eksperimentel)",
      );
      expect(onTxt).toContain("Lokalt dansk tekstfilter (sikkerhedsnet)");
      render(null, root as unknown as Element);
    });

    const mkAndroidBridge = (modelPath: string | null): TaskeroBridge => ({
      ...base,
      isAndroid: () => true,
      isIos: () => false,
      getPlatform: () => "android",
      getDeviceInfo: async () => ({
        ramGb: 8,
        modelPath,
        sdkInt: 35,
        platform: "android",
        hasCalendarPerm: true,
        hasNotificationPerm: true,
      }),
      getDeviceAndLlmInfo: async () => ({
        manufacturer: "Google",
        model: "Pixel 9",
        sdkInt: 35,
        totalMemMb: 8192,
        availMemMb: 3600,
        lowMemory: false,
        activeModelKey: modelPath ? "gemma.litertlm" : "skole-gate-da-v7",
        modelFormat: modelPath ? "litertlm" : "onnx-gate",
        backend: modelPath ? "GPU" : "CPU",
        gpuInitFailed: false,
        gpuInitError: null,
        lastInitMs: null,
        lastError: null,
      }),
      getOnnxGateStatus: async () => ({
        available: true,
        ready: true,
        modelId: "skole-gate-da-v7",
        version: 7,
        sizeBytes: 27_777_267,
        backend: "CPU",
        lastLatencyMs: 16,
      }),
    });

    await withFakeDom(async (root, _fire, flush) => {
      render(
        h(LocalGemmaCard, {
          bridge: mkAndroidBridge(null),
          devInfo: {
            ramGb: 8,
            modelPath: null,
            sdkInt: 35,
            hasCalendarPerm: true,
            hasNotificationPerm: true,
          },
          diagnostics: diag,
          onDeviceInfoChange: vi.fn(),
        }),
        root as unknown as Element,
      );
      await flush();
      expect(root.txt()).toContain("Lokalt dansk tekstfilter aktivt");

      render(
        h(LocalGemmaCard, {
          bridge: mkAndroidBridge("/data/local/gemma.litertlm"),
          devInfo: {
            ramGb: 8,
            modelPath: "/data/local/gemma.litertlm",
            sdkInt: 35,
            hasCalendarPerm: true,
            hasNotificationPerm: true,
          },
          diagnostics: { ...diag, aiEngine: "Lokal gemma.litertlm" },
          onDeviceInfoChange: vi.fn(),
        }),
        root as unknown as Element,
      );
      await flush();
      expect(root.txt()).toContain("Lokalt dansk tekstfilter (sikkerhedsnet)");
      render(null, root as unknown as Element);
    });
  });
});
