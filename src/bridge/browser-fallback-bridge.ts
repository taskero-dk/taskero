import { APP_VERSION, APP_VERSION_CODE } from "../auth/beta-feedback-api.ts";
import type {
  AppUpdateStatus,
  LocalModelSpec,
  TaskeroAccountState,
} from "../types.ts";
import { createBrowserHoldsportFallbackMethods } from "./holdsport-bridge-methods.ts";
import type {
  TaskeroBetaPromptBridge,
  TaskeroBridge,
} from "./native-bridge.ts";

export const GEMMA_MODEL_DOWNLOAD_URL =
  "https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm/resolve/main/gemma-4-E4B-it.litertlm?download=true";
export const GEMMA_MODEL_TOTAL_BYTES = 3_659_530_240;

export const GEMMA_E2B_MODEL: LocalModelSpec = {
  id: "gemma-4-e2b-it",
  name: "Gemma 4 E2B (LiteRT-LM)",
  fileName: "gemma-4-E2B-it.litertlm",
  format: "litertlm",
  repoId: "litert-community/gemma-4-E2B-it-litert-lm",
  downloadUrl:
    "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm/resolve/main/gemma-4-E2B-it.litertlm?download=true",
  modelCardUrl:
    "https://huggingface.co/litert-community/gemma-4-E2B-it-litert-lm",
  sizeBytes: 2_588_147_712,
  sizeLabel: "2,4 GB",
  license: "Apache 2.0",
  minRamGb: 6,
  disableThinking: true,
  sha256: "181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c",
  badge: "Anbefalet lokal AI · 6+ GB",
  description:
    "Lettere Google-model på mobil-GPU/CPU (.litertlm, 2,4 GB) — god til flere Android-telefoner.",
};

export const DEFAULT_LOCAL_MODEL: LocalModelSpec = {
  id: "gemma-4-e4b-it",
  name: "Gemma 4 E4B (LiteRT-LM)",
  fileName: "gemma-4-E4B-it.litertlm",
  format: "litertlm",
  repoId: "litert-community/gemma-4-E4B-it-litert-lm",
  downloadUrl: GEMMA_MODEL_DOWNLOAD_URL,
  modelCardUrl:
    "https://huggingface.co/litert-community/gemma-4-E4B-it-litert-lm",
  sizeBytes: GEMMA_MODEL_TOTAL_BYTES,
  sizeLabel: "3,4 GB",
  license: "Apache 2.0",
  minRamGb: 8,
  disableThinking: true,
  sha256: "0b2a8980ce155fd97673d8e820b4d29d9c7d99b8fa6806f425d969b145bd52e0",
  badge: "Stor GPU-model · 8+ GB",
  description:
    "Større Google-model på telefonens GPU (.litertlm, 3,4 GB) — kræver fungerende GPU-driver.",
};

export const DANISH_LOCAL_MODEL: LocalModelSpec = {
  id: "dfm-mimir-v1.8-q4",
  name: "DFM Mimir v1.8 (Dansk · GGUF)",
  fileName: "dfm-mimir-v1.8-q4_k_m.gguf",
  format: "gguf",
  repoId: "danish-foundation-models/DFM-Mimir-v1.8-GGUF",
  downloadUrl:
    "https://huggingface.co/danish-foundation-models/DFM-Mimir-v1.8-GGUF/resolve/main/dfm-mimir-v1.8-q4_k_m.gguf?download=true",
  modelCardUrl:
    "https://huggingface.co/danish-foundation-models/DFM-Mimir-v1.8-GGUF",
  sizeBytes: 1_167_417_952,
  sizeLabel: "1,17 GB",
  license: "Apache 2.0",
  minRamGb: 4,
  disableThinking: true,
  sha256: "4260bbf62372581866adbc6b97550344c8b6c97e32298dad6ec13b499793163f",
  badge: "Eksperimentel CPU · Langsom (~45s)",
  description:
    "Dansk 64-lags model på CPU (1,17 GB) — langsom på mobil; brug hellere Dansk Hybrid-motor.",
};

export const LOCAL_MODEL_CATALOG: LocalModelSpec[] = [
  GEMMA_E2B_MODEL,
  DEFAULT_LOCAL_MODEL,
  DANISH_LOCAL_MODEL,
];

