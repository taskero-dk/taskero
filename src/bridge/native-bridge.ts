import type { GemmaModelStatus, TaskeroPlatform } from "../types.ts";
import {
  normalizeInstalledFiles,
  parseDeviceLlmRuntimeInfo,
} from "./bridge-parsers.ts";
import type { TaskeroBridge } from "./bridge-types.ts";
import { createBrowserFallbackBridge } from "./browser-fallback-bridge.ts";

export {
  normalizeInstalledFiles,
  parseDeviceLlmRuntimeInfo,
  parseLlmRuntimeStatusEvent,
} from "./bridge-parsers.ts";
export type {
  DeviceLlmRuntimeInfo,
  ExtractTextRequest,
  ExtractTextResult,
  HttpBridgeRequest,
  HttpBridgeResponse,
  NativeWidgetPayload,
  OnnxBatchClassifyResult,
  OnnxGateStatus,
  TaskeroBridge,
} from "./bridge-types.ts";
export { createBrowserFallbackBridge } from "./browser-fallback-bridge.ts";

interface RawNativeInterface {
  platform?: "android" | "ios";
  callAsync(callId: string, method: string, argsJson: string): void;
  getSyncInfo?(): string;
}

interface WebKitNativeHandler {
  postMessage(payload: {
    callId: string;
    method: string;
    argsJson: string;
  }): void;
}

declare global {
  interface Window {
    TaskeroNative?: RawNativeInterface;
    webkit?: {
      messageHandlers?: {
        TaskeroNative?: WebKitNativeHandler;
      };
    };
    __taskeroResolve?: (callId: string, jsonPayload: string) => void;
  }
}

type PendingEntry = {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
};

const pendingCalls = new Map<string, PendingEntry>();
let seqCounter = 0;

function detectNativePlatform(): TaskeroPlatform {
  if (typeof window === "undefined") return "web";
  if (
    window.TaskeroNative?.platform === "ios" ||
    window.webkit?.messageHandlers?.TaskeroNative
  ) {
    return "ios";
  }
  if (window.TaskeroNative) return "android";
  return "web";
}

export function getBridgePlatform(bridge: TaskeroBridge): TaskeroPlatform {
  if (bridge.isAndroid()) return "android";
  if (bridge.isIos?.()) return "ios";
  return bridge.getPlatform?.() ?? "web";
}

export function isNativeBridge(bridge: TaskeroBridge): boolean {
  return getBridgePlatform(bridge) !== "web";
}

export function isIosBridge(bridge: TaskeroBridge): boolean {
  return getBridgePlatform(bridge) === "ios";
}

function ensureResolverRegistered(): void {
  if (typeof window === "undefined" || window.__taskeroResolve) return;
  window.__taskeroResolve = (callId: string, jsonPayload: string) => {
    const entry = pendingCalls.get(callId);
    if (!entry) return;
    pendingCalls.delete(callId);
    try {
      const parsed = JSON.parse(jsonPayload) as {
        ok?: boolean;
        result?: unknown;
        error?: string;
      };
      if (
        parsed &&
        parsed.ok === false &&
        parsed.error &&
        parsed.result === undefined
      ) {
        entry.reject(new Error(parsed.error));
        return;
      }
      entry.resolve(parsed?.result !== undefined ? parsed.result : parsed);
    } catch (err) {
      entry.reject(err instanceof Error ? err : new Error(String(err)));
    }
  };
}

function invokeNative<T>(method: string, args: unknown = {}): Promise<T> {
  ensureResolverRegistered();
  const rawIface =
    typeof window !== "undefined" ? window.TaskeroNative : undefined;
  const wkHandler =
    typeof window !== "undefined"
      ? window.webkit?.messageHandlers?.TaskeroNative
      : undefined;
  if (!rawIface?.callAsync && !wkHandler) {
    return Promise.reject(new Error(`Native bridge missing for ${method}`));
  }
  const callId = `c_${Date.now()}_${++seqCounter}`;
  const timeoutMs = method === "runLocalGemmaPrompt" ? 180_000 : 120_000;
  const argsJson = JSON.stringify(args);
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pendingCalls.has(callId)) {
        pendingCalls.delete(callId);
        reject(new Error(`Timeout waiting for native call ${method}`));
      }
    }, timeoutMs);
    pendingCalls.set(callId, {
      resolve: (val) => {
        clearTimeout(timer);
        resolve(val as T);
      },
      reject: (err) => {
        clearTimeout(timer);
        reject(err);
      },
    });
    if (rawIface?.callAsync) {
      rawIface.callAsync(callId, method, argsJson);
    } else {
      wkHandler?.postMessage({ callId, method, argsJson });
    }
  });
}

