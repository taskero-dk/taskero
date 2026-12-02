import { hashContent } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  createSyncChunkTelemetry,
  extractChunkWithCache,
} from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { APP_VERSION_CODE } from "../src/auth/beta-feedback-api.ts";
import {
  DANISH_LOCAL_MODEL,
  DEFAULT_LOCAL_MODEL,
  GEMMA_E2B_MODEL,
  LOCAL_MODEL_CATALOG,
} from "../src/bridge/browser-fallback-bridge.ts";
import {
  createBrowserFallbackBridge,
  nativeBridge,
} from "../src/bridge/native-bridge.ts";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import {
  DownloadModelActions,
  ReadyModelActions,
} from "../src/components/LocalModelActionsPanel.tsx";
import {
  ModelCatalogPicker,
  parseModelProgressEvent,
} from "../src/components/ModelCatalogPicker.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

describe("Multi-model retention, installedFiles status & 0-byte switching UI", () => {
  it("wires installedFiles through browser fallback, native bridge, and gemma_model_progress events", async () => {
    const fb = createBrowserFallbackBridge();
    const fbStatus = await fb.getGemmaModelStatus();
    expect(fbStatus.installedFiles).toEqual([]);

    const parsed = parseModelProgressEvent({
      type: "gemma_model_progress",
      state: "ready",
      bytesDownloaded: 2_588_147_712,
      totalBytes: 2_588_147_712,
      percent: 100,
      onWifi: true,
      freeMb: 12_000,
      modelPath: `/data/user/0/dk.taskero.app/files/${GEMMA_E2B_MODEL.fileName}`,
      modelName: GEMMA_E2B_MODEL.fileName,
      modelId: GEMMA_E2B_MODEL.id,
      modelLabel: GEMMA_E2B_MODEL.name,
      installedFiles: [
        GEMMA_E2B_MODEL.fileName,
        DEFAULT_LOCAL_MODEL.fileName,
        42,
      ],
      error: null,
      downloadUrl: GEMMA_E2B_MODEL.downloadUrl,
    });
    expect(parsed?.installedFiles).toEqual([
      GEMMA_E2B_MODEL.fileName,
      DEFAULT_LOCAL_MODEL.fileName,
    ]);
    expect(
      parseModelProgressEvent({ type: "gemma_model_progress", state: "idle" })
        ?.installedFiles,
    ).toEqual([]);

    const g = globalThis as unknown as { window?: Record<string, unknown> };
    const prevWindow = g.window;
    const fakeWindow: Record<string, unknown> = {
      TaskeroNative: {
        platform: "android",
        callAsync(callId: string, method: string) {
          const resolve = fakeWindow.__taskeroResolve as (
            id: string,
            json: string,
          ) => void;
          if (method === "getGemmaModelStatus") {
            resolve(
              callId,
              JSON.stringify({
                ok: true,
                result: {
                  state: "ready",
                  bytesDownloaded: GEMMA_E2B_MODEL.sizeBytes,
                  totalBytes: GEMMA_E2B_MODEL.sizeBytes,
                  percent: 100,
                  onWifi: false,
                  freeMb: 9000,
                  modelPath: `/files/${GEMMA_E2B_MODEL.fileName}`,
                  modelName: GEMMA_E2B_MODEL.fileName,
                  modelId: GEMMA_E2B_MODEL.id,
                  modelLabel: GEMMA_E2B_MODEL.name,
                  installedFiles: [
                    GEMMA_E2B_MODEL.fileName,
                    DEFAULT_LOCAL_MODEL.fileName,
                  ],
                  error: null,
                  downloadUrl: GEMMA_E2B_MODEL.downloadUrl,
                },
              }),
            );
          }
        },
      },
    };
    g.window = fakeWindow;
    try {
      const nativeStatus = await nativeBridge.getGemmaModelStatus();
      expect(nativeStatus.installedFiles).toEqual([
        GEMMA_E2B_MODEL.fileName,
        DEFAULT_LOCAL_MODEL.fileName,
      ]);
    } finally {
      if (prevWindow === undefined) delete g.window;
      else g.window = prevWindow;
    }
  });

  it("badges ALL downloaded models as Installeret and only active model as Aktiv ✓", () => {
    const html = renderToString(
      h(ModelCatalogPicker, {
        catalog: LOCAL_MODEL_CATALOG,
        selectedId: GEMMA_E2B_MODEL.id,
        installedModelId: DEFAULT_LOCAL_MODEL.id,
        installedFileName: DEFAULT_LOCAL_MODEL.fileName,
        installedFiles: [
          GEMMA_E2B_MODEL.fileName,
          DEFAULT_LOCAL_MODEL.fileName,
        ],
        onSelect: () => undefined,
      }),
    );

    const installedMatches = html.match(/>Installeret</g) ?? [];
    const activeMatches = html.match(/>Aktiv ✓</g) ?? [];
    expect(installedMatches).toHaveLength(2);
    expect(activeMatches).toHaveLength(1);

    const e2bIdx = html.indexOf(GEMMA_E2B_MODEL.name);
    const e4bIdx = html.indexOf(DEFAULT_LOCAL_MODEL.name);
    const activeIdx = html.indexOf(">Aktiv ✓<");
    expect(e2bIdx).toBeGreaterThan(-1);
    expect(e4bIdx).toBeGreaterThan(e2bIdx);
    // Active badge sits on the E4B card, not the E2B card
    expect(activeIdx).toBeGreaterThan(e2bIdx);
    expect(activeIdx).toBeLessThan(e4bIdx);
  });

  it("shows instant activation button when switching to an already downloaded model", () => {
    const onActivateExisting = vi.fn();
    const onStartDownload = vi.fn();

    const alreadyDownloadedHtml = renderToString(
      h(ReadyModelActions, {
        installedLabel: DEFAULT_LOCAL_MODEL.name,
        selectedModel: GEMMA_E2B_MODEL,
        isSelectedInstalled: false,
        isSelectedDownloaded: true,
        busy: false,
        testing: false,
        testResult: null,
        onStartDownload,
        onActivateExisting,
        onPickModel: () => undefined,
        onDeleteModel: () => undefined,
        onTestModel: () => undefined,
      }),
    );
    expect(alreadyDownloadedHtml).toContain(
      `Aktivér ${GEMMA_E2B_MODEL.name} (allerede hentet)`,
    );
    expect(alreadyDownloadedHtml).not.toContain("Hent og skift til");

    const needsDownloadHtml = renderToString(
      h(ReadyModelActions, {
        installedLabel: DEFAULT_LOCAL_MODEL.name,
        selectedModel: DANISH_LOCAL_MODEL,
        isSelectedInstalled: false,
        isSelectedDownloaded: false,
        busy: false,
        testing: false,
        testResult: null,
        onStartDownload,
        onActivateExisting,
        onPickModel: () => undefined,
        onDeleteModel: () => undefined,
        onTestModel: () => undefined,
      }),
    );
    expect(needsDownloadHtml).toContain(
      `Hent og skift til ${DANISH_LOCAL_MODEL.name}`,
    );
    expect(needsDownloadHtml).not.toContain("(allerede hentet)");

    const idleExistingHtml = renderToString(
      h(DownloadModelActions, {
        selectedModel: GEMMA_E2B_MODEL,
        isSelectedDownloaded: true,
        hasResumableForSelected: false,
        percent: 0,
        busy: false,
        onStartDownload,
        onActivateExisting,
        onPickModel: () => undefined,
        onOpenExternal: () => undefined,
      }),
    );
    expect(idleExistingHtml).toContain(
      `Aktivér ${GEMMA_E2B_MODEL.name} (allerede hentet)`,
    );
  });

  it("renders LocalGemmaCard cleanly with active model devInfo", () => {
    const { bridge } = createFakeAulaBridge();
    const state = buildDemoState("2026-11-26");
    state.diagnostics.aiEngine = "Lokal Gemma 4 E2B (LiteRT-LM) (CPU)";
    const html = renderToString(
      h(LocalGemmaCard, {
        bridge,
        devInfo: {
          ramGb: 16,
          modelPath: `/data/user/0/dk.taskero.app/files/${GEMMA_E2B_MODEL.fileName}`,
          sdkInt: 36,
          hasCalendarPerm: false,
          hasNotificationPerm: false,
        },
        diagnostics: state.diagnostics,
        onDeviceInfoChange: () => undefined,
      }),
    );
    expect(html).toContain("Lokal Gemma 4 E2B (LiteRT-LM) (CPU)");
    expect(html).toContain("Test aktiv AI-model");
    expect(html).toContain("Installeret");
  });

  it("resets Aktiv motor label to Dansk Hybrid-motor when devInfo.modelPath is null", () => {
    const { bridge } = createFakeAulaBridge();
    const state = buildDemoState("2026-11-26");
    state.diagnostics.aiEngine = "Lokal Gemma 4 E2B (LiteRT-LM) (GPU) + Hybrid";
    const html = renderToString(
      h(LocalGemmaCard, {
        bridge,
        devInfo: {
          ramGb: 16,
          modelPath: null,
          sdkInt: 37,
          hasCalendarPerm: false,
          hasNotificationPerm: false,
        },
        diagnostics: state.diagnostics,
        onDeviceInfoChange: () => undefined,
      }),
    );
    expect(html).toContain("Dansk Hybrid-motor");
    expect(html).not.toContain("Lokal Gemma 4 E2B (LiteRT-LM) (GPU) + Hybrid");
  });

  it("resets llm/llm+hybrid provenance to heuristic on heuristic cache hits", async () => {
    const { bridge } = createFakeAulaBridge();
    const text = "Husk drikkedunk og idrætstøj torsdag d. 27/11.";
    const key = hashContent(
      `v4-b${APP_VERSION_CODE}|heuristic|2026-11-26|Ugebrev|Freja|prose|${text}`,
    );
    const cache = {
      [key]: [
        {
          id: "act-synth-1",
          source: "prose" as const,
          date: "2026-11-27",
          deadline: null,
          type: "husk" as const,
          title: "Husk drikkedunk og idrætstøj",
          timePlace: null,
          rsvpPhone: null,
          mobilePayBox: null,
          amountDkk: null,
          url: null,
          quote: text,
          prepLeadDays: 1,
          smsRsvpHref: null,
          child: "Freja",
        },
      ],
    };

    const res = await extractChunkWithCache({
      bridge,
      text,
      todayIso: "2026-11-26",
      weekLabel: "2026-W48",
      sourceLabel: "EasyIQ ugeplan",
      sourceId: "uge:demo:denne_uge",
      child: "Freja",
      source: "prose",
      weekStartIso: "2026-11-26",
      subjectHint: "Ugebrev",
      cache,
      useGemma: false,
      modelKey: "heuristic",
      telemetry: createSyncChunkTelemetry(),
      prevActionProducedBy: { "act-synth-1": "llm+hybrid" },
    });

    expect(res.cacheHit).toBe(true);
    expect(res.actionProducedBy["act-synth-1"]).toBe("heuristic");
    expect(res.producedBy).toBe("heuristic");
  });
});
