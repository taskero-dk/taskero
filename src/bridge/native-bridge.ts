import { recordBetaNudgeSubmitted } from "../components/BetaFounderPromptCard.tsx";
import type {
  DeviceInfo,
  GemmaModelStatus,
  TaskeroPlatform,
} from "../types.ts";
import {
  normalizeInstalledFiles,
  parseDeviceLlmRuntimeInfo,
} from "./bridge-parsers.ts";
import type { TaskeroBridge } from "./bridge-types.ts";
import { createBrowserFallbackBridge } from "./browser-fallback-bridge.ts";
import { createNativeHoldsportBridgeMethods } from "./holdsport-bridge-methods.ts";

export {
  normalizeInstalledFiles,
  parseDeviceLlmRuntimeInfo,
  parseLlmRuntimeStatusEvent,
} from "./bridge-parsers.ts";
export type * from "./bridge-types.ts";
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

export function normalizeDeviceInfo(
  raw: DeviceInfo,
  platform: TaskeroPlatform,
): DeviceInfo {
  const p = raw.platform ?? platform;
  const ch =
    raw.distributionChannel ??
    (p === "ios"
      ? "ios"
      : p === "android"
        ? raw.otaEnabled === false
          ? "play"
          : "beta"
        : "web");
  return {
    ...raw,
    platform: p,
    distributionChannel: ch,
    otaEnabled:
      typeof raw.otaEnabled === "boolean" ? raw.otaEnabled : ch === "beta",
  };
}

export const isPlayChannelDeviceInfo = (
  info?: Pick<
    DeviceInfo,
    "distributionChannel" | "otaEnabled" | "platform"
  > | null,
): boolean =>
  Boolean(
    info &&
      (info.distributionChannel === "play" ||
        (info.platform === "android" && info.otaEnabled === false)),
  );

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

