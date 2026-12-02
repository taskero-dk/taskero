import type { ExtractedAction } from "skole-parser";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSyncChunkTelemetry,
  extractChunkWithCache,
} from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { DANISH_LOCAL_MODEL } from "../src/bridge/browser-fallback-bridge.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-26";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Menu attachment OCR skip & slow GGUF parse_error cache hardening", () => {
  it("skips attachment OCR on post.isMenu unless title/body has a cancellation or change cue", async () => {
    const { bridge } = createFakeAulaBridge();
    const ocrCalls: string[] = [];

    const menuBridge: TaskeroBridge = {
      ...bridge,
      extractImageOrPdfText: async (req) => {
        ocrCalls.push(req.fileName ?? req.remoteUrl ?? "");
        return {
          ok: true,
          text: "Salatbar lukket fredag 27/11 — husk ekstra madpakke.",
          pages: 1,
          engine: "mlkit",
        };
      },
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=posts.getAllPosts")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                posts: [
                  {
                    id: "post-menu-plain",
                    title: "Menuplan uge 48",
                    content: { html: "<p>Se vedhæftet madplan for ugen.</p>" },
                    publishAt: "2026-11-26T08:00:00Z",
                    ownerProfile: {
                      fullName: "Madbod",
                      institution: { institutionName: "Birkehøj" },
                    },
                    sharedWithGroups: [{ name: "0.A" }],
                    attachments: [
                      {
                        id: "att-menu-1",
                        name: "menu_48.pdf",
                        file: { url: "https://www.aula.dk/files/menu_48.pdf" },
                      },
                    ],
                  },
                  {
                    id: "post-menu-change",
                    title: "Menuplan uge 48 — ændring fredag",
                    content: {
                      html: "<p>Bemærk ændring: ingen mad torsdag, se seddel.</p>",
                    },
                    publishAt: "2026-11-26T09:00:00Z",
                    ownerProfile: {
                      fullName: "Madbod",
                      institution: { institutionName: "Birkehøj" },
                    },
                    sharedWithGroups: [{ name: "0.A" }],
                    attachments: [
                      {
                        id: "att-menu-2",
                        name: "menu_aendring.pdf",
                        file: {
                          url: "https://www.aula.dk/files/menu_aendring.pdf",
                        },
                      },
                    ],
                  },
                ],
              },
            }),
          };
        }
        return bridge.aulaHttpRequest(req);
      },
    };

    const res = await syncLiveAula(buildDemoState(TODAY), menuBridge, TODAY);
    expect(ocrCalls).toEqual(["menu_aendring.pdf"]);
    expect(res.posts.find((p) => p.postId === "post-menu-plain")?.isMenu).toBe(
      true,
    );
    expect(
      res.posts.find((p) => p.postId === "post-menu-plain")?.attachments[0]
        ?.ocrText,
    ).toBeUndefined();
    expect(
      res.posts.find((p) => p.postId === "post-menu-change")?.attachments[0]
        ?.ocrText,
    ).toContain("Salatbar lukket");
  });

  it("caches slow >=35s GGUF parse_error fallback so next sync hits cache with lastError null", async () => {
    const { bridge } = createFakeAulaBridge();
    let fakeNow = 10_000;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    const cache: Record<string, ExtractedAction[]> = {};
    const telemetry = createSyncChunkTelemetry();
    let directCalls = 0;
    const slowBadChunkBridge: TaskeroBridge = {
      ...bridge,
      runLocalGemmaPrompt: async () => {
        directCalls += 1;
        fakeNow += 46_400;
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: '{"items":[{"title":"Uafsluttet uden gyldigt indhold',
        };
      },
    };

    const stalled = await extractChunkWithCache({
      bridge: slowBadChunkBridge,
      text: "Husk svømmetøj fredag 27/11.",
      todayIso: TODAY,
      weekLabel: "2026-W48",
      sourceLabel: "Aula-opslag",
      child: "Freja",
      source: "post",
      publishedDateIso: TODAY,
      cache,
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
      telemetry,
    });
    expect(stalled.llmOutcome).toBe("parse_error");
    expect(telemetry.llmAborted).toBe(true);
    expect(cache[stalled.cacheKey]?.length).toBeGreaterThan(0);

    const skipped = await extractChunkWithCache({
      bridge: slowBadChunkBridge,
      text: "Husk drikkedunk mandag 30/11.",
      todayIso: TODAY,
      weekLabel: "2026-W49",
      sourceLabel: "Aula-opslag",
      child: "Freja",
      source: "post",
      publishedDateIso: TODAY,
      cache,
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
      telemetry,
    });
    expect(directCalls).toBe(1);
    expect(cache[skipped.cacheKey]).toBeUndefined();

    const hitOnNext = await extractChunkWithCache({
      bridge: slowBadChunkBridge,
      text: "Husk svømmetøj fredag 27/11.",
      todayIso: TODAY,
      weekLabel: "2026-W48",
      sourceLabel: "Aula-opslag",
      child: "Freja",
      source: "post",
      publishedDateIso: TODAY,
      cache,
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
      telemetry: createSyncChunkTelemetry(),
    });
    expect(hitOnNext.cacheHit).toBe(true);
    expect(directCalls).toBe(1);

    let syncLlmCalls = 0;
    const syncStallBridge: TaskeroBridge = {
      ...bridge,
      getDeviceInfo: async () => ({
        ramGb: 8,
        availMemMb: 3200,
        lowMemory: false,
        modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
        sdkInt: 35,
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 404, body: "" };
        }
        if (req.url.includes("method=messaging.getThreads")) {
          return {
            status: 200,
            body: JSON.stringify({ data: { threads: [] } }),
          };
        }
        if (req.url.includes("method=posts.getAllPosts")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                posts: [
                  {
                    id: "post-stall",
                    title: "Svømning fredag 27/11",
                    content: { html: "<p>Husk svømmetøj fredag 27/11.</p>" },
                    publishAt: "2026-11-26T09:00:00Z",
                    ownerProfile: {
                      fullName: "Lærer",
                      institution: { institutionName: "Birkehøj" },
                    },
                    sharedWithGroups: [{ name: "2.B" }],
                    attachments: [],
                  },
                ],
              },
            }),
          };
        }
        return bridge.aulaHttpRequest(req);
      },
      runLocalGemmaPrompt: async () => {
        syncLlmCalls += 1;
        fakeNow += 46_400;
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: '{"items":[{"title":"Afbrudt',
        };
      },
    };

    const sync1 = await syncLiveAula(
      buildDemoState(TODAY),
      syncStallBridge,
      TODAY,
    );
    expect(syncLlmCalls).toBe(1);
    expect(sync1.diagnostics.lastError).toBeNull();
    expect(
      sync1.diagnostics.logLines.some((l) => l.includes("Lokal AI fejl:")),
    ).toBe(true);
    expect(sync1.actions.some((a) => /svømmetøj/i.test(a.title))).toBe(true);
    expect(Object.keys(sync1.chunkActionCache)).toHaveLength(1);

    const sync2 = await syncLiveAula(sync1, syncStallBridge, TODAY);
    expect(syncLlmCalls).toBe(1);
    expect(sync2.diagnostics.cacheHits).toBe(1);
    expect(sync2.diagnostics.cacheMisses).toBe(0);
    expect(sync2.diagnostics.lastError).toBeNull();
  });
});