export type TaskeroBetaPromptBridge = TaskeroBridge & {
  consumePendingBetaFeedbackPrompt?: () => Promise<boolean>;
  recordBetaFeedbackSubmitted?: () => Promise<boolean>;
};

function run<T>(
  method: string,
  args: unknown,
  fallbackFn: (fb: TaskeroBridge) => Promise<T>,
): Promise<T> {
  if (detectNativePlatform() !== "web") return invokeNative<T>(method, args);
  return fallbackFn(createBrowserFallbackBridge());
}

async function runAndroidBoolean(method: string): Promise<boolean> {
  if (detectNativePlatform() !== "android") return false;
  try {
    return (await invokeNative<unknown>(method, {})) === true;
  } catch {
    return false;
  }
}

export const nativeBridge: TaskeroBetaPromptBridge = {
  isAndroid: () => detectNativePlatform() === "android",
  isIos: () => detectNativePlatform() === "ios",
  isNative: () => detectNativePlatform() !== "web",
  getPlatform: () => detectNativePlatform(),
  getAulaSessionStatus: () =>
    run("getAulaSessionStatus", {}, (fb) => fb.getAulaSessionStatus()),
  startAulaMitIdLogin: (mode = "oauth") =>
    run("startAulaMitIdLogin", { mode }, (fb) => fb.startAulaMitIdLogin(mode)),
  logoutAulaAndWipeSession: () =>
    run("logoutAulaAndWipeSession", {}, (fb) => fb.logoutAulaAndWipeSession()),
  aulaHttpRequest: (req) =>
    run("aulaHttpRequest", req, (fb) => fb.aulaHttpRequest(req)),
  extractImageOrPdfText: (req) =>
    run("extractImageOrPdfText", req, (fb) => fb.extractImageOrPdfText(req)),
  capturePhotoFromCamera: () =>
    run("capturePhotoFromCamera", {}, () =>
      Promise.resolve({
        ok: false,
        error: "Kamera kræver Taskero-appen på telefonen",
      }),
    ),
  runLocalGemmaPrompt: (prompt) =>
    run("runLocalGemmaPrompt", { prompt }, (fb) =>
      fb.runLocalGemmaPrompt(prompt),
    ),
  pickLocalGemmaModel: () =>
    run("pickLocalGemmaModel", {}, (fb) => fb.pickLocalGemmaModel()),
  getGemmaModelStatus: async () => {
    const status = await run<GemmaModelStatus>(
      "getGemmaModelStatus",
      {},
      (fb) => fb.getGemmaModelStatus(),
    );
    return {
      ...status,
      installedFiles: normalizeInstalledFiles(status?.installedFiles),
    };
  },
  startGemmaModelDownload: (allowCellular = false, model) =>
    run("startGemmaModelDownload", { allowCellular, model }, (fb) =>
      fb.startGemmaModelDownload(allowCellular, model),
    ),
  cancelGemmaModelDownload: (deletePartial = false) =>
    run("cancelGemmaModelDownload", { deletePartial }, (fb) =>
      fb.cancelGemmaModelDownload(deletePartial),
    ),
  deleteLocalGemmaModel: () =>
    run("deleteLocalGemmaModel", {}, (fb) => fb.deleteLocalGemmaModel()),
  getDeviceInfo: () => run("getDeviceInfo", {}, (fb) => fb.getDeviceInfo()),
  getDeviceAndLlmInfo: async () => {
    try {
      const raw = await run<unknown>("getDeviceAndLlmInfo", {}, (fb) =>
        fb.getDeviceAndLlmInfo(),
      );
      return parseDeviceLlmRuntimeInfo(raw);
    } catch {
      return null;
    }
  },
  requestCalendarPermissions: () =>
    run("requestCalendarPermissions", {}, (fb) =>
      fb.requestCalendarPermissions(),
    ),
  requestNotificationPermission: () =>
    run("requestNotificationPermission", {}, (fb) =>
      fb.requestNotificationPermission(),
    ),
  listWritableCalendars: () =>
    run("listWritableCalendars", {}, (fb) => fb.listWritableCalendars()),
  ensureTaskeroSharedCalendar: () =>
    run("ensureTaskeroSharedCalendar", {}, (fb) =>
      fb.ensureTaskeroSharedCalendar(),
    ),
  syncActionsToCalendar: (req) =>
    run("syncActionsToCalendar", req, (fb) => fb.syncActionsToCalendar(req)),
  postPackNotification: (req) =>
    run("postPackNotification", req, (fb) => fb.postPackNotification(req)),
  updateHomeWidget: (payload) =>
    run("updateHomeWidget", payload, (fb) => fb.updateHomeWidget(payload)),
  configureBackgroundSync: (enabled) =>
    run("configureBackgroundSync", { enabled }, (fb) =>
      fb.configureBackgroundSync(enabled),
    ),
  pollSfoPresenceNow: () =>
    run("pollSfoPresenceNow", {}, () => Promise.resolve(false))
      .then((v) => v === true)
      .catch(() => false),
  openBatteryOptimizationSettings: () =>
    runAndroidBoolean("openBatteryOptimizationSettings"),
  setSystemBarTheme: (isDark) =>
    run("setSystemBarTheme", { isDark }, (fb) => fb.setSystemBarTheme(isDark)),
  openExternalUrl: (url) =>
    run("openExternalUrl", { url }, (fb) => fb.openExternalUrl(url)),
  openAulaAttachment: (req) =>
    run("openAulaAttachment", req, (fb) =>
      fb.openAulaAttachment
        ? fb.openAulaAttachment(req)
        : Promise.resolve({
            ok: false,
            error: "Kræver Taskero-appen på telefonen",
          }),
    ),
  getPendingSharePayload: () =>
    run("getPendingSharePayload", {}, (fb) => fb.getPendingSharePayload()),
  consumeNativeCheckedIds: () =>
    run("consumeNativeCheckedIds", {}, (fb) => fb.consumeNativeCheckedIds()),
  getTaskeroAccount: () =>
    run("getTaskeroAccount", {}, (fb) => fb.getTaskeroAccount()),
  saveTaskeroAccount: (account) =>
    run("saveTaskeroAccount", account ?? { clear: true }, (fb) =>
      fb.saveTaskeroAccount(account),
    ),
  readNativeAppState: () =>
    run(
      "readNativeAppState",
      {},
      (fb) => fb.readNativeAppState?.() ?? Promise.resolve(null),
    ),
  writeNativeAppState: (stateJson) =>
    run(
      "writeNativeAppState",
      { stateJson },
      (fb) => fb.writeNativeAppState?.(stateJson) ?? Promise.resolve(),
    ),
  readNativeSfoLog: () =>
    run("readNativeSfoLog", {}, () => Promise.resolve(null)),
  setForegroundSyncActive: (active) =>
    run(
      "setForegroundSyncActive",
      { active },
      (fb) => fb.setForegroundSyncActive?.(active) ?? Promise.resolve(),
    ),
  reportBackgroundSyncResult: (report) =>
    run(
      "reportBackgroundSyncResult",
      report,
      (fb) => fb.reportBackgroundSyncResult?.(report) ?? Promise.resolve(),
    ),
  consumePendingBetaFeedbackPrompt: () =>
    runAndroidBoolean("consumePendingBetaFeedbackPrompt"),
  recordBetaFeedbackSubmitted: () =>
    runAndroidBoolean("recordBetaFeedbackSubmitted"),
  getAppUpdateStatus: () =>
    run("getAppUpdateStatus", {}, (fb) => fb.getAppUpdateStatus()),
  checkAppUpdate: (baseUrl) =>
    run("checkAppUpdate", baseUrl ? { baseUrl } : {}, (fb) =>
      fb.checkAppUpdate(baseUrl),
    ),
  downloadAndInstallAppUpdate: () =>
    run("downloadAndInstallAppUpdate", {}, (fb) =>
      fb.downloadAndInstallAppUpdate(),
    ),
  installDownloadedAppUpdate: () =>
    run("installDownloadedAppUpdate", {}, (fb) =>
      fb.installDownloadedAppUpdate(),
    ),
  getOnnxGateStatus: () =>
    run("getOnnxGateStatus", {}, (fb) =>
      fb.getOnnxGateStatus
        ? fb.getOnnxGateStatus()
        : Promise.reject(new Error("Missing")),
    ),
  classifySentencesOnnx: (texts) =>
    run("classifySentencesOnnx", { texts }, (fb) =>
      fb.classifySentencesOnnx
        ? fb.classifySentencesOnnx(texts)
        : Promise.reject(new Error("Missing")),
    ),
};

/** Records beta-feedback submission safely across Android/iOS/web to reset the 84h push cooldown. */
export async function recordBetaFeedbackSubmittedSafe(
  bridge: TaskeroBetaPromptBridge = nativeBridge,
): Promise<boolean> {
  try {
    return (await bridge.recordBetaFeedbackSubmitted?.()) === true;
  } catch {
    return false;
  }
}
