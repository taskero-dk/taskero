import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { mergeSyncedStatePreservingUserMutations } from "../src/aula/state-merge.ts";
import { resolveSyncRuntimeConfig } from "../src/aula/sync-channel-runner.ts";
import { parseHydratedState, syncLiveAula } from "../src/aula/sync-engine.ts";
import { classifyAiEngineKind } from "../src/aula/telemetry-types.ts";
import { buildBenchmarkBundlePayloadAsync } from "../src/auth/benchmark-bundle.ts";
import { runHeadlessSync } from "../src/bg-sync.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { BackgroundSyncReport, DeviceInfo } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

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

const COREML_GATE_STATUS = {
  available: true,
  ready: true,
  modelId: "skole-gate-da-v7",
  version: 7,
  sizeBytes: 27_777_267,
  backend: "CoreML" as const,
  lastLatencyMs: 9,
};

function makeIos26Bridge(opts?: {
  backgroundNativeNullsAi?: boolean;
  nativeStateJson?: string | null;
  onBgReport?: (r: BackgroundSyncReport) => void;
}) {
  const { bridge: base } = createFakeAulaBridge();
  const llmSpy = vi.fn(async (prompt: string) => ({
    available: true,
    modelName: "Apple Intelligence",
    output: JSON.stringify({
      items: [
        {
          date: "2026-11-27",
          type: "husk",
          title: "Medbring guf fredag",
          quote: prompt.includes("guf")
            ? "Juleklippedag fredag 27/11. Medbring guf."
            : "Husk skiftetøj og madpakke.",
        },
      ],
    }),
  }));
  const onnxSpy = vi.fn(async (texts: string[]) => ({
    available: true,
    backend: "CoreML" as const,
    modelId: "skole-gate-da-v7",
    latencyMs: 9,
    noiseThreshold: 0.8,
    rescueThreshold: 0.99,
    results: texts.map(() => ({
      label: "pakke" as const,
      confidence: 0.92,
      probs: { stoej: 0.04, pakke: 0.92, opgave: 0.03, aendring: 0.01 },
    })),
  }));
  const bgNull = opts?.backgroundNativeNullsAi === true;
  const bridge: TaskeroBridge = {
    ...base,
    isAndroid: () => false,
    isIos: () => true,
    getPlatform: () => "ios",
    getDeviceInfo: async () => ({
      ...IOS26_AI_DEV_INFO,
      modelPath: bgNull ? null : IOS26_AI_DEV_INFO.modelPath,
      backgroundSyncRunning: bgNull,
    }),
    getDeviceAndLlmInfo: async () =>
      bgNull
        ? {
            ...IOS26_AI_LLM_INFO,
            activeModelKey: "skole-gate-da-v7",
            modelFormat: "onnx-gate",
            backend: "CoreML",
          }
        : IOS26_AI_LLM_INFO,
    getOnnxGateStatus: async () => COREML_GATE_STATUS,
    classifySentencesOnnx: onnxSpy as TaskeroBridge["classifySentencesOnnx"],
    runLocalGemmaPrompt: llmSpy as TaskeroBridge["runLocalGemmaPrompt"],
    ...(opts?.nativeStateJson !== undefined
      ? { readNativeAppState: async () => opts.nativeStateJson ?? null }
      : {}),
    ...(opts?.onBgReport
      ? {
          reportBackgroundSyncResult: async (r: BackgroundSyncReport) => {
            opts.onBgReport?.(r);
          },
        }
      : {}),
  };
  return { bridge, llmSpy, onnxSpy };
}

