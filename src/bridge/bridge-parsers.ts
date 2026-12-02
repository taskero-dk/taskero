import type { DeviceLlmRuntimeInfo } from "./bridge-types.ts";

export function parseDeviceLlmRuntimeInfo(
  raw: unknown,
): DeviceLlmRuntimeInfo | null {
  if (raw === null || raw === undefined || raw === "") return null;
  let obj: unknown = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const v = obj as Record<string, unknown>;
  if (typeof v.manufacturer !== "string" || typeof v.sdkInt !== "number") {
    return null;
  }
  const numOrNull = (x: unknown): number | null =>
    typeof x === "number" && Number.isFinite(x) ? x : null;
  const format =
    v.modelFormat === "litertlm" ||
    v.modelFormat === "gguf" ||
    v.modelFormat === "foundation-models" ||
    v.modelFormat === "onnx-gate"
      ? v.modelFormat
      : "none";
  const backend =
    v.backend === "GPU" ||
    v.backend === "CPU" ||
    v.backend === "ANE" ||
    v.backend === "CoreML"
      ? v.backend
      : "none";
  return {
    manufacturer: v.manufacturer,
    model: typeof v.model === "string" ? v.model : "",
    sdkInt: Number.isFinite(v.sdkInt) ? v.sdkInt : 0,
    totalMemMb: numOrNull(v.totalMemMb),
    availMemMb: numOrNull(v.availMemMb),
    lowMemory: typeof v.lowMemory === "boolean" ? v.lowMemory : null,
    activeModelKey:
      typeof v.activeModelKey === "string" ? v.activeModelKey : null,
    modelFormat: format,
    backend,
    gpuInitFailed: Boolean(v.gpuInitFailed),
    gpuInitError: typeof v.gpuInitError === "string" ? v.gpuInitError : null,
    lastInitMs: numOrNull(v.lastInitMs),
    lastError: typeof v.lastError === "string" ? v.lastError : null,
  };
}

export function normalizeInstalledFiles(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === "string");
}

export function parseLlmRuntimeStatusEvent(
  detail: Record<string, unknown>,
): { phase: string; message: string | null } | null {
  if (
    detail.type !== "llm_runtime_status" ||
    typeof detail.phase !== "string"
  ) {
    return null;
  }
  return {
    phase: detail.phase,
    message: typeof detail.message === "string" ? detail.message : null,
  };
}
