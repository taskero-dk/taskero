import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { extractChunkWithCache } from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  buildBenchmarkBundlePayload,
  buildBenchmarkBundlePayloadAsync,
  resolveBundlePlatform,
} from "../src/auth/benchmark-bundle.ts";
import type { DeviceLlmRuntimeInfo } from "../src/bridge/native-bridge.ts";
import type { TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const FLYER =
  "JULE ELEVRÅDSDAG PÅ EKSEMPELSKOLEN FORSKELLIGT PROGRAM 9 DEC HALLOWEEN UGE? NEJ JULE UGE!! KOM OG VÆR MED Medbring: nissehue, en kop til varm kakao og eventuelt en lille gave på maks 20 kr til pakkeleg";

const makeDevInfo = (
  over: Partial<DeviceLlmRuntimeInfo> = {},
): DeviceLlmRuntimeInfo => ({
  manufacturer: "Apple",
  model: "iPhone",
  sdkInt: 26,
  totalMemMb: 8192,
  availMemMb: 4096,
  lowMemory: false,
  activeModelKey: null,
  modelFormat: "none",
  backend: "none",
  gpuInitFailed: false,
  gpuInitError: null,
  lastInitMs: null,
  lastError: null,
  ...over,
});

const llmItem = (date: string, title: string, quote: string) =>
  JSON.stringify({
    items: [
      {
        date_text: null,
        date,
        deadline: null,
        type: "husk",
        title,
        time_place: null,
        rsvp_or_pay: null,
        quote,
      },
    ],
  });

describe("Build 42 iPhone LLM past-year rescue & bundle platform resolution", () => {
  it("rescues expired-year LLM hallucinations via heuristic fallback and updates cache", async () => {
    const { bridge } = createFakeAulaBridge();
    let llmCalls = 0;
    const cache: Record<string, ExtractedAction[]> = {};
    const llmBridge = {
      ...bridge,
      runLocalGemmaPrompt: async () => {
        llmCalls += 1;
        return {
          available: true,
          modelName: "Apple Intelligence",
          output: llmItem(
            "2025-12-09",
            "Jule elevrådsdag - medbring nissehue",
            "Jule elevrådsdag - medbring nissehue",
          ),
        };
      },
    };
    const req = {
      bridge: llmBridge,
      text: FLYER,
      todayIso: TODAY,
      publishedDateIso: "2026-11-28",
      weekLabel: "2026-W49",
      sourceLabel: "Aula-opslag",
      source: "photo" as const,
      cache,
      useGemma: true,
      modelKey: "apple-foundation-models",
    };

    const first = await extractChunkWithCache(req);
    expect(llmCalls).toBe(1);
    expect(first.actions.length).toBeGreaterThan(0);
    expect(first.actions[0]?.date).toBe("2026-12-09");
    expect(first.producedBy).toBe("ocr");
    expect(first.actionProducedBy[first.actions[0]?.id ?? ""]).toBe("ocr");
    expect(cache[first.cacheKey]).toEqual(first.actions);

    const second = await extractChunkWithCache(req);
    expect([second.cacheHit, llmCalls, second.actions[0]?.date]).toEqual([
      true,
      1,
      "2026-12-09",
    ]);
  });

  it("keeps genuinely expired past events empty even when LLM emits past actions", async () => {
    const { bridge } = createFakeAulaBridge();
    const res = await extractChunkWithCache({
      bridge: {
        ...bridge,
        runLocalGemmaPrompt: async () => ({
          available: true,
          modelName: "Apple Intelligence",
          output: llmItem(
            "2026-11-27",
            "Vejarbejde ved skolen",
            "Vejarbejde 26.-27. november: husk alternativ rute.",
          ),
        }),
      },
      text: "Vejarbejde 26.-27. november: vejen ved skolen er spærret, husk alternativ rute.",
      todayIso: TODAY,
      publishedDateIso: "2026-11-25",
      weekLabel: "2026-W48",
      sourceLabel: "Aula-opslag",
      source: "post",
      cache: {},
      useGemma: true,
      modelKey: "apple-foundation-models",
    });

    expect(res.actions).toEqual([]);
    expect(res.trace.actionCount).toBe(0);
  });

  it("resolves itemData.platform === 'ios' for Apple/iPhone deviceInfo while preserving Android and Web", async () => {
    const base = buildDemoState(TODAY);
    const iosBundle = buildBenchmarkBundlePayload(base, TODAY, true, {
      deviceInfo: makeDevInfo({
        manufacturer: "Apple",
        model: "iPhone",
        sdkInt: 26,
      }),
    }) as { itemData: { platform: string } };
    expect(iosBundle.itemData.platform).toBe("ios");

    expect([
      resolveBundlePlatform(
        {},
        makeDevInfo({ manufacturer: "", model: "iPad14,3", sdkInt: 18 }),
      ),
      resolveBundlePlatform(
        {},
        makeDevInfo({ manufacturer: "Apple Inc.", model: "iPhone17,1" }),
      ),
      resolveBundlePlatform({ modelFormat: "foundation-models" }),
      resolveBundlePlatform({}, null, "Apple Intelligence"),
      resolveBundlePlatform({
        platform: "web",
        deviceInfo: makeDevInfo({ manufacturer: "Apple", model: "iPhone" }),
      }),
    ]).toEqual(["ios", "ios", "ios", "ios", "ios"]);

    expect([
      resolveBundlePlatform(
        {},
        makeDevInfo({ manufacturer: "Google", model: "Pixel 9", sdkInt: 35 }),
      ),
      resolveBundlePlatform(
        { platform: "android" },
        makeDevInfo({ manufacturer: "Apple", model: "iPhone" }),
      ),
      resolveBundlePlatform({ platform: "web" }, null),
      resolveBundlePlatform({}, null),
    ]).toEqual(["android", "android", "web", "web"]);

    const { bridge } = createFakeAulaBridge();
    const iosState: TaskeroAppState = {
      ...base,
      diagnostics: {
        ...base.diagnostics,
        aiEngine: "Apple Intelligence",
        deviceInfo: makeDevInfo({ modelFormat: "foundation-models" }),
      } as TaskeroAppState["diagnostics"],
    };
    const asyncIos = (await buildBenchmarkBundlePayloadAsync({
      state: iosState,
      bridge: {
        ...bridge,
        isAndroid: () => false,
        isIos: () => true,
        getPlatform: () => "ios",
        getDeviceAndLlmInfo: async () => makeDevInfo(),
      },
      todayIso: TODAY,
      anonymize: true,
    })) as { itemData: { platform: string } };
    expect(asyncIos.itemData.platform).toBe("ios");
  });
});
