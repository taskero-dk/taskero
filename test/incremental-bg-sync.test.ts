import { hashContent } from "skole-parser";
import { describe, expect, it } from "vitest";
import { findLegacyCachedActions } from "../src/aula/chunk-cache-helpers.ts";
import {
  createSyncChunkTelemetry,
  extractChunkWithCache,
} from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { APP_VERSION_CODE } from "../src/auth/beta-feedback-api.ts";
import { DANISH_LOCAL_MODEL } from "../src/bridge/browser-fallback-bridge.ts";
import type { HttpBridgeRequest } from "../src/bridge/native-bridge.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

function withLocalModel(
  base: ReturnType<typeof createFakeAulaBridge>["bridge"],
  overrides: Partial<typeof base> = {},
) {
  return {
    ...base,
    getDeviceInfo: async () => ({
      ramGb: 8,
      availMemMb: 3200,
      lowMemory: false,
      modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
      sdkInt: 35,
      hasCalendarPerm: false,
      hasNotificationPerm: false,
    }),
    ...overrides,
  };
}

describe("Taskero v0.3.0 incremental new-only AI & background sync", () => {
  it("preserves LLM cache across midnight (2026-11-26 -> 2026-11-27) with 0 AI calls and prunes past items", async () => {
    const { bridge } = createFakeAulaBridge();
    let llmCalls = 0;
    const llmBridge = withLocalModel(bridge, {
      runLocalGemmaPrompt: async () => {
        llmCalls += 1;
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (Dansk · GGUF) (GGUF CPU)",
          output: JSON.stringify({
            items: [
              {
                date_text: "torsdag 26/11",
                date: "2026-11-26",
                deadline: null,
                type: "husk",
                title: "Medbring frugt til torsdag",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Husk frugt torsdag 26/11.",
              },
              {
                date_text: "fredag 27/11",
                date: "2026-11-27",
                deadline: null,
                type: "husk",
                title: "Medbring gummistøvler fredag",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Medbring gummistøvler fredag 27/11.",
              },
            ],
          }),
        };
      },
    });

    const day1 = await syncLiveAula(
      buildDemoState("2026-11-26"),
      llmBridge,
      "2026-11-26",
    );
    expect(llmCalls).toBeGreaterThan(0);
    expect(
      day1.actions.some((a) => a.title === "Medbring frugt til torsdag"),
    ).toBe(true);
    expect(
      day1.actions.some((a) => a.title === "Medbring gummistøvler fredag"),
    ).toBe(true);

    const callsAfterDay1 = llmCalls;
    const day2 = await syncLiveAula(day1, llmBridge, "2026-11-27");
    expect(llmCalls).toBe(callsAfterDay1);
    expect(day2.diagnostics.cacheMisses).toBe(0);
    expect(day2.diagnostics.cacheHits).toBeGreaterThan(0);
    expect(
      day2.actions.some((a) => a.title === "Medbring frugt til torsdag"),
    ).toBe(false);
    expect(
      day2.actions.some((a) => a.title === "Medbring gummistøvler fredag"),
    ).toBe(true);
  });

  it("invalidates prior build/legacy cache entries on APK upgrade while preserving findLegacyCachedActions helper", async () => {
    const { bridge } = createFakeAulaBridge();
    let llmCalls = 0;
    const modelKey = DANISH_LOCAL_MODEL.fileName;
    const text = "Husk drikkedunk fredag 27/11.";
    const legacyKey = hashContent(
      `${modelKey}|2026-11-26|2026-11-25|Ugebrev|Freja|post|${text}`,
    );
    const oldBuildKey = hashContent(
      `v4-b${APP_VERSION_CODE - 1}|${modelKey}|2026-11-25|Ugebrev|Freja|post|${text}`,
    );
    const legacyActions = [
      {
        id: "act-legacy-1",
        source: "post" as const,
        date: "2026-11-27",
        deadline: null,
        type: "husk" as const,
        title: "Forældet cached titel",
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
    ];
    const cache = {
      [legacyKey]: legacyActions,
      [oldBuildKey]: legacyActions,
    };

    expect(
      findLegacyCachedActions(cache, {
        modelKey,
        todayIso: "2026-11-27",
        publishedDateIso: "2026-11-25",
        subjectHint: "Ugebrev",
        child: "Freja",
        source: "post",
        text,
      })?.legacyKey,
    ).toBe(legacyKey);

    const res = await extractChunkWithCache({
      bridge: withLocalModel(bridge, {
        runLocalGemmaPrompt: async () => {
          llmCalls += 1;
          return { available: false };
        },
      }),
      text,
      todayIso: "2026-11-27",
      weekLabel: "2026-W48",
      sourceLabel: "Aula-opslag",
      child: "Freja",
      source: "post",
      subjectHint: "Ugebrev",
      publishedDateIso: "2026-11-25",
      cache,
      useGemma: true,
      modelKey,
      telemetry: createSyncChunkTelemetry(),
    });

    expect(llmCalls).toBe(1);
    expect(res.cacheHit).toBe(false);
    expect(res.actions.length).toBeGreaterThanOrEqual(1);
    expect(res.actions[0]?.title).not.toBe("Forældet cached titel");
  });

  it("runs local AI only on newly added items and skips detail fetch for unchanged threads", async () => {
    const { bridge, requests } = createFakeAulaBridge();
    const prompts: string[] = [];
    let includeNewPost = false;

    const customBridge = withLocalModel(bridge, {
      aulaHttpRequest: async (req: HttpBridgeRequest) => {
        if (req.url.includes("method=messaging.getThreads")) {
          requests.push(req);
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                threads: [
                  {
                    id: "th-ok",
                    read: false,
                    subject: "Invitation til vinterfest",
                    creator: { fullName: "Lærer" },
                    regardingChildren: [{ displayName: "Freja" }],
                    latestMessage: {
                      id: "m-ok-1",
                      sendDateTime: "2026-11-26T08:00:00Z",
                      text: "Invitation til vinterfest",
                    },
                  },
                ],
              },
            }),
          };
        }
        if (
          req.url.includes("method=messaging.getMessagesForThread") &&
          req.url.includes("th-ok")
        ) {
          requests.push(req);
          return {
            status: 200,
            body: JSON.stringify({
              status: { code: 0 },
              data: {
                messages: [
                  {
                    sendDateTime: "2026-11-26T08:00:00Z",
                    text: "Husk vintertøj fredag 27/11 til vinterfest.",
                  },
                ],
              },
            }),
          };
        }
        if (req.url.includes("method=posts.getAllPosts") && includeNewPost) {
          requests.push(req);
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                posts: [
                  {
                    id: "post-1",
                    title: "Salatbar lukket fredag 27/11",
                    content: {
                      html: "<p>Salatbaren er lukket fredag 27/11 — husk ekstra madpakke.</p>",
                    },
                    publishAt: "2026-11-26T09:00:00Z",
                    ownerProfile: {
                      fullName: "Kontoret",
                      institution: { institutionName: "Birkehøj" },
                    },
                    sharedWithGroups: [{ name: "2.B" }],
                    attachments: [
                      {
                        id: "att-1",
                        name: "seddel.pdf",
                        file: { url: "https://www.aula.dk/files/seddel.pdf" },
                      },
                    ],
                  },
                  {
                    id: "post-new-2",
                    title: "Skøjtedag mandag 30/11",
                    content: {
                      html: "<p>Husk skøjter og hjelm mandag 30/11 til hallen.</p>",
                    },
                    publishAt: "2026-11-27T07:30:00Z",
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
                title: "Husk skøjter og hjelm",
                time_place: null,
                rsvp_or_pay: null,
                quote: "Husk skøjter og hjelm mandag 30/11 til hallen.",
              },
            ],
          }),
        };
      },
    });

    const first = await syncLiveAula(
      buildDemoState("2026-11-26"),
      customBridge,
      "2026-11-26",
    );
    expect(
      requests.some((r) =>
        r.url.includes("getMessagesForThread&threadId=th-ok"),
      ),
    ).toBe(true);

    requests.length = 0;
    prompts.length = 0;
    includeNewPost = true;

    const second = await syncLiveAula(first, customBridge, "2026-11-27");
    expect(
      requests.some((r) =>
        r.url.includes("getMessagesForThread&threadId=th-ok"),
      ),
    ).toBe(false);
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Husk skøjter og hjelm");
    expect(
      second.actions.some((a) => a.title.includes("Husk skøjter og hjelm")),
    ).toBe(true);
  });

  it("handles native timeout rejection via circuit breaker without failing sync or poisoning cache", async () => {
    const { bridge } = createFakeAulaBridge();
    let llmAttempts = 0;
    const timeoutBridge = withLocalModel(bridge, {
      runLocalGemmaPrompt: async () => {
        llmAttempts += 1;
        throw new Error("Timeout waiting for native call runLocalGemmaPrompt");
      },
    });

    const synced = await syncLiveAula(
      buildDemoState("2026-11-26"),
      timeoutBridge,
      "2026-11-27",
    );

    expect(llmAttempts).toBe(1);
    expect(synced.mode).toBe("live");
    expect(synced.diagnostics.aiEngine).toBe("Dansk Hybrid-motor");
    expect(synced.diagnostics.lastError).toContain("Timeout waiting");
    expect(synced.actions.length).toBeGreaterThan(0);
    expect(Object.keys(synced.chunkActionCache)).toHaveLength(0);
  });

  it("skips local LLM in background low-RAM mode without poisoning LLM cache", async () => {
    const { bridge } = createFakeAulaBridge();
    let llmCalls = 0;
    const lowMemBridge = {
      ...bridge,
      getDeviceInfo: async () => ({
        ramGb: 4,
        availMemMb: 750,
        lowMemory: true,
        modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
        sdkInt: 35,
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      runLocalGemmaPrompt: async () => {
        llmCalls += 1;
        return { available: true, output: JSON.stringify({ items: [] }) };
      },
    };

    const synced = await syncLiveAula(
      buildDemoState("2026-11-26"),
      lowMemBridge,
      "2026-11-27",
      { isBackground: true },
    );

    expect(llmCalls).toBe(0);
    expect(synced.mode).toBe("live");
    expect(synced.diagnostics.aiEngine).toBe("Dansk Hybrid-motor");
    expect(synced.actions.length).toBeGreaterThan(0);
    expect(Object.keys(synced.chunkActionCache)).toHaveLength(0);
  });
});
