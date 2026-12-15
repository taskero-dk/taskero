import type {
  DeviceLlmRuntimeInfo,
  OnnxGateStatus,
} from "../bridge/native-bridge.ts";

interface OnnxGateStatusBadgeProps {
  status: OnnxGateStatus | null;
  llmInfo: DeviceLlmRuntimeInfo | null;
  fallbackOnly?: boolean;
}

/** Compact card showing the bundled Danish local prose filter state. */
export function OnnxGateStatusBadge({
  status,
  llmInfo,
  fallbackOnly = false,
}: OnnxGateStatusBadgeProps) {
  const isAvailable =
    status?.available === true || llmInfo?.modelFormat === "onnx-gate";
  if (!isAvailable) return null;

  const isCoreMl =
    status?.backend === "CoreML" || llmInfo?.backend === "CoreML";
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
        {fallbackOnly
          ? "Lokalt dansk tekstfilter (sikkerhedsnet)"
          : "Lokalt dansk tekstfilter aktivt"}
      </p>
      <p class="mt-0.5 text-[11px] text-ink-muted">
        {fallbackOnly
          ? "Bruges automatisk ved lange beskeder, baggrundssynk og når eksperimentel lokal AI springer over."
          : "Filtrerer Aula-beskeder og opslag direkte på telefonen uden ekstra download."}
      </p>
      <details class="mt-1.5 text-[11px] text-ink-muted">
        <summary class="cursor-pointer font-semibold text-ok-ink">
          Tekniske tal
        </summary>
        <p class="tnum mt-0.5">
          {sizeMb} {backendTag}
          {latNote}
        </p>
      </details>
    </div>
  );
}
