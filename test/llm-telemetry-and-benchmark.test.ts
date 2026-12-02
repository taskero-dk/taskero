import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createSyncChunkTelemetry,
  extractChunkWithCache,
} from "../src/aula/chunk-extractor.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  buildBenchmarkBundlePayload,
  buildBenchmarkBundlePayloadAsync,
  isPrivateSnapshotThread,
} from "../src/auth/benchmark-bundle.ts";
import { DANISH_LOCAL_MODEL } from "../src/bridge/browser-fallback-bridge.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import {
  BetaReportModal,
  buildModalBasePayload,
} from "../src/components/BetaReportModal.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import type { BetaReportTarget } from "../src/types.ts";
import { useNoiseAndFeedback } from "../src/useNoiseAndFeedback.ts";
import {
  type BundleItemDataView,
  buildHeavyBenchmarkState,
  makeDeviceBridge,
  makeFeedbackCaptureBridge,
  RUNTIME_INFO,
} from "./benchmark-test-helpers.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-26";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("P0.3 honest LLM telemetry & P1.3 action provenance", () => {
  it("reports salvaged_parse_error (never clean used), emits llmRunStats + chunks[], and tracks all producedBy variants", async () => {
    const { bridge } = createFakeAulaBridge();
    let fakeNow = 5_000;
    vi.spyOn(Date, "now").mockImplementation(() => fakeNow);

    const llmBridge = makeDeviceBridge(bridge, {
      getDeviceAndLlmInfo: async () => RUNTIME_INFO,
      runLocalGemmaPrompt: async () => {
        fakeNow += 420;
        return {
          available: true,
          modelName: "DFM Mimir v1.8 (GGUF CPU)",
          output:
            '{"items":[{"date":"2026-11-27","type":"husk","title":"Medbring guf fredag","quote":"Juleklippedag fredag 27/11. Medbring guf."},{"title":"Afbrudt',
        };
      },
    });

    const synced = await syncLiveAula(buildDemoState(TODAY), llmBridge, TODAY);
    const stats = synced.diagnostics.llmRunStats;
    expect(stats?.used).toBe(0);
    expect(stats?.salvagedParseErr).toBeGreaterThan(0);
    expect(stats?.aborted).toBe(0);
    expect(stats?.abortReason).toBeNull();
    expect(stats?.totalMs).toBeGreaterThan(0);
    const logBlob = synced.diagnostics.logLines.join("\n");
    expect(logBlob).toContain("0 brugt");
    expect(logBlob).toContain("parsefejl");
    expect(logBlob).toContain("Lokal AI fejl:");

    const salvaged = (synced.diagnostics.chunks ?? []).find(
      (c) => c.outcome === "salvaged_parse_error",
    );
    expect(salvaged).toMatchObject({
      cacheHit: false,
      outcome: "salvaged_parse_error",
    });
    expect(salvaged?.charsIn).toBeGreaterThan(0);
    expect(salvaged?.actionCount).toBeGreaterThan(0);

    const provValues = new Set(
      Object.values(synced.diagnostics.actionProducedBy ?? {}),
    );
    expect([...provValues]).toEqual(
      expect.arrayContaining(["llm+hybrid", "calendar", "timetable"]),
    );
    for (const a of synced.actions) {
      expect(synced.actionSourceMap?.[a.id]).toBeTruthy();
      expect(synced.diagnostics.actionProducedBy?.[a.id]).toBeTruthy();
    }
    expect(synced.diagnostics.deviceInfo?.model).toBe("Pixel 9");

    const heurSynced = await syncLiveAula(buildDemoState(TODAY), bridge, TODAY);
    const heurProvs = new Set(
      Object.values(heurSynced.diagnostics.actionProducedBy ?? {}),
    );
    expect([...heurProvs]).toEqual(
      expect.arrayContaining(["ocr", "heuristic"]),
    );

    const cleanRes = await extractChunkWithCache({
      bridge: {
        ...bridge,
        runLocalGemmaPrompt: async () => ({
          available: true,
          modelName: "Mimir",
          output:
            '{"items":[{"date":"2026-11-27","type":"husk","title":"Husk skøjter fredag","quote":"Husk skøjter fredag 27/11."}]}',
        }),
      },
      text: "Husk skøjter fredag 27/11.",
      todayIso: TODAY,
      weekLabel: "2026-W48",
      sourceLabel: "Aula-opslag",
      source: "post",
      cache: {},
      useGemma: true,
      modelKey: DANISH_LOCAL_MODEL.fileName,
    });
    expect(cleanRes.llmOutcome).toBe("used");
    expect(cleanRes.producedBy).toBe("llm");
  });

  it("distinguishes aborted reasons: busy, native_error, slow_timeout, and max_calls", async () => {
    const { bridge } = createFakeAulaBridge();
    const callChunk = (
      runLocalGemmaPrompt: TaskeroBridge["runLocalGemmaPrompt"],
      text: string,
      telemetry = createSyncChunkTelemetry(),
    ) =>
      extractChunkWithCache({
        bridge: { ...bridge, runLocalGemmaPrompt },
        text,
        todayIso: TODAY,
        weekLabel: "2026-W48",
        sourceLabel: "Aula-opslag",
        sourceId: "post:test",
        source: "post",
        cache: {},
        useGemma: true,
        modelKey: DANISH_LOCAL_MODEL.fileName,
        telemetry,
      });

    const busyRes = await callChunk(
      async () => ({ available: false, error: "Lokal AI arbejder stadig" }),
      "Husk svømmetøj fredag 27/11.",
    );
    expect(`${busyRes.llmOutcome}:${busyRes.abortReason}`).toBe("aborted:busy");

    const slowTel = createSyncChunkTelemetry();
    await callChunk(
      async () => ({
        available: false,
        error: "Lokal AI tidsgrænse (50s) overskredet",
      }),
      "Husk regntøj fredag 27/11.",
      slowTel,
    );
    const afterSlow = await callChunk(
      bridge.runLocalGemmaPrompt,
      "Husk gummistøvler fredag 27/11.",
      slowTel,
    );
    expect(`${afterSlow.llmOutcome}:${afterSlow.abortReason}`).toBe(
      "aborted:slow_timeout",
    );

    const nativeTel = createSyncChunkTelemetry();
    const nativeErr = await callChunk(
      async () => ({ available: false, error: "JNI init crash" }),
      "Husk madpakke fredag 27/11.",
      nativeTel,
    );
    expect(`${nativeErr.llmOutcome}:${nativeTel.abortReason}`).toBe(
      "native_error:native_error",
    );
    const skipped = await callChunk(
      bridge.runLocalGemmaPrompt,
      "Husk drikkedunk 30/11.",
      nativeTel,
    );
    expect(`${skipped.llmOutcome}:${skipped.abortReason}`).toBe(
      "aborted:native_error",
    );

    let llmCalls = 0;
    const bgSynced = await syncLiveAula(
      buildDemoState(TODAY),
      makeDeviceBridge(bridge, {
        runLocalGemmaPrompt: async () => {
          llmCalls += 1;
          return {
            available: true,
            modelName: "Mimir",
            output: JSON.stringify({ items: [] }),
          };
        },
      }),
      TODAY,
      { isBackground: true },
    );
    expect(llmCalls).toBe(2);
    expect(bgSynced.diagnostics.llmRunStats?.abortReason).toBe("max_calls");
    expect(bgSynced.diagnostics.llmRunStats?.aborted).toBeGreaterThan(0);
    expect(bgSynced.diagnostics.llmRunStats?.empty).toBe(2);
  });
});