export function invokeNative<T>(
  method: string,
  args: unknown = {},
): Promise<T> {
  ensureResolverRegistered();
  const rawIface =
    typeof window !== "undefined" ? window.TaskeroNative : undefined;
  const wkHandler =
    typeof window !== "undefined"
      ? window.webkit?.messageHandlers?.TaskeroNative
      : undefined;
  if (!rawIface?.callAsync && !wkHandler)
    return Promise.reject(new Error(`Native bridge missing for ${method}`));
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

async function runBoolean(
  method: string,
  scope: "android" | "native",
): Promise<boolean> {
  const p = detectNativePlatform();
  if (scope === "android" ? p !== "android" : p === "web") return false;
  try {
    return (await invokeNative<unknown>(method, {})) === true;
  } catch {
    return false;
  }
}

const noArg = <T>(m: string, f: (b: TaskeroBridge) => Promise<T>) =>
  run(m, {}, f);
const noApp = (error: string) => Promise.resolve({ ok: false as const, error });
const opt = <T>(
  m: string,
  a: unknown,
  f: (b: TaskeroBridge) => Promise<T> | undefined,
  d: T,
) => run(m, a, (fb) => f(fb) ?? Promise.resolve(d));
const optVoid = (
  m: string,
  a: unknown,
  f: (b: TaskeroBridge) => Promise<void> | undefined,
) => opt(m, a, f, undefined);
const req = <T>(
  m: string,
  a: unknown,
  f: (b: TaskeroBridge) => Promise<T> | undefined,
) => run(m, a, (fb) => f(fb) ?? Promise.reject(new Error("Missing")));

export const nativeBridge: TaskeroBetaPromptBridge = {
  isAndroid: () => detectNativePlatform() === "android",
  isIos: () => detectNativePlatform() === "ios",
  isNative: () => detectNativePlatform() !== "web",
  getPlatform: () => detectNativePlatform(),
  getAulaSessionStatus: () =>
    noArg("getAulaSessionStatus", (fb) => fb.getAulaSessionStatus()),
  startAulaMitIdLogin: (mode = "oauth") =>
    run("startAulaMitIdLogin", { mode }, (fb) => fb.startAulaMitIdLogin(mode)),
  logoutAulaAndWipeSession: () =>
    noArg("logoutAulaAndWipeSession", (fb) => fb.logoutAulaAndWipeSession()),
  clearAttachmentCache: () =>
    optVoid("clearAttachmentCache", {}, (fb) => fb.clearAttachmentCache?.()),
  aulaHttpRequest: (req) =>
    run("aulaHttpRequest", req, (fb) => fb.aulaHttpRequest(req)),
  extractImageOrPdfText: (req) =>
    run("extractImageOrPdfText", req, (fb) => fb.extractImageOrPdfText(req)),
  capturePhotoFromCamera: () =>
    run("capturePhotoFromCamera", {}, () =>
      noApp("Kamera kræver Taskero-appen på telefonen"),
    ),
  runLocalGemmaPrompt: (prompt) =>
    run("runLocalGemmaPrompt", { prompt }, (fb) =>
      fb.runLocalGemmaPrompt(prompt),
    ),
  pickLocalGemmaModel: () =>
    noArg("pickLocalGemmaModel", (fb) => fb.pickLocalGemmaModel()),
  getGemmaModelStatus: async () => {
    const status = await noArg<GemmaModelStatus>("getGemmaModelStatus", (fb) =>
      fb.getGemmaModelStatus(),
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
    noArg("deleteLocalGemmaModel", (fb) => fb.deleteLocalGemmaModel()),
  getDeviceInfo: async () =>
    normalizeDeviceInfo(
      await noArg("getDeviceInfo", (fb) => fb.getDeviceInfo()),
      detectNativePlatform(),
    ),
  getDeviceAndLlmInfo: async () => {
    try {
      return parseDeviceLlmRuntimeInfo(
        await noArg<unknown>("getDeviceAndLlmInfo", (fb) =>
          fb.getDeviceAndLlmInfo(),
        ),
      );
    } catch {
      return null;
    }
  },
  requestCalendarPermissions: () =>
    noArg("requestCalendarPermissions", (fb) =>
      fb.requestCalendarPermissions(),
    ),
  requestNotificationPermission: () =>
    noArg("requestNotificationPermission", (fb) =>
      fb.requestNotificationPermission(),
    ),
  listWritableCalendars: () =>
    noArg("listWritableCalendars", (fb) => fb.listWritableCalendars()),
  ensureTaskeroSharedCalendar: () =>
    noArg("ensureTaskeroSharedCalendar", (fb) =>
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
    runBoolean("openBatteryOptimizationSettings", "android"),
  setSystemBarTheme: (isDark) =>
    run("setSystemBarTheme", { isDark }, (fb) => fb.setSystemBarTheme(isDark)),
  openExternalUrl: (url) =>
    run("openExternalUrl", { url }, (fb) => fb.openExternalUrl(url)),
  openAulaAttachment: (r) =>
    opt("openAulaAttachment", r, (fb) => fb.openAulaAttachment?.(r), {
      ok: false,
      error: "Kræver Taskero-appen på telefonen",
    }),
  getPendingSharePayload: () =>
    noArg("getPendingSharePayload", (fb) => fb.getPendingSharePayload()),
  consumeNativeCheckedIds: () =>
    noArg("consumeNativeCheckedIds", (fb) => fb.consumeNativeCheckedIds()),
  getTaskeroAccount: () =>
    noArg("getTaskeroAccount", (fb) => fb.getTaskeroAccount()),
  saveTaskeroAccount: (account) =>
    run("saveTaskeroAccount", account ?? { clear: true }, (fb) =>
      fb.saveTaskeroAccount(account),
    ),
  readNativeAppState: () =>
    opt("readNativeAppState", {}, (fb) => fb.readNativeAppState?.(), null),
  writeNativeAppState: (stateJson) =>
    optVoid("writeNativeAppState", { stateJson }, (fb) =>
      fb.writeNativeAppState?.(stateJson),
    ),
  readNativeSfoLog: () =>
    run("readNativeSfoLog", {}, () => Promise.resolve(null)),
  setForegroundSyncActive: (active) =>
    optVoid("setForegroundSyncActive", { active }, (fb) =>
      fb.setForegroundSyncActive?.(active),
    ),
  reportBackgroundSyncResult: (report) =>
    optVoid("reportBackgroundSyncResult", report, (fb) =>
      fb.reportBackgroundSyncResult?.(report),
    ),
  consumePendingBetaFeedbackPrompt: () =>
    runBoolean("consumePendingBetaFeedbackPrompt", "native"),
  recordBetaFeedbackSubmitted: () =>
    runBoolean("recordBetaFeedbackSubmitted", "native"),
  getAppUpdateStatus: () =>
    noArg("getAppUpdateStatus", (fb) => fb.getAppUpdateStatus()),
  checkAppUpdate: (baseUrl) =>
    run("checkAppUpdate", baseUrl ? { baseUrl } : {}, (fb) =>
      fb.checkAppUpdate(baseUrl),
    ),
  downloadAndInstallAppUpdate: () =>
    noArg("downloadAndInstallAppUpdate", (fb) =>
      fb.downloadAndInstallAppUpdate(),
    ),
  installDownloadedAppUpdate: () =>
    noArg("installDownloadedAppUpdate", (fb) =>
      fb.installDownloadedAppUpdate(),
    ),
  getOnnxGateStatus: () =>
    req("getOnnxGateStatus", {}, (fb) => fb.getOnnxGateStatus?.()),
  classifySentencesOnnx: (texts) =>
    req("classifySentencesOnnx", { texts }, (fb) =>
      fb.classifySentencesOnnx?.(texts),
    ),
  ...createNativeHoldsportBridgeMethods(run),
};

/** Records beta-feedback submission safely across Android/iOS/web to reset the 84h push cooldown. */
export async function recordBetaFeedbackSubmittedSafe(
  bridge: TaskeroBetaPromptBridge = nativeBridge,
): Promise<boolean> {
  try {
    recordBetaNudgeSubmitted();
    return (await bridge.recordBetaFeedbackSubmitted?.()) === true;
  } catch {
    return false;
  }
}
