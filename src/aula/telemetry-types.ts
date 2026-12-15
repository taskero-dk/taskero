import type { ExtractedAction } from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  SyncDiagnostics,
  TaskeroAppState,
  TaskeroPlatform,
} from "../types.ts";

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
  gpuInitError?: string | null;
  lastInitMs: number | null;
  lastError: string | null;
}

export type BetaReportReasonCode =
  | "wrong_child"
  | "missing_action"
  | "wrong_date"
  | "noise"
  | "other";

export type AiEngineKind =
  | "apple_intelligence"
  | "gemma_litert"
  | "gguf"
  | "onnx_gate"
  | "hybrid"
  | "unknown";

export interface AnonymizedNoiseRuleSummary {
  id: string;
  stems: string[];
  source: ExtractedAction["source"] | "any";
  matchCount: number;
}

export interface AnonymizedNoiseSummary {
  dismissedCount: number;
  flagEventsCount: number;
  learnedRules: AnonymizedNoiseRuleSummary[];
}

export interface ActionTelemetryMeta {
  source: ExtractedAction["source"];
  type: ExtractedAction["type"];
  producedBy: ActionProvenance;
  sourceChannel: string;
}

export interface LearningTelemetryContext {
  schemaVersion: 1;
  platform: TaskeroPlatform;
  aiEngine: string;
  aiEngineKind: AiEngineKind;
  providers: string[];
  modelFormat: DeviceLlmRuntimeInfo["modelFormat"] | null;
  backend: DeviceLlmRuntimeInfo["backend"] | null;
  actionMeta?: ActionTelemetryMeta;
  missedChannel?: string;
  sourceProvider?: string;
  noiseProfile: AnonymizedNoiseSummary;
}

export type LlmChunkOutcome =
  | "used"
  | "salvaged_parse_error"
  | "parse_error"
  | "empty"
  | "native_error"
  | "aborted";

export type LlmAbortReason =
  | "slow_timeout"
  | "native_error"
  | "busy"
  | "max_calls";

export type LlmChunkTraceOutcome =
  | LlmChunkOutcome
  | "onnx_gate"
  | "cache_hit"
  | "heuristic"
  | "calendar"
  | "ocr";

export interface LlmRunStats {
  used: number;
  salvagedParseErr: number;
  empty: number;
  parseErr: number;
  nativeErr: number;
  aborted: number;
  abortReason: LlmAbortReason | null;
  totalMs: number;
}

export interface LlmChunkTrace {
  sourceId: string;
  source: "prose" | "post" | "photo";
  charsIn: number;
  truncated: boolean;
  cacheHit: boolean;
  ms: number;
  outcome: LlmChunkTraceOutcome;
  actionCount: number;
}

export type ActionProvenance =
  | "llm"
  | "llm+hybrid"
  | "onnx+hybrid"
  | "heuristic"
  | "calendar"
  | "timetable"
  | "ocr";

export type ProviderName =
  | "EasyIQ"
  | "MinUddannelse"
  | "Meebook"
  | "Docendo"
  | "Momo";

export interface ProviderRouteAttempt {
  route: string;
  method: "GET" | "POST" | "DELETE";
  status: number;
  ok: boolean;
}

export interface ProviderDiagnosticsEntry {
  configured: boolean;
  widgetIds: string[];
  docCount: number;
  succeeded: boolean;
  attempts: ProviderRouteAttempt[];
  warnings: string[];
}

export interface ProviderDiagnostics {
  discoveredWidgets: Array<{ id: string; name: string }>;
  providers: Record<ProviderName, ProviderDiagnosticsEntry>;
}

export interface ExtendedSyncDiagnostics extends SyncDiagnostics {
  llmRunStats?: LlmRunStats;
  chunks?: LlmChunkTrace[];
  providerDiagnostics?: ProviderDiagnostics;
  deviceInfo?: DeviceLlmRuntimeInfo | null;
  actionProducedBy?: Record<string, ActionProvenance>;
}

export type SyncedTaskeroAppState = TaskeroAppState & {
  diagnostics: ExtendedSyncDiagnostics;
};

/** Reads native device + LLM runtime telemetry safely without modifying bridge types. */
export async function getDeviceAndLlmInfoSafe(
  bridge: TaskeroBridge,
): Promise<DeviceLlmRuntimeInfo | null> {
  try {
    const fn = (
      bridge as {
        getDeviceAndLlmInfo?: () => Promise<DeviceLlmRuntimeInfo | null>;
      }
    ).getDeviceAndLlmInfo;
    if (typeof fn !== "function") return null;
    return (await fn.call(bridge)) ?? null;
  } catch {
    return null;
  }
}

/** Infers deterministic fallback provenance when actionProducedBy lacks an entry. */
export function inferActionProvenance(
  action: Pick<ExtractedAction, "id" | "source">,
  actionProducedBy?: Record<string, ActionProvenance>,
): ActionProvenance {
  const mapped = actionProducedBy?.[action.id];
  if (mapped) return mapped;
  if (action.source === "calendar") return "calendar";
  if (action.source === "timetable") return "timetable";
  if (action.source === "photo") return "ocr";
  return "heuristic";
}

/** Reads extended sync diagnostics safely from any TaskeroAppState snapshot. */
export function readExtendedDiagnostics(
  state: TaskeroAppState,
): ExtendedSyncDiagnostics {
  return state.diagnostics as ExtendedSyncDiagnostics;
}

/** Classifies a runtime aiEngine label and modelFormat into a stable engine bucket. */
export function classifyAiEngineKind(
  aiEngine: string | null | undefined,
  modelFormat?: DeviceLlmRuntimeInfo["modelFormat"] | null,
): AiEngineKind {
  const low = (aiEngine ?? "").toLowerCase();
  if (
    low.includes("apple intelligence") ||
    low.includes("foundationmodels") ||
    low.includes("apple-foundation-models")
  ) {
    return "apple_intelligence";
  }
  if (low.includes("litert") || low.includes("gemma")) {
    return "gemma_litert";
  }
  if (low.includes(".gguf") || low.includes("mimir")) {
    return "gguf";
  }
  if (
    low.includes("onnx") ||
    low.includes("core ml") ||
    low.includes("coreml")
  ) {
    return "onnx_gate";
  }
  if (modelFormat === "foundation-models") return "apple_intelligence";
  if (modelFormat === "litertlm") return "gemma_litert";
  if (modelFormat === "gguf") return "gguf";
  if (modelFormat === "onnx-gate") return "onnx_gate";
  if (low.includes("hybrid")) return "hybrid";
  return "unknown";
}

/** Maps an actionSourceMap key to a coarse non-PII channel name. */
export function inferActionSourceChannel(
  sourceKey: string | undefined,
  fallbackSource: ExtractedAction["source"],
): string {
  if (sourceKey?.startsWith("uge:")) return "ugeplan";
  if (sourceKey?.startsWith("th:")) return "thread";
  if (sourceKey?.startsWith("post:")) return "post";
  if (sourceKey === "calendar") return "calendar";
  if (sourceKey === "manual") return "manual";
  if (sourceKey === "timetable") return "timetable";
  return fallbackSource;
}

/** Collects deduplicated active ugeplan provider names without leaking child/school PII. */
export function collectActiveProviders(state: TaskeroAppState): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (raw: string | undefined) => {
    const clean = raw?.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    out.push(clean);
  };
  for (const p of state.diagnostics.providers ?? []) add(p);
  for (const u of state.ugeplaner ?? []) add(u.provider);
  return out;
}
