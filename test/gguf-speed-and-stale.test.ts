import {
  type ExtractedAction,
  extractHeuristicActions,
  isLlmNoiseAction,
  isNoiseSegment,
  normalizeLlmOutput,
  selectActionDenseInput,
} from "skole-parser";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSyncChunkTelemetry,
  extractChunkWithCache,
} from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { DANISH_LOCAL_MODEL } from "../src/bridge/browser-fallback-bridge.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Taskero v0.3.1 GGUF compact prompt, salvage & stale LLM bypass", () => {
  it("uses compact prompt for .gguf and salvages valid items from truncated JSON", async () => {
    const { bridge } = createFakeAulaBridge();
    const prompts: string[] = [];
    const chunkText = "Husk gummistøvler til skovtur fredag 27/11.";
    const cache = {};
    const telemetry = createSyncChunkTelemetry();

    const truncatedBridge = {
      ...bridge,
      runLocalGemmaPrompt: async (prompt: string) => {
        prompts.push(prompt);
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output:
            '{"items":[{"date_text":"fredag 27/11","date":"2026-11-27","deadline":null,"type":"husk","title":"Husk gummistøvler fredag","time_place":null,"rsvp_or_pay":null,"quote":"Husk gummistøvler til skovtur fredag 27/11."},{"date_text":"28/11","title":"Afbrudt',
        };
      },
    };

    const res = await extractChunkWithCache({
      bridge: truncatedBridge,
      text: chunkText,
      todayIso: "2026-11-27",
      weekLabel: "2026-W48",
      sourceLabel: "EasyIQ ugeplan",
      child: "Emil",
      source: "prose",
      weekStartIso: "2026-11-23",
      cache,
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
      telemetry,
    });

    expect(prompts).toHaveLength(1);
    const boilerplateLen = (prompts[0]?.length ?? 0) - chunkText.length;
    expect(boilerplateLen).toBeLessThan(650);
    expect(res.llmOutcome).toBe("salvaged_parse_error");
    expect(res.actions.some((a) => a.title.includes("gummistøvler"))).toBe(
      true,
    );
    expect(Object.keys(cache)).toHaveLength(0);
  });

  it("trips circuit breaker when a slow parse_error takes >= 35s", async () => {
    const { bridge } = createFakeAulaBridge();
    let calls = 0;
    let fakeNow = 1_000;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    const slowBadBridge = {
      ...bridge,
      runLocalGemmaPrompt: async () => {
        calls += 1;
        fakeNow += 42_000;
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: '{"items":[{"title":"Uafsluttet uden gyldigt indhold',
        };
      },
    };

    const cache = {};
    const telemetry = createSyncChunkTelemetry();
    const first = await extractChunkWithCache({
      bridge: slowBadBridge,
      text: "Husk svømmetøj fredag 27/11.",
      todayIso: "2026-11-27",
      weekLabel: "2026-W48",
      sourceLabel: "Aula-opslag",
      child: "Freja",
      source: "post",
      publishedDateIso: "2026-11-27",
      cache,
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
      telemetry,
    });

    expect(first.llmOutcome).toBe("parse_error");
    expect(telemetry.llmAborted).toBe(true);

    await extractChunkWithCache({
      bridge: slowBadBridge,
      text: "Medbring drikkedunk mandag 30/11.",
      todayIso: "2026-11-27",
      weekLabel: "2026-W49",
      sourceLabel: "Aula-opslag",
      child: "Freja",
      source: "post",
      publishedDateIso: "2026-11-27",
      cache,
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
      telemetry,
    });

    expect(calls).toBe(1);
  });

  it("bypasses local LLM for threads and posts older than 10 days", async () => {
    const { bridge } = createFakeAulaBridge();
    const prompts: string[] = [];

    const agedBridge = {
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
      aulaHttpRequest: async (req: HttpBridgeRequest) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 404, body: "" };
        }
        if (req.url.includes("method=messaging.getThreads")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                threads: [
                  {
                    id: "th-old",
                    read: true,
                    subject: "Deadline for månedsopgave",
                    creator: { fullName: "Lærer" },
                    regardingChildren: [{ displayName: "Emil" }],
                    latestMessage: {
                      id: "m-old",
                      sendDateTime: "2026-11-10T10:00:00Z",
                      text: "Husk aflevering af månedsopgaven 30/11.",
                    },
                  },
                ],
              },
            }),
          };
        }
        if (req.url.includes("method=posts.getAllPosts")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                posts: [
                  {
                    id: "p-old",
                    title: "Gammel besked",
                    content: { html: "<p>Husk ekstra madpakke 30/11.</p>" },
                    publishAt: "2026-11-12T10:00:00Z",
                    ownerProfile: { fullName: "Skolen", institution: {} },
                    sharedWithGroups: [{ name: "0.A" }],
                    attachments: [],
                  },
                  {
                    id: "p-fresh",
                    title: "Ny besked",
                    content: { html: "<p>Husk skøjter mandag 30/11.</p>" },
                    publishAt: "2026-11-26T10:00:00Z",
                    ownerProfile: { fullName: "Skolen", institution: {} },
                    sharedWithGroups: [{ name: "0.A" }],
                    attachments: [],
                  },
                ],
              },
            }),
          };
        }
        return bridge.aulaHttpRequest(req);
      },
      runLocalGemmaPrompt: async (prompt: string) => {
        prompts.push(prompt);
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: JSON.stringify({
            items: [
              {
                date_text: "mandag 30/11",
                date: "2026-11-30",
                deadline: null,
                type: "husk",
                title: "Husk skøjter mandag",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Husk skøjter mandag 30/11.",
              },
            ],
          }),
        };
      },
    };

    const res = await syncLiveAula(
      buildDemoState("2026-11-27"),
      agedBridge,
      "2026-11-27",
    );
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Husk skøjter mandag");
    expect(Object.keys(res.chunkActionCache).length).toBeGreaterThanOrEqual(2);
  });

  it("merges heuristic actions and skips cache write when truncated JSON salvage occurs", async () => {
    const cache: Record<string, ExtractedAction[]> = {};
    const ugeplanText = [
      "Fredag d. 27/11 er der juleklippedag med bedsteforældre.",
      "Medbring gerne lidt lækkerier eller drikkelse til fællesbordet fredag d. 27/11.",
      "Har man en vinkelmåler, må man gerne tage den med fredag d. 27/11.",
    ].join("\n\n");

    const { bridge: base } = createFakeAulaBridge();
    const partialJsonBridge: TaskeroBridge = {
      ...base,
      runLocalGemmaPrompt: async () => ({
        available: true,
        modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
        output:
          '{"items":[{"date":"2026-11-27","type":"husk","title":"Juleklippedag med bedsteforældre","quote":"Fredag d. 27/11 er der juleklippedag med bedsteforældre."},{"title":"Medbring',
      }),
    };

    const res = await extractChunkWithCache({
      bridge: partialJsonBridge,
      text: ugeplanText,
      todayIso: "2026-11-27",
      weekLabel: "Uge 48",
      sourceLabel: "Emil ugebrev",
      child: "Emil",
      source: "prose",
      weekStartIso: "2026-11-23",
      cache,
      useGemma: true,
      modelKey: "dfm-mimir-v1.8-q4_k_m.gguf",
    });

    expect(res.llmOutcome).toBe("salvaged_parse_error");
    expect(res.actions.length).toBeGreaterThanOrEqual(3);
    expect(
      res.actions.some((a) => /vinkelmåler/i.test(`${a.title} ${a.quote}`)),
    ).toBe(true);
    expect(Object.keys(cache)).toHaveLength(0);
  });

  it("overrides LLM-echoed today date/deadline when quote specifies an upcoming weekday", () => {
    const out = normalizeLlmOutput(
      JSON.stringify({
        items: [
          {
            date_text: null,
            date: "2026-11-23",
            deadline: "2026-11-23",
            type: "husk",
            title: "Medbring rengjort konservesglas til julekrea",
            quote:
              "Det er derfor vigtigt at alle inden onsdag har medbragt et rengjort konservesglas.",
          },
        ],
      }),
      {
        today: "2026-11-23",
        child: "Emil",
        source: "prose",
        weekStartIso: "2026-11-23",
      },
    );
    expect(out.actions).toHaveLength(1);
    expect(out.actions[0]?.deadline).toBe("2026-11-25");
    expect(out.actions[0]?.date).toBeNull();
  });

  it("rejects verb 'passer' boilerplate while keeping geometry tool 'passer'", () => {
    expect(isNoiseSegment("(Skemaet nedenfor passer)")).toBe(true);
    expect(
      isNoiseSegment("Husk vinkelmåler, tegnetrekant og passer til matematik."),
    ).toBe(false);
    expect(isNoiseSegment("Husk en passer til geometri torsdag.")).toBe(false);
  });

  it("filters routine lessons and municipal tax announcements from LLM output", () => {
    const base = { type: "husk", deadline: null };
    expect(
      isLlmNoiseAction({ ...base, title: "12'er mad", quote: "- 12'er mad" }),
    ).toBe(true);
    expect(
      isLlmNoiseAction({
        ...base,
        title: "Julematematik",
        quote: "Vi laver julematematik",
      }),
    ).toBe(true);
    expect(
      isLlmNoiseAction({
        ...base,
        title: "Nye pasningstakster træder i kraft",
        quote: "Hvad koster pasning i kommunen i det nye år?",
      }),
    ).toBe(true);
  });

  it("extracts parent-reply cues and keeps same-day medbring items separate", () => {
    const text = [
      "Bedsteforældre juleklippedag fredag d. 27/11.",
      "Der må medbringes guf til fællesbord og egne krus/glas.",
      "Hvis ingen familie kan komme, må I meget gerne skrive til os.",
    ].join("\n\n");
    const acts = extractHeuristicActions(text, {
      today: "2026-11-23",
      child: "Emil",
      source: "prose",
      weekStartIso: "2026-11-23",
    });
    expect(acts.some((a) => /guf/i.test(`${a.title} ${a.quote}`))).toBe(true);
    expect(acts.some((a) => /skrive til os/i.test(a.quote))).toBe(true);
  });

  it("packs late-document action lines into compact .gguf budget", () => {
    const filler = Array.from(
      { length: 28 },
      () => "Almindelig tekst om ugen.",
    ).join("\n");
    const longDoc = `${filler}\nFredag d. 27/11:\nMedbring gerne egne krus og guf til fællesbord.`;
    const packed = selectActionDenseInput(
      [
        {
          kind: "prose",
          label: "Ugebrev",
          contentHash: "h1",
          text: longDoc,
        },
      ],
      1100,
    );
    expect(packed.length).toBeLessThanOrEqual(1100);
    expect(packed).toContain("egne krus og guf");
  });

  it("merges heuristic cancellations into non-truncated long prose", async () => {
    const { bridge } = createFakeAulaBridge();
    bridge.runLocalGemmaPrompt = async () => ({
      available: true,
      modelName: "Gemma-4-E2B-it",
      output:
        '{"items":[{"date":"2026-11-27","type":"husk","title":"Guf","quote":"Guf."}]}',
    });
    const filler = "Almindelig ugebrevstekst om fag og lege. ".repeat(26);
    const res = await extractChunkWithCache({
      bridge,
      text: `${filler}\nDer må medbringes guf fredag 27/11.\nIngen idræt fredag.`,
      todayIso: "2026-11-23",
      weekLabel: "Uge 48",
      sourceLabel: "Ugeplan",
      child: "Emil",
      source: "prose",
      weekStartIso: "2026-11-23",
      cache: {},
      useGemma: true,
      modelKey: "gemma-4-e2b-it-q4_0",
    });
    expect(res.engine).toBe("Lokal Gemma-4-E2B-it");
    expect(res.actions.some((a) => a.type === "aendring")).toBe(true);
  });
});