export function createBrowserFallbackBridge(): TaskeroBetaPromptBridge {
  const noopBool = async () => false;
  const fallback: TaskeroBridge = {
    isAndroid: () => false,
    isIos: () => false,
    isNative: () => false,
    getPlatform: () => "web",
    getAulaSessionStatus: async () => ({
      connected: false,
      authMode: "none",
      expiresAt: null,
      lastApiVersion: 25,
    }),
    startAulaMitIdLogin: async () => ({
      ok: false,
      error: "MitID Aula-login kræver Taskero-appen på telefonen.",
    }),
    logoutAulaAndWipeSession: async () => undefined,
    clearAttachmentCache: async () => undefined,
    aulaHttpRequest: async () => ({ status: 0, body: "" }),
    extractImageOrPdfText: async (req) => ({
      ok: false,
      text: "",
      pages: 0,
      engine: "browser-fallback",
      error: req.fileName
        ? `Offline OCR kræver Taskero-appen på telefonen (${req.fileName})`
        : "Offline OCR kræver Taskero-appen på telefonen",
    }),
    runLocalGemmaPrompt: async () => ({ available: false }),
    pickLocalGemmaModel: async () => ({
      ok: false,
      error: "Modelvalg kræver Taskero-appen på telefonen",
    }),
    getGemmaModelStatus: async () => ({
      state: "idle",
      bytesDownloaded: 0,
      totalBytes: DEFAULT_LOCAL_MODEL.sizeBytes,
      percent: 0,
      onWifi: true,
      freeMb: 16_384,
      modelPath: null,
      modelName: null,
      modelId: null,
      modelLabel: null,
      installedFiles: [],
      error: null,
      downloadUrl: DEFAULT_LOCAL_MODEL.downloadUrl,
    }),
    startGemmaModelDownload: async () => ({
      ok: false,
      started: false,
      error: "Model-download i appen kræver Taskero Android-appen",
    }),
    cancelGemmaModelDownload: async () => ({ ok: true }),
    deleteLocalGemmaModel: async () => ({ ok: true }),
    getDeviceInfo: async () => ({
      ramGb: 8,
      modelPath: null,
      sdkInt: 0,
      hasCalendarPerm: false,
      hasNotificationPerm: false,
    }),
    getDeviceAndLlmInfo: async () => null,
    requestCalendarPermissions: async () => false,
    requestNotificationPermission: async () => false,
    listWritableCalendars: async () => [
      {
        id: "demo-shared",
        name: "Skole & Børn (Demo)",
        accountName: "Lokal",
        isTaskeroShared: true,
      },
    ],
    ensureTaskeroSharedCalendar: async () => ({
      ok: true,
      calendarId: "demo-shared",
    }),
    syncActionsToCalendar: async ({ events }) => ({
      ok: true,
      upserted: events.length,
      updated: 0,
    }),
    postPackNotification: async () => ({ ok: true }),
    updateHomeWidget: async () => undefined,
    configureBackgroundSync: async () => undefined,
    pollSfoPresenceNow: noopBool,
    openBatteryOptimizationSettings: noopBool,
    setSystemBarTheme: async () => undefined,
    openExternalUrl: async (url) => {
      if (typeof window !== "undefined") window.open(url, "_blank", "noopener");
    },
    openAulaAttachment: async (req) => {
      if (typeof window !== "undefined") {
        window.open(req.url, "_blank", "noopener");
      }
      return { ok: true };
    },
    getPendingSharePayload: async () => null,
    consumeNativeCheckedIds: async () => [],
    getTaskeroAccount: async () => {
      try {
        if (typeof localStorage === "undefined") return null;
        const raw = localStorage.getItem("taskero-account-v1");
        return raw ? (JSON.parse(raw) as TaskeroAccountState) : null;
      } catch {
        return null;
      }
    },
    saveTaskeroAccount: async (account) => {
      try {
        if (typeof localStorage === "undefined") return;
        if (!account) localStorage.removeItem("taskero-account-v1");
        else
          localStorage.setItem("taskero-account-v1", JSON.stringify(account));
      } catch {
        // ignore storage restrictions
      }
    },
    readNativeAppState: async () => null,
    writeNativeAppState: async () => undefined,
    setForegroundSyncActive: async () => undefined,
    reportBackgroundSyncResult: async () => undefined,
    getAppUpdateStatus: async () => fallbackUpdateStatus("idle", null),
    checkAppUpdate: async () =>
      fallbackUpdateStatus(
        "error",
        "In-app opdatering kræver Taskero Android-appen.",
      ),
    downloadAndInstallAppUpdate: async () =>
      fallbackUpdateStatus(
        "error",
        "In-app opdatering kræver Taskero Android-appen.",
      ),
    installDownloadedAppUpdate: async () =>
      fallbackUpdateStatus(
        "error",
        "In-app opdatering kræver Taskero Android-appen.",
      ),
    getOnnxGateStatus: async () => ({
      available: false,
      ready: false,
      modelId: null,
      backend: "CPU",
    }),
    classifySentencesOnnx: async () => ({ available: false, results: [] }),
    ...createBrowserHoldsportFallbackMethods(),
  };
  return {
    ...fallback,
    consumePendingBetaFeedbackPrompt: noopBool,
    recordBetaFeedbackSubmitted: noopBool,
  };
}

function fallbackUpdateStatus(
  state: AppUpdateStatus["state"],
  error: string | null,
): AppUpdateStatus {
  return {
    state,
    currentVersionCode: APP_VERSION_CODE,
    currentVersionName: APP_VERSION,
    availableVersionCode: null,
    availableVersionName: null,
    sizeBytes: 0,
    bytesDownloaded: 0,
    percent: 0,
    uploadedAt: null,
    canInstallPackages: true,
    hasDownloadedApk: false,
    error,
  };
}
