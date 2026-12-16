import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildMissedActionSubmission } from "../src/aula/missed-action-helper.ts";
import {
  buildBenchmarkBundlePayload,
  buildBenchmarkBundlePayloadAsync,
} from "../src/auth/benchmark-bundle.ts";
import {
  APP_VERSION,
  APP_VERSION_CODE,
  buildActionReportTarget,
  submitQuickActionFlag,
} from "../src/auth/beta-feedback-api.ts";
import {
  buildBetaReportSubmissionFields,
  buildLearningTelemetryContext,
} from "../src/auth/beta-report-telemetry.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import { useNoiseAndFeedback } from "../src/useNoiseAndFeedback.ts";
import {
  makeDeviceBridge,
  makeFeedbackCaptureBridge,
  RUNTIME_INFO,
} from "./benchmark-test-helpers.ts";
import {
  LEARNING_TURBO_OWNED_FILES,
  makeIosBridge,
  makeIosLearningState,
  makePiiTestAction,
  PII_LEAK_TOKENS,
  TEST_TODAY,
} from "./learning-telemetry-fixtures.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

describe("Turbo-charged telemetry, PII scrubbing & feedback-to-benchmark digest", () => {
  it("enriches learningContext (platform, aiEngine, providers, provenance, scrubbed noise stems) across mobile + bundle", async () => {
    const state = makeIosLearningState();
    const { bridge: baseBridge } = createFakeAulaBridge();
    const iosBridge = makeIosBridge(baseBridge);

    const act = state.actions[0];
    expect(act).toBeDefined();
    if (!act) return;

    const ctx = buildLearningTelemetryContext({
      state,
      bridge: iosBridge,
      action: act,
      anonymize: true,
    });
    expect(ctx.platform).toBe("ios");
    expect(ctx.aiEngineKind).toBe("apple_intelligence");
    expect(ctx.modelFormat).toBe("foundation-models");
    expect(ctx.backend).toBe("ANE");
    expect(ctx.providers).toEqual(["EasyIQ", "MinUddannelse"]);
    expect(ctx.actionMeta?.producedBy).toBe("llm");
    expect(ctx.actionMeta?.sourceChannel).toBe("ugeplan");
    const stems = ctx.noiseProfile.learnedRules[0]?.stems ?? [];
    expect(stems).toContain("besøg");
    expect(stems).toContain("kirke");
    for (const pii of ["emil", "birkehøj", "20304050"]) {
      expect(stems).not.toContain(pii);
    }

    const bundle = (await buildBenchmarkBundlePayloadAsync({
      state,
      bridge: makeDeviceBridge(baseBridge, {
        getDeviceAndLlmInfo: async () => RUNTIME_INFO,
      }),
      todayIso: TEST_TODAY,
      anonymize: true,
    })) as {
      itemData: {
        platform: string;
        noiseProfile: { learnedRules: Array<{ stems: string[] }> };
      };
    };
    expect(bundle.itemData.platform).toBe("android");
    expect(bundle.itemData.noiseProfile.learnedRules[0]?.stems).not.toContain(
      "emil",
    );

    const directBundle = buildBenchmarkBundlePayload(
      state,
      TEST_TODAY,
      true,
    ) as {
      itemData: { platform: string };
    };
    expect(directBundle.itemData.platform).toBe("ios");
  });

  it("scrubs PII consistently in BetaReportModal, quick-flag, and missed-action reports + blocks private 1:1 threads", async () => {
    const state = makeIosLearningState();
    const { bridge: baseBridge } = createFakeAulaBridge();
    const sentBodies: string[] = [];
    const capBridge = makeFeedbackCaptureBridge(baseBridge, sentBodies);

    const actionWithPii = makePiiTestAction();
    state.actions = [actionWithPii, ...state.actions];
    state.actionSourceMap = {
      ...state.actionSourceMap,
      "act-pii-1": "th:demo-th1",
    };
    const th0 = state.threads[0];
    if (!th0) throw new Error("Missing thread fixture");
    th0.debugMeta = {
      matchedChild: "Emil",
      matchReason: "id-match",
      institutionCode: "BH01",
      rawKeys: ["id", "subject"],
      regardingChildrenRaw: [
        { displayName: "Emil Hansen", fullName: "Emil Hansen" },
      ],
      recipientsRaw: [{ fullName: "Tredjepart Mor" }],
      sharedWithGroupsRaw: [{ name: "0.A Forældre" }],
    };

    await submitQuickActionFlag({
      bridge: capBridge,
      token: "tok-beta",
      state,
      action: actionWithPii,
      reasonCode: "noise",
    });
    const quickBodyDefault = sentBodies[0] ?? "";
    expect(quickBodyDefault).toContain('"platform":"android"');
    expect(quickBodyDefault).toContain('"aiEngineKind":"apple_intelligence"');
    for (const leaked of PII_LEAK_TOKENS) {
      expect(quickBodyDefault).not.toContain(leaked);
    }
    expect(quickBodyDefault).toContain("[redigeret af bruger]");
    expect(quickBodyDefault).not.toContain("Ring til");

    await submitQuickActionFlag({
      bridge: capBridge,
      token: "tok-beta",
      state,
      action: actionWithPii,
      reasonCode: "noise",
      includeRawDetails: true,
    });
    const quickBodyRaw = sentBodies[1] ?? "";
    for (const leaked of PII_LEAK_TOKENS) {
      expect(quickBodyRaw).not.toContain(leaked);
    }
    expect(quickBodyRaw).toContain("[tlf]");
    expect(quickBodyRaw).toContain("[email]");

    state.threads.push({
      ...th0,
      threadId: "th-priv-flag",
      subject: "Kontaktbog Emil",
      isSensitive403: true,
    });
    const privAction: ExtractedAction = {
      ...actionWithPii,
      id: "act-priv-1",
      quote: "Hemmelig 1:1 trivselsnote",
    };
    state.actionSourceMap["act-priv-1"] = "th:th-priv-flag";
    await submitQuickActionFlag({
      bridge: capBridge,
      token: "tok-beta",
      state,
      action: privAction,
      reasonCode: "wrong_child",
    });
    expect(sentBodies[2]).toContain(
      "[udeladt: privat 1:1-besked / kontaktbog]",
    );
    expect(sentBodies[2]).not.toContain("Hemmelig 1:1 trivselsnote");

    const target = buildActionReportTarget(state, actionWithPii, {
      bridge: capBridge,
      initialReasonCode: "wrong_date",
    });
    const modalHtml = renderToString(
      h(BetaReportModal, {
        target,
        childrenList: state.children,
        accountToken: "tok-beta",
        bridge: capBridge,
        onClose: () => undefined,
      }),
    );
    expect(modalHtml).toContain("Lokal anonymisering");
    expect(modalHtml).toContain(
      "Kendte navne, e-mails &amp; telefonnumre renses lokalt",
    );
    expect(modalHtml).toContain("Hvad er den rigtige dato / frist?");

    const modalFields = buildBetaReportSubmissionFields({
      target,
      childrenList: state.children,
      excludePrivateThreads: true,
      includeRawDetails: true,
      anonymize: true,
      expectedChild: "Freja",
      note: "Skulle gælde Freja, ring 20304050",
      platform: "android",
    });
    const modalJson = JSON.stringify(modalFields);
    for (const leaked of PII_LEAK_TOKENS) {
      expect(modalJson).not.toContain(leaked);
    }

    const missed = buildMissedActionSubmission({
      state,
      title: "Husk svømmetøj for Emil",
      child: "Emil",
      dateIso: "2026-12-04",
      itemType: "husk",
      channel: "thread",
      sourceKey: "th:demo-th1",
      extraNote: "Ring 20304050",
      anonymize: true,
      addToChecklist: false,
      platform: "ios",
    });
    const missedStr = JSON.stringify(missed.report);
    expect(missedStr).toContain('"platform":"ios"');
    expect(missedStr).toContain('"missedChannel":"thread"');
    for (const leaked of ["Emil", "Tredjepart Mor", "20304050"]) {
      expect(missedStr).not.toContain(leaked);
    }
  });

  it("exposes frictionless ActionCard quick buttons and routes initialReasonCode + live noise learning", async () => {
    const state = makeIosLearningState();
    const { bridge: baseBridge } = createFakeAulaBridge();
    const sentBodies: string[] = [];
    const capBridge = makeFeedbackCaptureBridge(baseBridge, sentBodies);
    const act = state.actions[0];
    if (!act) throw new Error("Missing action fixture");

    const baseCard = {
      action: act,
      copiedBox: null,
      onCheck: vi.fn(),
      onCopyMobilePay: vi.fn(),
      onOpenUrl: vi.fn(),
      onQuickFlag: vi.fn(),
      onReport: vi.fn(),
    };
    const labels = ["Støj", "Forkert barn", "Forkert dato", "Rapportér"];
    const closedHtml = renderToString(h(ActionCard, baseCard));
    expect(closedHtml).toContain('aria-label="Flere handlinger"');
    for (const label of labels) expect(closedHtml).not.toContain(label);
    const cardHtml = renderToString(
      h(ActionCard, { ...baseCard, defaultMenuOpen: true }),
    );
    for (const label of labels) expect(cardHtml).toContain(label);
    expect(cardHtml).not.toContain("Støj sendt");

    let ctrl!: ReturnType<typeof useNoiseAndFeedback>;
    function Harness() {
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
    renderToString(h(Harness, null));
    expect(
      buildActionReportTarget(state, act, {
        bridge: capBridge,
        initialReasonCode: "wrong_date",
      }).initialReasonCode,
    ).toBe("wrong_date");
    await ctrl.handleQuickFlagAction(act, "noise");
    expect(sentBodies).toHaveLength(0);
    const shared = await ctrl.handleShareLastNoise();
    expect(shared).toBe(true);
    expect(sentBodies).toHaveLength(1);
    expect(sentBodies[0]).toContain('"reasonCode":"noise"');

    const missedSub = buildMissedActionSubmission({
      state,
      title: "Husk regntøj",
      child: "Emil",
      dateIso: "2026-12-04",
      itemType: "husk",
      channel: "ugeplan",
      sourceKey: "",
      extraNote: "",
      anonymize: true,
      addToChecklist: false,
    });
    const missedRes = await ctrl.handleSubmitMissedAction(missedSub);
    expect(missedRes.ok).toBe(true);
    expect(sentBodies[1]).toContain('"platform":"android"');
    expect(sentBodies[1]).toContain('"aiEngineKind":"apple_intelligence"');
  });

  it("preserves v0.3.23-beta / 63 constants and OSS / Danish copy safety across modified files", () => {
    expect(APP_VERSION).toBe("0.3.23-beta");
    expect(APP_VERSION_CODE).toBe(63);
    const badPath = new RegExp(`/${"con"}fig/`);
    const badMail = /@(?:gmail\.com|hotmail\.|outlook\.|live\.dk|icloud\.com)/i;
    for (const rel of LEARNING_TURBO_OWNED_FILES) {
      const full = join(MOBILE_ROOT, rel);
      if (!existsSync(full)) continue;
      const content = readFileSync(full, "utf8");
      expect(content).not.toMatch(badPath);
      expect(content).not.toMatch(badMail);
      expect(content).not.toMatch(/rolig/i);
      expect(content).not.toContain("hvis du stadig driller");
      expect(content).not.toContain("hjælp os forbedre");
    }
  });
});
