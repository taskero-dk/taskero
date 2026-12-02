import type { ExtractedAction } from "skole-parser";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { TaskeroAppState } from "../src/types.ts";

export const TEST_TODAY = "2026-11-26";

export const PHASE2_OWNED_FILES = [
  "src/auth/beta-report-telemetry.ts",
  "src/aula/missed-action-helper.ts",
  "src/useNoiseAndFeedback.ts",
  "src/components/ActionCard.tsx",
  "src/components/BetaReportModal.tsx",
  "src/components/OverblikSuppressedAndMenus.tsx",
  "src/components/OverblikTab.tsx",
  "src/components/NoiseLearningCard.tsx",
  "src/components/PrivacyAndEngineTab.tsx",
  "src/components/LocalAiCompareCard.tsx",
  "src/App.tsx",
  "test/learning-telemetry-turbo.test.ts",
  "test/privacy-zero-bytes-and-compare.test.ts",
];

export function createMemStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key: string) => map.get(key) ?? null,
    key: (index: number) => [...map.keys()][index] ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
  };
}

export const PII_LEAK_TOKENS = [
  "Emil",
  "Freja",
  "Noah",
  "20304050",
  "test@eksempel.dk",
  "Tredjepart Mor",
  "Mette Lærer",
];

export const LEARNING_TURBO_OWNED_FILES = [
  "src/auth/beta-feedback-api.ts",
  "src/auth/beta-report-scrub.ts",
  "src/auth/beta-report-telemetry.ts",
  "src/auth/benchmark-bundle.ts",
  "src/aula/missed-action-helper.ts",
  "src/aula/telemetry-types.ts",
  "src/components/ActionCard.tsx",
  "src/components/BetaReportModal.tsx",
  "src/useNoiseAndFeedback.ts",
];

export function makeIosBridge(base: TaskeroBridge): TaskeroBridge {
  return {
    ...base,
    isAndroid: () => false,
    isIos: () => true,
    getPlatform: () => "ios",
    getDeviceAndLlmInfo: async () => ({
      manufacturer: "Apple",
      model: "iPhone",
      sdkInt: 26,
      totalMemMb: 8192,
      availMemMb: null,
      lowMemory: false,
      activeModelKey: "apple-foundation-models",
      modelFormat: "foundation-models",
      backend: "ANE",
      gpuInitFailed: false,
      gpuInitError: null,
      lastInitMs: null,
      lastError: null,
    }),
  };
}

export function makeIosLearningState(todayIso = TEST_TODAY): TaskeroAppState {
  const base = buildDemoState(todayIso);
  const act = base.actions[0];
  if (!act) throw new Error("Missing demo action");
  return {
    ...base,
    noiseProfile: {
      dismissedIds: ["n1"],
      flagEvents: [],
      learnedRules: [
        {
          id: "rule-1",
          label: "Besøg · Kirke · Emil",
          stems: ["besøg", "kirke", "emil", "birkehøj", "20304050"],
          source: "calendar",
          createdAt: `${todayIso}T08:00:00Z`,
          lastMatchedAt: `${todayIso}T08:05:00Z`,
          matchCount: 3,
        },
      ],
    },
    diagnostics: {
      ...base.diagnostics,
      providers: ["EasyIQ", "MinUddannelse"],
      aiEngine: "Apple Intelligence + Apple Vision",
      deviceInfo: {
        manufacturer: "Apple",
        model: "iPhone 16 Pro",
        sdkInt: 26,
        totalMemMb: 8192,
        availMemMb: 4096,
        lowMemory: false,
        activeModelKey: "apple-foundation-models",
        modelFormat: "foundation-models",
        backend: "ANE",
        gpuInitFailed: false,
        lastInitMs: 120,
        lastError: null,
      },
      actionProducedBy: { [act.id]: "llm" },
    } as TaskeroAppState["diagnostics"],
  };
}

export function makePiiTestAction(): ExtractedAction {
  return {
    id: "act-pii-1",
    child: "Emil",
    source: "prose",
    date: "2026-12-03",
    deadline: null,
    type: "husk",
    title: "Ring til Emil på 20304050 eller test@eksempel.dk",
    timePlace: "Birkehøj Skole",
    rsvpPhone: "20304050",
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: "Hej Emil, skriv til Mette Lærer på test@eksempel.dk / 20304050",
    prepLeadDays: 1,
    smsRsvpHref: null,
  };
}