describe("Taskero Valg A: uniform skole-parser -> SkoleGateV7 default across iOS 26+ & Android", () => {
  it("defaults iOS 26+ Aula sync to Core ML SkoleGateV7 without calling runLocalGemmaPrompt", async () => {
    const { bridge, llmSpy, onnxSpy } = makeIos26Bridge();
    const cfgOmitted = await resolveSyncRuntimeConfig(bridge);
    const cfgFalse = await resolveSyncRuntimeConfig(bridge, false, {
      appleIntelligenceSyncEnabled: false,
    });
    for (const cfg of [cfgOmitted, cfgFalse]) {
      expect(cfg).toMatchObject({
        useGemma: false,
        canRunLlmNow: false,
        onnxGateActive: true,
        onnxGateBackend: "CoreML",
        modelKey: "onnx-gate",
      });
      expect(cfg.runtimeDeviceInfo).toMatchObject({
        modelFormat: "onnx-gate",
        backend: "CoreML",
        activeModelKey: "skole-gate-da-v7",
      });
    }

    const synced = await syncLiveAula(buildDemoState(TODAY), bridge, TODAY, {
      skipPersist: true,
    });
    expect(llmSpy).toHaveBeenCalledTimes(0);
    expect(onnxSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(synced.diagnostics.aiEngine).toBe("Dansk Hybrid + Core ML");
    expect(synced.diagnostics.deviceInfo).toMatchObject({
      modelFormat: "onnx-gate",
      backend: "CoreML",
    });
    expect(
      classifyAiEngineKind(
        synced.diagnostics.aiEngine,
        synced.diagnostics.deviceInfo?.modelFormat,
      ),
    ).toBe("onnx_gate");
    expect(
      classifyAiEngineKind("Dansk Hybrid + Core ML", "foundation-models"),
    ).toBe("onnx_gate");

    const bundle = (await buildBenchmarkBundlePayloadAsync({
      state: synced,
      bridge,
      todayIso: TODAY,
    })) as {
      itemData: { platform: string; deviceInfo: { modelFormat: string } };
    };
    expect(bundle.itemData.platform).toBe("ios");
    expect(bundle.itemData.deviceInfo.modelFormat).toBe("onnx-gate");
  }, 20_000);

  it("activates Apple Intelligence on iOS 26+ foreground sync when explicitly opted in", async () => {
    const { bridge, llmSpy } = makeIos26Bridge();
    const cfgOptIn = await resolveSyncRuntimeConfig(bridge, false, {
      appleIntelligenceSyncEnabled: true,
    });
    expect(cfgOptIn).toMatchObject({
      useGemma: true,
      canRunLlmNow: true,
      onnxGateActive: false,
      modelKey: "apple-foundation-models",
    });
    expect(cfgOptIn.runtimeDeviceInfo).toMatchObject({
      modelFormat: "foundation-models",
      backend: "ANE",
    });

    const defaultSynced = await syncLiveAula(
      buildDemoState(TODAY),
      bridge,
      TODAY,
      { skipPersist: true },
    );
    const defaultKeys = new Set(Object.keys(defaultSynced.chunkActionCache));
    const synced = await syncLiveAula(
      { ...buildDemoState(TODAY), appleIntelligenceSyncEnabled: true },
      bridge,
      TODAY,
      { skipPersist: true },
    );
    expect(llmSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(synced.diagnostics.aiEngine).toContain("Apple Intelligence");
    expect(synced.diagnostics.deviceInfo?.modelFormat).toBe(
      "foundation-models",
    );
    const optInKeys = Object.keys(synced.chunkActionCache);
    expect(optInKeys.length).toBeGreaterThan(0);
    expect(optInKeys.some((k) => !defaultKeys.has(k))).toBe(true);
  }, 20_000);

  it("never invokes Apple Intelligence in background sync (Swift null + JS defense-in-depth + bg-sync.ts)", async () => {
    const swiftBg = makeIos26Bridge({ backgroundNativeNullsAi: true });
    expect(
      await resolveSyncRuntimeConfig(swiftBg.bridge, true, {
        appleIntelligenceSyncEnabled: true,
      }),
    ).toMatchObject({
      useGemma: false,
      canRunLlmNow: false,
      onnxGateActive: true,
      onnxGateBackend: "CoreML",
      modelKey: "onnx-gate",
    });

    const reports: BackgroundSyncReport[] = [];
    const hydratedBgState = {
      ...buildDemoState(TODAY),
      appleIntelligenceSyncEnabled: true,
    };
    const jsGuardBg = makeIos26Bridge({
      backgroundNativeNullsAi: false,
      nativeStateJson: JSON.stringify(hydratedBgState),
      onBgReport: (r) => reports.push(r),
    });
    await runHeadlessSync(jsGuardBg.bridge);
    expect(jsGuardBg.llmSpy).toHaveBeenCalledTimes(0);
    expect(jsGuardBg.onnxSpy.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(reports[0]).toMatchObject({
      ok: true,
      status: "synced",
      llmUsed: 0,
    });
  }, 20_000);

  it("preserves appleIntelligenceSyncEnabled across hydration and mid-sync merges and keeps Android parity", async () => {
    const base = buildDemoState(TODAY);
    expect(
      parseHydratedState(JSON.stringify(base))?.appleIntelligenceSyncEnabled,
    ).toBeUndefined();
    expect(
      parseHydratedState(
        JSON.stringify({ ...base, appleIntelligenceSyncEnabled: true }),
      )?.appleIntelligenceSyncEnabled,
    ).toBe(true);
    expect(
      parseHydratedState(
        JSON.stringify({ ...base, appleIntelligenceSyncEnabled: false }),
      )?.appleIntelligenceSyncEnabled,
    ).toBe(false);

    const merged = mergeSyncedStatePreservingUserMutations(
      { ...base, appleIntelligenceSyncEnabled: true },
      { ...base, appleIntelligenceSyncEnabled: false },
      { ...base, appleIntelligenceSyncEnabled: false },
    );
    expect(merged.appleIntelligenceSyncEnabled).toBe(true);

    const { bridge: fakeBase } = createFakeAulaBridge();
    const mkAndroid = (modelPath: string | null): TaskeroBridge => ({
      ...fakeBase,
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

    expect(await resolveSyncRuntimeConfig(mkAndroid(null))).toMatchObject({
      useGemma: false,
      canRunLlmNow: false,
      onnxGateActive: true,
      onnxGateBackend: "CPU",
      modelKey: "onnx-gate",
    });
    expect(
      await resolveSyncRuntimeConfig(mkAndroid("/data/local/gemma.litertlm")),
    ).toMatchObject({
      useGemma: true,
      canRunLlmNow: true,
      onnxGateActive: false,
      modelKey: "gemma.litertlm",
    });
  });
});
