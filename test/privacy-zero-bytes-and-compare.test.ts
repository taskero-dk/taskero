import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildActionReportTarget } from "../src/auth/beta-feedback-api.ts";
import {
  NOISE_AUTO_SHARE_STORAGE_KEY,
  readAutoShareNoisePref,
  writeAutoShareNoisePref,
} from "../src/auth/beta-report-telemetry.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import {
  DEFAULT_LOCAL_COMPARE_SAMPLE,
  LocalAiCompareCard,
  runLocalEngineComparison,
} from "../src/components/LocalAiCompareCard.tsx";
import { NoiseLearningCard } from "../src/components/NoiseLearningCard.tsx";
import { NoiseToastBanner } from "../src/components/OverblikSuppressedAndMenus.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { useNoiseAndFeedback } from "../src/useNoiseAndFeedback.ts";
import { makeFeedbackCaptureBridge } from "./benchmark-test-helpers.ts";
import {
  createMemStorage,
  makeIosBridge,
  makeIosLearningState,
  makePiiTestAction,
  PHASE2_OWNED_FILES,
  PII_LEAK_TOKENS,
  TEST_TODAY,
} from "./learning-telemetry-fixtures.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("Phase 2: True zero-bytes noise default & on-device engine proof", () => {
  it("keeps Støj strictly local (0 network bytes) by default and shares only on explicit opt-in", async () => {
    const state = makeIosLearningState();
    const act = makePiiTestAction();
    state.actions = [act, ...state.actions];

    const { bridge: baseBridge } = createFakeAulaBridge();
    const sentBodies: string[] = [];
    const capBridge = makeFeedbackCaptureBridge(baseBridge, sentBodies);
    const aulaSpy = vi.fn(capBridge.aulaHttpRequest);
    capBridge.aulaHttpRequest = aulaSpy;

    const origFetch = globalThis.fetch;
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.reject(new Error("Unexpected network fetch")),
    );
    globalThis.fetch = fetchSpy;

    let latestState = state;
    let ctrl!: ReturnType<typeof useNoiseAndFeedback>;
    function Harness() {
      ctrl = useNoiseAndFeedback({
        bridge: capBridge,
        state: latestState,
        updateState: (updater) => {
          latestState = updater(latestState);
        },
        accountToken: "tok-beta",
        todayIso: TEST_TODAY,
        setBannerError: () => undefined,
      });
      return null;
    }

    try {
      renderToString(h(Harness, null));
      expect(ctrl.autoShareNoise).toBe(false);

      await ctrl.handleQuickFlagAction(act, "noise");
      expect(sentBodies).toHaveLength(0);
      expect(fetchSpy).toHaveBeenCalledTimes(0);
      expect(aulaSpy).toHaveBeenCalledTimes(0);
      expect(latestState.noiseProfile?.dismissedIds).toContain(act.id);

      const shared = await ctrl.handleShareLastNoise();
      expect(shared).toBe(true);
      expect(sentBodies).toHaveLength(1);
      expect(sentBodies[0]).toContain('"reasonCode":"noise"');
      for (const leaked of PII_LEAK_TOKENS) {
        expect(sentBodies[0]).not.toContain(leaked);
      }

      const secondShare = await ctrl.handleShareLastNoise();
      expect(secondShare).toBe(false);
      expect(sentBodies).toHaveLength(1);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("renders honest ActionCard Støj button, NoiseToastBanner share states, retention copy & persisted opt-in", async () => {
    const act = makePiiTestAction();
    const closedCardHtml = renderToString(
      h(ActionCard, {
        action: act,
        copiedBox: null,
        quickFlagged: true,
        onCheck: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
        onQuickFlag: vi.fn(),
        onReport: vi.fn(),
      }),
    );
    expect(closedCardHtml).toContain('aria-label="Flere handlinger"');
    expect(closedCardHtml).not.toContain(">Støj<");

    const cardHtml = renderToString(
      h(ActionCard, {
        action: act,
        copiedBox: null,
        quickFlagged: true,
        defaultMenuOpen: true,
        onCheck: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
        onQuickFlag: vi.fn(),
        onReport: vi.fn(),
      }),
    );
    expect(cardHtml).toContain("Støj");
    expect(cardHtml).not.toContain("Støj sendt");

    const beforeShareToast = renderToString(
      h(NoiseToastBanner, {
        toast: {
          actionId: act.id,
          title: "Ugebrev 48",
          learnedRuleLabel: "ugebrev",
          sharedToBeta: false,
        },
        canShare: true,
        onShare: vi.fn(),
        onUndo: vi.fn(),
      }),
    );
    expect(beforeShareToast).toContain("Del anonymt");
    expect(beforeShareToast).toContain("Fortryd");
    expect(beforeShareToast).not.toContain("Sendt anonymt");

    const afterShareToast = renderToString(
      h(NoiseToastBanner, {
        toast: {
          actionId: act.id,
          title: "Ugebrev 48",
          learnedRuleLabel: "ugebrev",
          sharedToBeta: true,
        },
        canShare: true,
        onShare: vi.fn(),
        onUndo: vi.fn(),
      }),
    );
    expect(afterShareToast).toContain("Sendt anonymt");
    expect(afterShareToast).not.toContain(">Del anonymt<");

    const store = createMemStorage();
    expect(readAutoShareNoisePref(store)).toBe(false);
    writeAutoShareNoisePref(true, store);
    expect(store.getItem(NOISE_AUTO_SHARE_STORAGE_KEY)).toBe("1");
    expect(readAutoShareNoisePref(store)).toBe(true);
    writeAutoShareNoisePref(false, store);
    expect(readAutoShareNoisePref(store)).toBe(false);

    const cardDefaultHtml = renderToString(
      h(NoiseLearningCard, {
        onRemoveRule: vi.fn(),
        onResetFilter: vi.fn(),
      }),
    );
    expect(cardDefaultHtml).toContain(
      "Del automatisk anonymiserede støjmønstre med Taskero Beta",
    );
    expect(cardDefaultHtml.match(/type="checkbox"[^>]*checked/g)).toBeNull();

    const cardEnabledHtml = renderToString(
      h(NoiseLearningCard, {
        autoShareNoise: true,
        onRemoveRule: vi.fn(),
        onResetFilter: vi.fn(),
      }),
    );
    expect(cardEnabledHtml.match(/type="checkbox"[^>]*checked/g)?.length).toBe(
      1,
    );

    const state = makeIosLearningState();
    const { bridge } = createFakeAulaBridge();
    const sentBodies: string[] = [];
    const capBridge = makeFeedbackCaptureBridge(bridge, sentBodies);
    let ctrl!: ReturnType<typeof useNoiseAndFeedback>;
    function OptInHarness() {
      ctrl = useNoiseAndFeedback({
        bridge: capBridge,
        state,
        updateState: () => undefined,
        accountToken: "tok-beta",
        todayIso: TEST_TODAY,
        setBannerError: () => undefined,
      });
      return null;
    }
    renderToString(h(OptInHarness, null));
    ctrl.setAutoShareNoise(true);
    await ctrl.handleQuickFlagAction(act, "noise");
    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0]).toContain('"reasonCode":"noise"');

    const modalHtml = renderToString(
      h(BetaReportModal, {
        target: buildActionReportTarget(state, act, {
          bridge: capBridge,
          initialReasonCode: "wrong_date",
        }),
        childrenList: state.children,
        accountToken: "tok-beta",
        bridge: capBridge,
        onClose: vi.fn(),
      }),
    );
    expect(modalHtml).toContain("60 dage");
    expect(modalHtml).toContain("slettes fra din konto");
    expect(modalHtml).not.toMatch(/https?:\/\//i);
  });

  it("mounts LocalAiCompareCard under LocalGemmaCard and executes 0-network comparisons on iOS & Android", async () => {
    const state = makeIosLearningState();
    const { bridge: baseBridge } = createFakeAulaBridge();

    const compareCardHtml = renderToString(
      h(LocalAiCompareCard, { bridge: baseBridge }),
    );
    expect(compareCardHtml).toContain("Bevis det på min telefon");
    expect(compareCardHtml).toContain(
      "Kør lokal sammenligning (0 bytes til skyen)",
    );
    expect(compareCardHtml).toContain("Tirsdag:");

    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge: baseBridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: state.session,
        needsReauth: false,
        childrenCount: 2,
        syncing: false,
        diagnostics: state.diagnostics,
        onRefreshAccount: async () => undefined,
        onLogoutAccount: async () => undefined,
        onOpenAccountGate: () => undefined,
        onLoginMitId: async () => undefined,
        onSyncNow: async () => undefined,
        onLogout: async () => undefined,
        onSwitchToDemo: () => undefined,
        onWipeLocalData: async () => undefined,
        onRemoveNoiseRule: () => undefined,
        onResetNoiseFilter: () => undefined,
        onSendBenchmarkBundle: async () => ({ ok: true }),
      }),
    );
    expect(tabHtml).toContain("Bevis det på min telefon");
    expect(tabHtml).toContain(
      "Del automatisk anonymiserede støjmønstre med Taskero Beta",
    );
    expect(tabHtml.match(/type="checkbox"[^>]*checked/g)?.length).toBe(2);

    const origFetch = globalThis.fetch;
    const fetchSpy = vi.fn<typeof fetch>(() =>
      Promise.reject(new Error("Unexpected network fetch")),
    );
    globalThis.fetch = fetchSpy;
    try {
      const llmSpy = vi.fn(baseBridge.runLocalGemmaPrompt);
      const androidNoModel = {
        ...baseBridge,
        isAndroid: () => true,
        isIos: () => false,
        getPlatform: () => "android" as const,
        runLocalGemmaPrompt: llmSpy,
        getDeviceInfo: async () => ({
          ...(await baseBridge.getDeviceInfo()),
          modelPath: null,
        }),
      };

      const noModelRes = await runLocalEngineComparison({
        bridge: androidNoModel,
        text: DEFAULT_LOCAL_COMPARE_SAMPLE,
        todayIso: TEST_TODAY,
      });
      expect(noModelRes.heuristicItems.length).toBeGreaterThanOrEqual(2);
      expect(noModelRes.heuristicMs).toBeGreaterThanOrEqual(0);
      expect(noModelRes.llmAvailable).toBe(false);
      expect(noModelRes.llmUnavailableReason).toContain("50 ms");
      expect(noModelRes.llmUnavailableReason).toContain("skole-parser");
      expect(llmSpy).toHaveBeenCalledTimes(0);

      const androidLlmSpy = vi.fn(async () => ({
        available: true,
        modelName: "Gemma 4 E2B",
        output: JSON.stringify({
          actions: [
            {
              title: "Husk badetøj til svømning",
              type: "husk",
              date: "2026-12-01",
            },
          ],
        }),
      }));
      const androidWithModel = {
        ...androidNoModel,
        getDeviceInfo: async () => ({
          ...(await baseBridge.getDeviceInfo()),
          modelPath: "/data/local/gemma.litertlm",
        }),
        runLocalGemmaPrompt: androidLlmSpy,
      };
      const androidLlmRes = await runLocalEngineComparison({
        bridge: androidWithModel,
        text: DEFAULT_LOCAL_COMPARE_SAMPLE,
        todayIso: TEST_TODAY,
      });
      expect(androidLlmRes.llmAvailable).toBe(true);
      expect(androidLlmRes.llmEngineLabel).toContain("Gemma");
      expect(androidLlmRes.llmItems.length).toBeGreaterThanOrEqual(1);
      expect(androidLlmRes.llmMs).toBeGreaterThanOrEqual(0);
      expect(androidLlmSpy).toHaveBeenCalledTimes(1);

      const iosLlmSpy = vi.fn(async () => ({
        available: true,
        modelName: "Apple FoundationModels",
        output: JSON.stringify({
          actions: [
            {
              title: "Svar på juleklip",
              type: "svarfrist",
              date: "2026-12-04",
            },
          ],
        }),
      }));
      const iosWithModel = {
        ...makeIosBridge(baseBridge),
        getDeviceInfo: async () => ({
          ...(await baseBridge.getDeviceInfo()),
          modelPath: "apple-foundation-models",
        }),
        runLocalGemmaPrompt: iosLlmSpy,
      };
      const iosRes = await runLocalEngineComparison({
        bridge: iosWithModel,
        text: DEFAULT_LOCAL_COMPARE_SAMPLE,
        todayIso: TEST_TODAY,
      });
      expect(iosRes.llmAvailable).toBe(true);
      expect(iosRes.llmEngineLabel).toContain("Apple Intelligence");
      expect(iosRes.llmItems.length).toBeGreaterThanOrEqual(1);
      expect(iosLlmSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledTimes(0);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it("enforces < 400 line caps (< 390 on PrivacyAndEngineTab) and hygiene rules on Phase 2 files", () => {
    const forbidden = [
      /rolig/i,
      /hvis du stadig driller/i,
      /\bstøtter Aula\b/i,
      /hjælp os forbedre/i,
    ];
    for (const rel of PHASE2_OWNED_FILES) {
      const full = resolve(MOBILE_ROOT, rel);
      if (!existsSync(full)) continue;
      const content = readFileSync(full, "utf8");
      const lines = content.split(/\r?\n/).length;
      const cap = rel.endsWith("PrivacyAndEngineTab.tsx") ? 390 : 400;
      expect(lines, `${rel} (${lines}L)`).toBeLessThan(cap);
      if (rel.startsWith("src/")) {
        expect(content).not.toMatch(new RegExp(`/${"con"}fig/`));
        for (const pattern of forbidden) {
          expect(content, `${rel} matched ${pattern}`).not.toMatch(pattern);
        }
      }
    }
  });
});
