import { useEffect, useState } from "preact/hooks";
import type { OnnxGateStatus } from "../bridge/bridge-types.ts";
import type {
  DeviceLlmRuntimeInfo,
  TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { DeviceInfo, SyncDiagnostics } from "../types.ts";
import { OnnxGateStatusBadge } from "./OnnxGateStatusBadge.tsx";

interface IosEngineStatusCardProps {
  bridge?: TaskeroBridge;
  devInfo: DeviceInfo | null;
  diagnostics: SyncDiagnostics;
}

/** Local OCR, Apple Intelligence & deterministic engine card for iOS. */
export function IosEngineStatusCard({
  bridge,
  devInfo,
  diagnostics,
}: IosEngineStatusCardProps) {
  const [llmInfo, setLlmInfo] = useState<DeviceLlmRuntimeInfo | null>(null);
  const [onnxStatus, setOnnxStatus] = useState<OnnxGateStatus | null>(null);

  useEffect(() => {
    if (!bridge) return;
    let cancelled = false;
    void bridge
      .getDeviceAndLlmInfo()
      .then((info) => {
        if (!cancelled) setLlmInfo(info);
      })
      .catch(() => null);
    void bridge
      .getOnnxGateStatus?.()
      .then((gate) => {
        if (!cancelled && gate) setOnnxStatus(gate);
      })
      .catch(() => null);
    return () => {
      cancelled = true;
    };
  }, [bridge]);

  const osLabel = devInfo
    ? `${devInfo.ramGb} GB · iOS ${devInfo.osVersion ?? (devInfo.sdkInt || "17+")}`
    : "Indlæser…";
  const aiReady = Boolean(
    devInfo?.modelPath?.startsWith("apple-intelligence://") ||
      llmInfo?.modelFormat === "foundation-models",
  );
  const defaultEngine = aiReady
    ? "Apple Intelligence + Apple Vision"
    : "Apple Vision + Dansk Hybrid";

  return (
    <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div>
        <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-pine dark:text-ok">
          Lokal OCR &amp; motor (0 bytes Aula-data i skyen ved almindelig brug)
        </p>
        <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
          On-device motor &amp; enhedsstatus
        </h2>
      </div>

      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="rounded-2xl border border-hairline bg-tinted p-3">
          <p class="tnum text-[11px] font-medium text-ink-muted">RAM / iOS</p>
          <p class="tnum mt-0.5 font-semibold text-ink">{osLabel}</p>
        </div>
        <div class="rounded-2xl border border-hairline bg-tinted p-3">
          <p class="tnum text-[11px] font-medium text-ink-muted">Aktiv motor</p>
          <p class="tnum mt-0.5 break-words font-semibold text-ink">
            {diagnostics.aiEngine || defaultEngine}
          </p>
        </div>
      </div>

      {aiReady && (
        <div class="rounded-2xl border border-pine-border bg-pine-soft px-3 py-2 text-xs leading-relaxed text-pine-soft-ink">
          <p class="font-semibold">
            Apple Intelligence aktiv · Dansk on-device (0 MB download)
          </p>
          <p class="mt-0.5">
            Forbedrer ugeplaner, Aula-beskeder og indscannede sedler direkte på
            iPhonen sammen med deterministisk{" "}
            <code class="tnum rounded bg-card px-1 py-0.5 text-[11px]">
              skole-parser
            </code>
            .
          </p>
        </div>
      )}

      {!aiReady && llmInfo?.lastError === "apple_intelligence_not_enabled" && (
        <p class="rounded-2xl border border-brand-border bg-brand-tint px-3 py-2 text-xs leading-relaxed text-brand-tint-ink">
          Din iPhone understøtter Apple Intelligence — slå den til på dansk i
          iOS Indstillinger for ekstra lokal sprogforståelse. Apple Vision +
          PDFKit + Dansk Hybrid kører allerede lokalt offline på enheden.
        </p>
      )}

      {!aiReady && llmInfo?.lastError === "model_not_ready" && (
        <p class="rounded-2xl border border-brand-border bg-brand-tint px-3 py-2 text-xs leading-relaxed text-brand-tint-ink">
          iOS klargør stadig Apple Intelligence-modellen i baggrunden. Indtil da
          bruges Dansk Hybrid-motoren automatisk.
        </p>
      )}

      {!aiReady && llmInfo?.lastError === "unsupported_locale" && (
        <p class="rounded-2xl border border-hairline bg-tinted px-3 py-2 text-xs leading-relaxed text-ink-muted">
          Dansk sprog i iOS/Siri kræves for Apple Intelligence. Dansk
          Hybrid-motoren kører allerede lokalt offline på enheden.
        </p>
      )}

      <OnnxGateStatusBadge status={onnxStatus} llmInfo={llmInfo} />

      <p class="text-xs leading-relaxed text-ink-muted">
        OCR kører offline på enheden med Apple Vision + PDFKit, og den danske
        hybrid-motor kører lokalt uden tunge model-downloads — 0 bytes Aula-data
        i skyen ved almindelig brug (kun valgfri anonymiseret fejlrapportering).
      </p>
    </section>
  );
}
