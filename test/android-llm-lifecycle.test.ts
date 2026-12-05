import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import type { DeviceLlmRuntimeInfo } from "../src/bridge/bridge-types.ts";
import {
  GEMMA_E2B_MODEL,
  LOCAL_MODEL_CATALOG,
} from "../src/bridge/browser-fallback-bridge.ts";
import {
  createBrowserFallbackBridge,
  nativeBridge,
  parseDeviceLlmRuntimeInfo,
  parseLlmRuntimeStatusEvent,
} from "../src/bridge/native-bridge.ts";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import { ModelCatalogPicker } from "../src/components/ModelCatalogPicker.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

describe("Android local LLM lifecycle, runtime info bridge & fallback defaults", () => {
  it("browser fallback bridge returns null for getDeviceAndLlmInfo and keeps Dansk Hybrid default", async () => {
    const fb = createBrowserFallbackBridge();
    expect(await fb.getDeviceAndLlmInfo()).toBeNull();

    const { bridge } = createFakeAulaBridge();
    const state = await syncLiveAula(
      buildDemoState("2026-11-27"),
      bridge,
      "2026-11-27",
    );
    expect(state.diagnostics.aiEngine).toBe("Dansk Hybrid-motor");
    expect(await bridge.getDeviceAndLlmInfo()).toBeNull();
  });

  it("parses Android getDeviceAndLlmInfo JSON strings and rejects malformed or unknown payloads", () => {
    const rawLitertJson = JSON.stringify({
      manufacturer: "Samsung",
      model: "SM-S928B",
      sdkInt: 35,
      totalMemMb: 12288,
      availMemMb: 4920,
      lowMemory: false,
      activeModelKey: "gemma-4-E4B-it.litertlm",
      modelFormat: "litertlm",
      backend: "CPU",
      gpuInitFailed: true,
      gpuInitError: "OpenCL: libOpenCL_pixel.so not found",
      lastInitMs: 68420,
      lastError: 'Fejl "i" linje\nny',
    });

    const parsed: DeviceLlmRuntimeInfo | null =
      parseDeviceLlmRuntimeInfo(rawLitertJson);
    expect(parsed).toEqual({
      manufacturer: "Samsung",
      model: "SM-S928B",
      sdkInt: 35,
      totalMemMb: 12288,
      availMemMb: 4920,
      lowMemory: false,
      activeModelKey: "gemma-4-E4B-it.litertlm",
      modelFormat: "litertlm",
      backend: "CPU",
      gpuInitFailed: true,
      gpuInitError: "OpenCL: libOpenCL_pixel.so not found",
      lastInitMs: 68420,
      lastError: 'Fejl "i" linje\nny',
    });

    const ggufJson = JSON.stringify({
      manufacturer: "Google",
      model: "Pixel 8",
      sdkInt: 34,
      totalMemMb: 8192,
      availMemMb: null,
      lowMemory: null,
      activeModelKey: "dfm-mimir-v1.8-q4_k_m.gguf",
      modelFormat: "gguf",
      backend: "CPU",
      gpuInitFailed: false,
      lastInitMs: 1250,
      lastError: null,
    });
    expect(parseDeviceLlmRuntimeInfo(ggufJson)).toMatchObject({
      modelFormat: "gguf",
      backend: "CPU",
      availMemMb: null,
      lowMemory: null,
      gpuInitError: null,
      lastError: null,
    });

    expect(parseDeviceLlmRuntimeInfo(null)).toBeNull();
    expect(parseDeviceLlmRuntimeInfo("")).toBeNull();
    expect(parseDeviceLlmRuntimeInfo("{bad-json")).toBeNull();
    expect(parseDeviceLlmRuntimeInfo("[]")).toBeNull();
    expect(
      parseDeviceLlmRuntimeInfo(
        JSON.stringify({ error: "Unknown bridge method: getDeviceAndLlmInfo" }),
      ),
    ).toBeNull();
  });

  it("invokes TaskeroNative.callAsync for getDeviceAndLlmInfo and returns parsed runtime info", async () => {
    const g = globalThis as unknown as { window?: Record<string, unknown> };
    const prevWindow = g.window;
    const calls: Array<{ callId: string; method: string; argsJson: string }> =
      [];

    const fakeWindow: Record<string, unknown> = {
      TaskeroNative: {
        platform: "android",
        callAsync(callId: string, method: string, argsJson: string) {
          calls.push({ callId, method, argsJson });
          const resolver = fakeWindow.__taskeroResolve as (
            id: string,
            json: string,
          ) => void;
          if (method === "getDeviceAndLlmInfo") {
            resolver(
              callId,
              JSON.stringify({
                ok: true,
                result: JSON.stringify({
                  manufacturer: "OnePlus",
                  model: "CPH2581",
                  sdkInt: 35,
                  totalMemMb: 16384,
                  availMemMb: 7100,
                  lowMemory: false,
                  activeModelKey: "gemma-4-E4B-it.litertlm",
                  modelFormat: "litertlm",
                  backend: "GPU",
                  gpuInitFailed: false,
                  gpuInitError: null,
                  lastInitMs: 41200,
                  lastError: null,
                }),
              }),
            );
          }
        },
      },
    };
    g.window = fakeWindow;

    try {
      const info = await nativeBridge.getDeviceAndLlmInfo();
      expect(calls).toHaveLength(1);
      expect(calls[0]?.method).toBe("getDeviceAndLlmInfo");
      expect(info).toEqual({
        manufacturer: "OnePlus",
        model: "CPH2581",
        sdkInt: 35,
        totalMemMb: 16384,
        availMemMb: 7100,
        lowMemory: false,
        activeModelKey: "gemma-4-E4B-it.litertlm",
        modelFormat: "litertlm",
        backend: "GPU",
        gpuInitFailed: false,
        gpuInitError: null,
        lastInitMs: 41200,
        lastError: null,
      });
    } finally {
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
    }
  });

  it("allows runLocalGemmaPrompt bridge call to span cold init + prompt (>150s) before JS timeout", async () => {
    vi.useFakeTimers();
    const g = globalThis as unknown as { window?: Record<string, unknown> };
    const prevWindow = g.window;

    const fakeWindow: Record<string, unknown> = {
      TaskeroNative: {
        platform: "android",
        callAsync(callId: string, _method: string, _argsJson: string) {
          setTimeout(() => {
            const resolver = fakeWindow.__taskeroResolve as (
              id: string,
              json: string,
            ) => void;
            resolver(
              callId,
              JSON.stringify({
                ok: true,
                result: {
                  available: true,
                  output: '{"items":[]}',
                  modelName: "Gemma 4 E4B (GPU)",
                },
              }),
            );
          }, 158_000);
        },
      },
    };
    g.window = fakeWindow;

    try {
      const promise = nativeBridge.runLocalGemmaPrompt("test prompt");
      await vi.advanceTimersByTimeAsync(158_000);
      await expect(promise).resolves.toEqual({
        available: true,
        output: '{"items":[]}',
        modelName: "Gemma 4 E4B (GPU)",
      });
    } finally {
      vi.useRealTimers();
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
    }
  });

  it("parses cold-init llm_runtime_status events and ignores unrelated events", () => {
    expect(
      parseLlmRuntimeStatusEvent({
        type: "llm_runtime_status",
        phase: "initializing",
        message: "Forbereder lokal AI-model...",
      }),
    ).toEqual({
      phase: "initializing",
      message: "Forbereder lokal AI-model...",
    });

    expect(
      parseLlmRuntimeStatusEvent({
        type: "llm_runtime_status",
        phase: "ready",
        message: null,
      }),
    ).toEqual({ phase: "ready", message: null });

    expect(
      parseLlmRuntimeStatusEvent({
        type: "gemma_model_progress",
        state: "downloading",
      }),
    ).toBeNull();
  });

  it("badges Dansk Hybrid-motor as recommended default, features Gemma E2B ahead of E4B, and collapses Mimir CPU", () => {
    const { bridge } = createFakeAulaBridge();
    const state = buildDemoState("2026-11-26");
    const cardHtml = renderToString(
      h(LocalGemmaCard, {
        bridge,
        devInfo: {
          ramGb: 12,
          modelPath: null,
          sdkInt: 35,
          hasCalendarPerm: false,
          hasNotificationPerm: false,
        },
        diagnostics: state.diagnostics,
        onDeviceInfoChange: () => undefined,
      }),
    );
    expect(cardHtml).toContain("Dansk Hybrid-motor");
    expect(cardHtml).toContain("Hurtigst · &lt; 50 ms");
    expect(cardHtml).toContain("Anbefalet standard");
    expect(cardHtml).toContain(
      "Vis eksperimentelle modeller (langsommere på mobil)",
    );
    expect(cardHtml).not.toContain("DFM Mimir v1.8");

    const pickerHtml = renderToString(
      h(ModelCatalogPicker, {
        catalog: LOCAL_MODEL_CATALOG,
        selectedId: GEMMA_E2B_MODEL.id,
        onSelect: () => undefined,
      }),
    );
    const e2bIdx = pickerHtml.indexOf("Gemma 4 E2B");
    const e4bIdx = pickerHtml.indexOf("Gemma 4 E4B");
    expect(e2bIdx).toBeGreaterThan(-1);
    expect(e4bIdx).toBeGreaterThan(e2bIdx);
    expect(pickerHtml).not.toContain("DFM Mimir v1.8");
  });
});
