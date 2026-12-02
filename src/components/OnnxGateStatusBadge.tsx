import type {
  DeviceLlmRuntimeInfo,
  OnnxGateStatus,
} from "../bridge/native-bridge.ts";

interface OnnxGateStatusBadgeProps {
  status: OnnxGateStatus | null;
  llmInfo: DeviceLlmRuntimeInfo | null;
}

/** Compact Android card showing the bundled CPU ONNX Danish prose filter state. */
export function OnnxGateStatusBadge({
  status,
  llmInfo,
}: OnnxGateStatusBadgeProps) {
  const isAvailable =
    status?.available === true || llmInfo?.modelFormat === "onnx-gate";
  if (!isAvailable) return null;

  const isCoreMl =
    status?.backend === "CoreML" || llmInfo?.backend === "CoreML";
  const engineTitle = isCoreMl
    ? "Lokal dansk Core ML-filter aktiv"
    : "Lokal dansk ONNX-filter aktiv";
  const backendTag = isCoreMl ? "Core ML (ANE/CPU)" : "CPU";
  const sizeMb =
    status?.sizeBytes && status.sizeBytes > 0
      ? `~${Math.round(status.sizeBytes / (1024 * 1024))} MB`
      : "~26 MB";
  const latNote =
    typeof status?.lastLatencyMs === "number"
      ? ` · sidst ${status.lastLatencyMs} ms`
      : " (< 30 ms)";

  return (
    <div class="rounded-2xl border border-pine-border bg-ok-tint px-3.5 py-2.5 text-xs">
      <p class="font-semibold text-ok-ink">
        {engineTitle} · {sizeMb} {backendTag}
        {latNote}
      </p>
      <p class="mt-0.5 text-[11px] text-ink-muted">
        Kører indbygget i baggrundssynk og overblik uden ekstra model-download.
      </p>
    </div>
  );
}
