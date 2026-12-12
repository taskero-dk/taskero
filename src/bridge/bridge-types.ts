import type { OnnxGateScore } from "skole-parser";
import type {
  AppUpdateStatus,
  AulaSessionStatus,
  BackgroundSyncReport,
  CalendarInfo,
  CalendarUpsertItem,
  DeviceInfo,
  GemmaModelStatus,
  LocalModelSpec,
  TaskeroAccountState,
  TaskeroPlatform,
} from "../types.ts";

export interface OnnxGateStatus {
  available: boolean;
  ready: boolean;
  modelId: string | null;
  version?: number;
  sizeBytes?: number;
  backend: "CPU" | "CoreML";
  noiseThreshold?: number;
  rescueThreshold?: number;
  lastLatencyMs?: number | null;
  error?: string | null;
}

export interface OnnxBatchClassifyResult {
  available: boolean;
  backend?: "CPU" | "CoreML";
  modelId?: string;
  latencyMs?: number;
  noiseThreshold?: number;
  rescueThreshold?: number;
  results: OnnxGateScore[];
  error?: string;
}

export interface HttpBridgeRequest {
  url: string;
  method?: "GET" | "POST" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  attachAulaToken?: boolean;
  forceRefreshAulaToken?: boolean;
  sessionKey?: string;
  followRedirects?: boolean;
}