describe("P1 upgraded <108 KB benchmark bundle, GDPR scrubbing & private thread filter", () => {
  it("keeps 4500-char ugeplan, drops recipientsRaw everywhere, deduplicates rawKeys, and stays < 108 KB", async () => {
    const { bridge } = createFakeAulaBridge();
    const demo = buildDemoState(TODAY);
    const synced = await syncLiveAula(demo, makeDeviceBridge(bridge), TODAY);
    const longUge = `${"Almindelig information om klassens arbejde denne uge. ".repeat(76)}\nFredag 27/11: Husk gummistøvler til skovtur.`;
    expect(longUge.length).toBeGreaterThan(4000);
    expect(longUge.length).toBeLessThanOrEqual(4500);

    const sharedKeys = ["id", "subject", "latestMessage", "recipients"];
    const heavyState = buildHeavyBenchmarkState(
      synced,
      demo,
      longUge,
      sharedKeys,
    );
    const unanon = await buildBenchmarkBundlePayloadAsync({
      state: heavyState,
      bridge: makeDeviceBridge(bridge, {
        getDeviceAndLlmInfo: async () => ({
          ...RUNTIME_INFO,
          gpuInitFailed: true,
          gpuInitError: "RuntimeException: OpenCL lib missing",
        }),
      }),
      todayIso: TODAY,
      anonymize: false,
    });
    const unanonJson = JSON.stringify(unanon);
    expect(Buffer.byteLength(unanonJson, "utf8")).toBeLessThan(108_000);
    expect(unanonJson).not.toContain("recipientsRaw");
    expect(unanonJson).not.toContain("Tredjepart Forælder Hansen");

    const d = unanon.itemData as BundleItemDataView;
    expect(d.deviceInfo.backend).toBe("GPU");
    expect(d.deviceInfo.gpuInitError).toBe(
      "RuntimeException: OpenCL lib missing",
    );
    expect(d.ugeplaner[0]?.plainText.length).toBe(longUge.length);
    expect(d.ugeplaner[1]?.plainText).toContain("Medbring vinkelmåler");
    expect(Object.keys(d.rawKeySchemas)).toHaveLength(2);
    expect(d.threads[0]?.debugMeta.recipientCount).toBe(1);
    expect(d.threads[0]?.debugMeta.rawKeys).toBeUndefined();
    expect(d.threads[1]?.debugMeta.rawKeys).toEqual(sharedKeys);
    expect(d.attachmentTextCache["att-1"]?.length).toBeLessThanOrEqual(600);
    expect(d.lessons.every((l) => l.date <= "2026-12-02")).toBe(true);
    expect(d.presence.length).toBeGreaterThan(0);
    expect(d.sfoHistory.totalEntries).toBeGreaterThan(0);
    expect(d.meetings.totalCount).toBeGreaterThan(0);
    expect(d.birthdays.totalCount).toBeGreaterThan(0);
    expect(d.noiseProfile.dismissedCount).toBe(2);
    expect(d.actions.every((a) => Boolean(a.producedBy))).toBe(true);
    expect(Object.keys(d.actionSourceMap).length).toBeGreaterThan(0);
    expect(d.llmRunStats).not.toBeNull();
    expect(d.providerDiagnostics).not.toBeNull();

    const anonJson = JSON.stringify(
      buildBenchmarkBundlePayload(heavyState, TODAY, true, {
        excludePrivateThreads: true,
      }),
    );
    expect(Buffer.byteLength(anonJson, "utf8")).toBeLessThan(108_000);
    for (const tok of ["[INSTITUTION_1]", "[KLASSE_1]", "[GRUPPE_1]"]) {
      expect(anonJson).toContain(tok);
    }
    const piiBlocked = [
      "Birkehøj Skole",
      "0.A Forældre",
      "Kontaktbog Emil",
      "Emil",
      "Tredjepart",
    ];
    for (const pii of piiBlocked) expect(anonJson).not.toContain(pii);
  });

  it("defaults GDPR switches to true in UI/hooks and tightens Kontaktbog + small thread filtering", async () => {
    const state = buildDemoState(TODAY);
    const th0 = state.threads[0];
    if (!th0) throw new Error("Missing thread");
    state.threads.push(
      {
        ...th0,
        threadId: "th-private-1",
        subject: "Kontaktbog Emil — trivsel",
      },
      {
        ...th0,
        threadId: "th-private-small",
        subject: "Klasse 0.A forældre: trivsel",
        debugMeta: {
          matchedChild: "Emil",
          matchReason: "id-match",
          institutionCode: "SK01",
          rawKeys: [],
          regardingChildrenRaw: [],
          recipientsRaw: [1, 2, 3, 4],
          sharedWithGroupsRaw: [{ name: "0.A Forældre" }],
        },
      },
    );

    const isPriv = (subject: string, recipientCount: number, grp?: string) =>
      isPrivateSnapshotThread({
        subject,
        debugMeta: {
          recipientCount,
          sharedWithGroupsRaw: grp ? [{ name: grp }] : [],
        },
      });
    expect(isPriv("Klasse 2.A - Kontaktbog", 2, "2.A")).toBe(true);
    expect(isPriv("0.A forældre: legeaftale", 5, "0.A")).toBe(true);
    expect(isPriv("Snak om barn", 5)).toBe(true);
    expect(isPriv("Juletrivselsarrangement i 2.B", 25, "2.B")).toBe(false);

    const target: BetaReportTarget = {
      itemKind: "sync_snapshot",
      title: "Aula-struktur",
      assignedChild: null,
      itemData: {
        threads: [
          { threadId: "th-class", subject: "Ugebrev 2.B" },
          { threadId: "th-private-1", subject: "Kontaktbog Emil — trivsel" },
        ],
      },
    };
    const { bridge } = createFakeAulaBridge();
    const modalHtml = renderToString(
      h(BetaReportModal, {
        target,
        childrenList: state.children,
        accountToken: "tok-1",
        bridge,
        onClose: () => undefined,
      }),
    );
    expect(modalHtml).toContain("Fast tryghedsgaranti");
    expect(modalHtml).toContain(
      "private 1:1-beskeder / kontaktbøger udelades altid",
    );
    expect(modalHtml.match(/type="checkbox"/g)?.length).toBe(1);
    expect(JSON.stringify(buildModalBasePayload(target, true))).not.toContain(
      "th-private-1",
    );

    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: state.session,
        needsReauth: false,
        childrenCount: 2,
        syncing: false,
        diagnostics: state.diagnostics,
        onSendBenchmarkBundle: async () => ({ ok: true }),
      } as unknown as Parameters<typeof PrivacyAndEngineTab>[0]),
    );
    expect(tabHtml).toContain("Udelad private 1:1-beskeder / kontaktbøger");
    expect(tabHtml.match(/type="checkbox"[^>]*checked/g)?.length).toBe(2);

    const sentBodies: string[] = [];
    let ctrl!: ReturnType<typeof useNoiseAndFeedback>;
    function Harness() {
      ctrl = useNoiseAndFeedback({
        bridge: makeFeedbackCaptureBridge(bridge, sentBodies),
        state,
        updateState: () => undefined,
        accountToken: "tok-1",
        todayIso: TODAY,
        setBannerError: () => undefined,
      });
      return null;
    }
    renderToString(h(Harness, null));
    expect(ctrl.excludePrivateThreads).toBe(true);
    expect((await ctrl.handleSendBenchmarkBundle(true)).ok).toBe(true);
    expect(sentBodies[0]).toContain("excludePrivateThreads=true");
    expect(sentBodies[0]).not.toContain("th-private-1");
    expect(sentBodies[0]).not.toContain("th-private-small");

    await ctrl.handleSendBenchmarkBundle(false, false);
    expect(sentBodies[1]).toContain("excludePrivateThreads=false");
    expect(sentBodies[1]).toContain("th-private-1");
  });
});
