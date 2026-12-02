import type { DeviceLlmRuntimeInfo } from "../src/aula/telemetry-types.ts";
import { TASKERO_API_BASE } from "../src/auth/taskero-account-api.ts";
import { DANISH_LOCAL_MODEL } from "../src/bridge/browser-fallback-bridge.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { TaskeroAppState } from "../src/types.ts";

export interface BundleItemDataView {
  deviceInfo: DeviceLlmRuntimeInfo;
  rawKeySchemas: Record<string, string[]>;
  threads: Array<{ debugMeta: Record<string, unknown> }>;
  ugeplaner: Array<{ plainText: string }>;
  attachmentTextCache: Record<string, string>;
  lessons: Array<{ date: string }>;
  presence: unknown[];
  sfoHistory: { totalEntries: number };
  meetings: { totalCount: number };
  birthdays: { totalCount: number };
  noiseProfile: { dismissedCount: number };
  actions: Array<{ producedBy: string }>;
  actionSourceMap: Record<string, string>;
  llmRunStats: unknown;
  providerDiagnostics: unknown;
}

export const RUNTIME_INFO: DeviceLlmRuntimeInfo = {
  manufacturer: "Google",
  model: "Pixel 9",
  sdkInt: 35,
  totalMemMb: 12288,
  availMemMb: 4800,
  lowMemory: false,
  activeModelKey: DANISH_LOCAL_MODEL.fileName,
  modelFormat: "gguf",
  backend: "GPU",
  gpuInitFailed: false,
  lastInitMs: 1240,
  lastError: null,
};

export function makeDeviceBridge(
  base: TaskeroBridge,
  extra: Record<string, unknown> = {},
): TaskeroBridge {
  return {
    ...base,
    getDeviceInfo: async () => ({
      ramGb: 8,
      availMemMb: 3100,
      lowMemory: false,
      modelPath: `/data/user/0/dk.taskero.app/files/${DANISH_LOCAL_MODEL.fileName}`,
      sdkInt: 35,
      hasCalendarPerm: false,
      hasNotificationPerm: false,
    }),
    ...extra,
  } as TaskeroBridge;
}

export function makeFeedbackCaptureBridge(
  bridge: TaskeroBridge,
  sentBodies: string[],
): TaskeroBridge {
  return {
    ...bridge,
    isAndroid: () => true,
    aulaHttpRequest: async (req) => {
      if (req.url === `${TASKERO_API_BASE}/api/beta-feedback`) {
        sentBodies.push(req.body ?? "");
        return {
          status: 201,
          body: JSON.stringify({ ok: true, reportId: "rep-1" }),
        };
      }
      return bridge.aulaHttpRequest(req);
    },
  };
}

export function buildHeavyBenchmarkState(
  synced: TaskeroAppState,
  demo: TaskeroAppState,
  longUge: string,
  sharedKeys: string[],
): TaskeroAppState {
  const baseThread = demo.threads[0];
  const baseUge = demo.ugeplaner[0];
  if (!baseThread || !baseUge) throw new Error("Missing demo fixtures");

  return {
    ...synced,
    attachmentTextCache: { "att-1": "A".repeat(900) },
    noiseProfile: {
      dismissedIds: ["d1", "d2"],
      flagEvents: [],
      learnedRules: [],
    },
    ugeplaner: [
      { ...baseUge, plainText: longUge },
      ...Array.from({ length: 7 }, (_, i) => ({
        ...baseUge,
        id: `Docendo:${i}:denne_uge`,
        provider: "Docendo",
        plainText: `${"Æøå tekst uden handling i ugeplanen. ".repeat(400)}\nOnsdag 2/12: Medbring vinkelmåler.`,
      })),
    ],
    threads: Array.from({ length: 14 }, (_, i) => ({
      ...baseThread,
      threadId: `th-bulk-${i}`,
      subject: i === 0 ? "Kontaktbog Emil" : `Klasseinfo ${i}`,
      sender: `Forælder ${i}`,
      childName: "Emil",
      bodyText: "Æøå ".repeat(600),
      debugMeta: {
        matchedChild: i === 1 ? null : "Emil",
        matchReason: i === 1 ? "unmatched" : "id-match",
        institutionCode: "SK01",
        rawKeys: sharedKeys,
        regardingChildrenRaw: [{ displayName: "Emil Test" }],
        recipientsRaw: [{ fullName: "Tredjepart Forælder Hansen" }],
        sharedWithGroupsRaw:
          i === 0 ? [] : [{ id: "g1", name: "0.A Forældre" }],
      },
    })),
  };
}