export interface HttpBridgeResponse {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

export interface ExtractTextRequest {
  sourceUri?: string;
  base64Data?: string;
  mimeType: string;
  fileName?: string;
  remoteUrl?: string;
}

export interface ExtractTextResult {
  ok: boolean;
  text: string;
  pages: number;
  engine: string;
  error?: string;
}

export interface NativeWidgetPayload {
  headline: string;
  subline: string;
  presenceLine: string;
  pendingCount: number;
  items: Array<{ id: string; label: string; done: boolean }>;
}

export interface DeviceLlmRuntimeInfo {
  manufacturer: string;
  model: string;
  sdkInt: number;
  totalMemMb: number | null;
  availMemMb: number | null;
  lowMemory: boolean | null;
  activeModelKey: string | null;
  modelFormat: "litertlm" | "gguf" | "foundation-models" | "onnx-gate" | "none";
  backend: "GPU" | "CPU" | "ANE" | "CoreML" | "none";
  gpuInitFailed: boolean;
  gpuInitError: string | null;
  lastInitMs: number | null;
  lastError: string | null;
}

export interface OpenAulaAttachmentRequest {
  url: string;
  fileName?: string;
  mimeType?: string;
}

export interface OpenAulaAttachmentResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export type WebBundleUpdateState =
  | "idle"
  | "checking"
  | "downloading"
  | "ready_to_reload"
  | "up_to_date"
  | "error";

export interface WebBundleUpdateStatus {
  otaEnabled: boolean;
  state: WebBundleUpdateState;
  nativeVersionCode: number;
  nativeVersionName: string;
  activeBundleVersion: number;
  activeBundleLabel: string | null;
  pendingBundleVersion: number;
  pendingBundleLabel: string | null;
  sizeBytes: number;
  notes: string | null;
  error: string | null;
}

export interface HoldsportSaveCredentialsResult {
  ok: boolean;
  status: number;
  error: string | null;
}

export interface HoldsportHasCredentialsResult {
  hasCredentials: boolean;
}

export interface HoldsportClearCredentialsResult {
  ok: boolean;
}

export interface HoldsportRequestParams {
  method: "GET" | "POST" | "PUT" | "DELETE";
  path: string;
  profileId?: string | null;
  body?: string | null;
  ifNoneMatch?: string | null;
}

export interface HoldsportRequestResult {
  status: number;
  body: string;
  etag: string | null;
  retryAfter: string | null;
  wwwAuthenticate: string | null;
  error: string | null;
}

export interface HoldsportOpenPaymentUrlParams {
  activityId: number;
  profileId?: string | null;
}

export interface HoldsportOpenPaymentUrlResult {
  ok: boolean;
  error: string | null;
}

export interface HoldsportBridgeMethods {
  holdsportSaveCredentials?(
    username: string,
    password: string,
  ): Promise<HoldsportSaveCredentialsResult>;
  holdsportHasCredentials?(): Promise<HoldsportHasCredentialsResult>;
  holdsportClearCredentials?(): Promise<HoldsportClearCredentialsResult>;
  holdsportRequest?(
    req: HoldsportRequestParams,
  ): Promise<HoldsportRequestResult>;
  holdsportOpenPaymentUrl?(
    req: HoldsportOpenPaymentUrlParams,
  ): Promise<HoldsportOpenPaymentUrlResult>;
}

export interface TaskeroBridge extends HoldsportBridgeMethods {
  isAndroid(): boolean;
  isIos?(): boolean;
  isNative?(): boolean;
  getPlatform?(): TaskeroPlatform;
  getAulaSessionStatus(): Promise<AulaSessionStatus>;
  startAulaMitIdLogin(
    mode?: "oauth" | "cookie",
  ): Promise<{ ok: boolean; authMode?: string; error?: string }>;
  logoutAulaAndWipeSession(): Promise<void>;
  clearAttachmentCache?(): Promise<void>;
  aulaHttpRequest(req: HttpBridgeRequest): Promise<HttpBridgeResponse>;
  extractImageOrPdfText(req: ExtractTextRequest): Promise<ExtractTextResult>;
  capturePhotoFromCamera?: () => Promise<{
    ok: boolean;
    cancelled?: boolean;
    uri?: string;
    mimeType?: string;
    fileName?: string;
    error?: string;
  }>;
  runLocalGemmaPrompt(prompt: string): Promise<{
    available: boolean;
    output?: string;
    modelName?: string;
    error?: string;
  }>;
  pickLocalGemmaModel(): Promise<{
    ok: boolean;
    copying?: boolean;
    fileName?: string;
    modelPath?: string;
    ramGb?: number;
    error?: string;
  }>;
  getGemmaModelStatus(): Promise<GemmaModelStatus>;
  startGemmaModelDownload(
    allowCellular?: boolean,
    model?: LocalModelSpec,
  ): Promise<{
    ok: boolean;
    started?: boolean;
    needsWifiConfirm?: boolean;
    error?: string;
  }>;
  cancelGemmaModelDownload(deletePartial?: boolean): Promise<{ ok: boolean }>;
  deleteLocalGemmaModel(): Promise<{ ok: boolean }>;
  getDeviceInfo(): Promise<DeviceInfo>;
  getDeviceAndLlmInfo(): Promise<DeviceLlmRuntimeInfo | null>;
  requestCalendarPermissions(): Promise<boolean>;
  requestNotificationPermission(): Promise<boolean>;
  listWritableCalendars(): Promise<CalendarInfo[]>;
  ensureTaskeroSharedCalendar(): Promise<{
    ok: boolean;
    calendarId?: string;
    error?: string;
  }>;
  syncActionsToCalendar(req: {
    calendarId: string;
    events: CalendarUpsertItem[];
  }): Promise<{
    ok: boolean;
    upserted: number;
    updated: number;
    error?: string;
  }>;
  postPackNotification(req: {
    id: string;
    title: string;
    body: string;
    actionId?: string;
  }): Promise<{ ok: boolean }>;
  updateHomeWidget(payload: NativeWidgetPayload): Promise<void>;
  configureBackgroundSync(enabled: boolean): Promise<void>;
  pollSfoPresenceNow?(): Promise<boolean>;
  openBatteryOptimizationSettings?(): Promise<boolean>;
  setSystemBarTheme(isDark: boolean): Promise<void>;
  openExternalUrl(url: string): Promise<void>;
  openAulaAttachment?(
    req: OpenAulaAttachmentRequest,
  ): Promise<OpenAulaAttachmentResult>;
  getPendingSharePayload(): Promise<{
    uri?: string;
    mimeType?: string;
    fileName?: string;
    text?: string;
  } | null>;
  consumeNativeCheckedIds(): Promise<string[]>;
  getTaskeroAccount(): Promise<TaskeroAccountState | null>;
  saveTaskeroAccount(account: TaskeroAccountState | null): Promise<void>;
  readNativeAppState?(): Promise<string | null>;
  writeNativeAppState?(stateJson: string): Promise<void>;
  readNativeSfoLog?(): Promise<string | null>;
  setForegroundSyncActive?(active: boolean): Promise<void>;
  reportBackgroundSyncResult?(report: BackgroundSyncReport): Promise<void>;
  getAppUpdateStatus(): Promise<AppUpdateStatus>;
  checkAppUpdate(baseUrl?: string): Promise<AppUpdateStatus>;
  downloadAndInstallAppUpdate(): Promise<AppUpdateStatus>;
  installDownloadedAppUpdate(): Promise<AppUpdateStatus>;
  getOnnxGateStatus?(): Promise<OnnxGateStatus>;
  classifySentencesOnnx?(texts: string[]): Promise<OnnxBatchClassifyResult>;
}
