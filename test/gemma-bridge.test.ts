import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import {
  fetchActiveLocalModel,
  fetchLocalModelCatalog,
} from "../src/auth/model-manifest-api.ts";
import {
  createBrowserFallbackBridge,
  DANISH_LOCAL_MODEL,
  DEFAULT_LOCAL_MODEL,
  GEMMA_E2B_MODEL,
  GEMMA_MODEL_DOWNLOAD_URL,
} from "../src/bridge/browser-fallback-bridge.ts";
import type { LocalModelSpec } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

describe("Taskero mobile swappable local model bridge and sync integration", () => {
  it("exposes local model management methods and accepts custom open-source specs", async () => {
    const bridge = createBrowserFallbackBridge();
    const status = await bridge.getGemmaModelStatus();

    expect(status.state).toBe("idle");
    expect(status.downloadUrl).toBe(GEMMA_MODEL_DOWNLOAD_URL);
    expect(status.downloadUrl).toContain("gemma-4-E4B-it.litertlm");
    expect(status.totalBytes).toBeGreaterThan(3_000_000_000);

    const qwenSpec: LocalModelSpec = {
      ...DEFAULT_LOCAL_MODEL,
      id: "qwen3-4b-it",
      name: "Qwen 3 4B (LiteRT-LM)",
      fileName: "qwen3-4b-it.litertlm",
      downloadUrl:
        "https://huggingface.co/litert-community/Qwen3-4B-it/resolve/main/qwen3-4b-it.litertlm?download=true",
      sizeBytes: 2_850_000_000,
      sizeLabel: "2,7 GB",
    };

    const startRes = await bridge.startGemmaModelDownload(false, qwenSpec);
    expect(startRes.ok).toBe(false);
    expect(await bridge.cancelGemmaModelDownload(false)).toEqual({ ok: true });
    expect(await bridge.deleteLocalGemmaModel()).toEqual({ ok: true });
  });

  it("fetches swapped open-source model manifest from taskero.dk and falls back cleanly when offline", async () => {
    const { bridge } = createFakeAulaBridge();
    const swappedModel: LocalModelSpec = {
      ...DEFAULT_LOCAL_MODEL,
      id: "qwen3-4b-it",
      name: "Qwen 3 4B (LiteRT-LM)",
      fileName: "qwen3-4b-it.litertlm",
      repoId: "litert-community/Qwen3-4B-it",
      downloadUrl:
        "https://huggingface.co/litert-community/Qwen3-4B-it/resolve/main/qwen3-4b-it.litertlm?download=true",
      modelCardUrl: "https://huggingface.co/litert-community/Qwen3-4B-it",
      sizeBytes: 2_850_000_000,
      sizeLabel: "2,7 GB",
    };

    const manifestBridge = {
      ...bridge,
      aulaHttpRequest: async (req: { url: string }) => {
        if (req.url.endsWith("/api/model-manifest")) {
          return {
            status: 200,
            body: JSON.stringify({
              ok: true,
              source: "kv",
              model: swappedModel,
            }),
          };
        }
        return { status: 404, body: "" };
      },
    };
    expect(await fetchActiveLocalModel(manifestBridge)).toEqual(swappedModel);

    const offlineBridge = {
      ...bridge,
      aulaHttpRequest: async () => {
        throw new Error("Offline");
      },
    };
    expect(await fetchActiveLocalModel(offlineBridge)).toEqual(GEMMA_E2B_MODEL);

    const singleRemoteCatalog = await fetchLocalModelCatalog(manifestBridge);
    expect(singleRemoteCatalog.map((m) => m.id)).toContain("qwen3-4b-it");
    expect(singleRemoteCatalog.map((m) => m.id)).toContain(
      DANISH_LOCAL_MODEL.id,
    );
    expect(
      (await fetchLocalModelCatalog(offlineBridge)).map((m) => m.id),
    ).toEqual([
      GEMMA_E2B_MODEL.id,
      DEFAULT_LOCAL_MODEL.id,
      DANISH_LOCAL_MODEL.id,
    ]);

    const defaultServerBridge = {
      ...bridge,
      aulaHttpRequest: async (req: { url: string }) => {
        if (req.url.endsWith("/api/model-manifest")) {
          return {
            status: 200,
            body: JSON.stringify({
              ok: true,
              source: "default",
              model: DEFAULT_LOCAL_MODEL,
              models: [DEFAULT_LOCAL_MODEL, DANISH_LOCAL_MODEL],
            }),
          };
        }
        return { status: 404, body: "" };
      },
    };
    expect(
      (await fetchLocalModelCatalog(defaultServerBridge)).map((m) => m.id),
    ).toEqual([
      GEMMA_E2B_MODEL.id,
      DEFAULT_LOCAL_MODEL.id,
      DANISH_LOCAL_MODEL.id,
    ]);
  });

  it("supports .gguf modelPath through the unified native prompt bridge", async () => {
    const { bridge } = createFakeAulaBridge();
    const ggufBridge = {
      ...bridge,
      getDeviceInfo: async () => ({
        ramGb: 8,
        modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
        sdkInt: 35,
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      runLocalGemmaPrompt: async () => ({
        available: true,
        modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
        output: JSON.stringify({ items: [] }),
      }),
    };
    const res = await syncLiveAula(
      buildDemoState("2026-11-26"),
      ggufBridge,
      "2026-11-26",
    );
    expect(res.actions.length).toBeGreaterThan(0);
  });

  it("uses runLocalGemmaPrompt when modelPath is present and falls back cleanly on unavailable", async () => {
    const prompts: string[] = [];
    const { bridge } = createFakeAulaBridge();
    const gemmaBridge = {
      ...bridge,
      getDeviceInfo: async () => ({
        ramGb: 12,
        modelPath: "/data/user/0/dk.taskero.app/files/qwen3-4b-it.litertlm",
        sdkInt: 35,
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      runLocalGemmaPrompt: async (prompt: string) => {
        prompts.push(prompt);
        return {
          available: true,
          modelName: "Qwen 3 4B (LiteRT-LM) (GPU)",
          output: JSON.stringify({
            items: [
              {
                date_text: "fredag 27/11",
                date: "2026-11-27",
                deadline: null,
                type: "husk",
                title: "Medbring juleguf til klip",
                time_place: "09:00",
                rsvp_or_pay: null,
                quote: "Juleklippedag fredag 27/11. Medbring guf.",
              },
            ],
          }),
        };
      },
    };

    const next = await syncLiveAula(
      buildDemoState("2026-11-26"),
      gemmaBridge,
      "2026-11-26",
    );
    expect(prompts.length).toBeGreaterThan(0);
    expect(next.diagnostics.aiEngine).toBe("Lokal Qwen 3 4B (LiteRT-LM) (GPU)");
    expect(
      next.actions.some((a) => a.title.includes("Medbring juleguf til klip")),
    ).toBe(true);

    const fallbackBridge = {
      ...gemmaBridge,
      runLocalGemmaPrompt: async () => ({ available: false }),
    };
    const fallbackState = await syncLiveAula(
      buildDemoState("2026-11-26"),
      fallbackBridge,
      "2026-11-26",
    );
    expect(fallbackState.diagnostics.aiEngine).toBe("Dansk Hybrid-motor");
    expect(fallbackState.actions.length).toBeGreaterThan(0);
  });

  it("scopes cache by modelKey, preserves cached LLM engine, avoids caching native errors, and exports diagnostics", async () => {
    const { bridge } = createFakeAulaBridge();

    // 1. Initial heuristic sync populates chunkActionCache under "heuristic"
    const heuristicState = await syncLiveAula(
      buildDemoState("2026-11-26"),
      bridge,
      "2026-11-26",
    );
    expect(heuristicState.diagnostics.aiEngine).toBe("Dansk Hybrid-motor");
    expect(Object.keys(heuristicState.chunkActionCache).length).toBeGreaterThan(
      0,
    );

    // 2. Native error must surface in diagnostics and NOT poison the .gguf cache
    const failingGgufBridge = {
      ...bridge,
      getDeviceInfo: async () => ({
        ramGb: 8,
        modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
        sdkInt: 35,
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      runLocalGemmaPrompt: async () => ({
        available: false,
        error: "GGUF-testfejl",
      }),
    };
    const afterErr = await syncLiveAula(
      heuristicState,
      failingGgufBridge,
      "2026-11-26",
    );
    expect(afterErr.diagnostics.lastError).toBe("GGUF-testfejl");
    expect(
      afterErr.diagnostics.logLines.some((l) => l.includes("GGUF-testfejl")),
    ).toBe(true);

    // 3. Working .gguf run right after error still executes LLM (not poisoned)
    let calls = 0;
    const okGgufBridge = {
      ...failingGgufBridge,
      runLocalGemmaPrompt: async () => {
        calls += 1;
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: JSON.stringify({
            items: [
              {
                date_text: "27/11",
                date: "2026-11-27",
                deadline: null,
                type: "husk",
                title: "Medbring gummistøvler til skovtur",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Medbring gummistøvler til skovtur fredag.",
              },
            ],
          }),
        };
      },
    };
    const llmState = await syncLiveAula(afterErr, okGgufBridge, "2026-11-26");
    expect(calls).toBeGreaterThan(0);
    expect(llmState.diagnostics.aiEngine).toBe(
      "Lokal DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
    );

    // 4. Subsequent sync with same .gguf model uses cache and preserves "Lokal ..."
    const callsBeforeCached = calls;
    const cachedState = await syncLiveAula(
      llmState,
      okGgufBridge,
      "2026-11-26",
    );
    expect(calls).toBe(callsBeforeCached);
    expect(cachedState.diagnostics.cacheHits).toBeGreaterThan(0);
    expect(cachedState.diagnostics.aiEngine).toBe(
      "Lokal DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
    );

    // 5. Bundle export includes diagnostics telemetry
    const bundle = buildBenchmarkBundlePayload(
      cachedState,
      "2026-11-26",
      false,
    );
    const itemData = bundle.itemData as {
      diagnostics?: {
        aiEngine?: string;
        cacheHits?: number;
        logLines?: string[];
      };
    };
    expect(itemData.diagnostics?.aiEngine).toContain("DFM Mimir v1.8");
    expect(itemData.diagnostics?.cacheHits).toBeGreaterThan(0);
    expect(itemData.diagnostics?.logLines?.length).toBeGreaterThan(0);
  });

  it("filters hallucinated LLM noise actions while preserving real actions and deterministic calendar lines", async () => {
    const { bridge } = createFakeAulaBridge();
    const sentPrompts: string[] = [];
    const guardedBridge = {
      ...bridge,
      getDeviceInfo: async () => ({
        ramGb: 8,
        modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
        sdkInt: 35,
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      runLocalGemmaPrompt: async (prompt: string) => {
        sentPrompts.push(prompt);
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: JSON.stringify({
            items: [
              {
                date_text: "27/11",
                date: "2026-11-27",
                deadline: null,
                type: "husk",
                title: "Læsebogen side 118-120",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Læsebogen: s. 118-120 læses hjemmefra.",
              },
              {
                date_text: "27/11",
                date: "2026-11-27",
                deadline: null,
                type: "husk",
                title: "Besøg af studerende fra VIA",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Besøg af studerende fra VIA i timen.",
              },
              {
                date_text: "27/11",
                date: "2026-11-27",
                deadline: null,
                type: "husk",
                title: "Medbring gummistøvler til skovtur",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Husk gummistøvler til skovtur fredag.",
              },
            ],
          }),
        };
      },
    };

    const synced = await syncLiveAula(
      buildDemoState("2026-11-26"),
      guardedBridge,
      "2026-11-26",
    );
    expect(sentPrompts.length).toBeGreaterThan(0);
    // Timetable boilerplate stripped before prompt construction
    expect(sentPrompts.every((p) => !p.includes("10'er mad"))).toBe(true);
    expect(
      synced.actions.some((a) => a.title.includes("Medbring gummistøvler")),
    ).toBe(true);
    expect(
      synced.actions.some((a) => /studerende fra VIA/i.test(a.title)),
    ).toBe(false);
    expect(
      synced.actions.some((a) => /Læsebogen side 118/i.test(a.title)),
    ).toBe(false);
  });
});
