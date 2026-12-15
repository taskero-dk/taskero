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
  appleIntelligenceSyncEnabled?: boolean;
  onToggleAppleIntelligenceSync?: (enabled: boolean) => void;
}

/** Local OCR, Apple Intelligence & deterministic engine card for iOS. */
export function IosEngineStatusCard({
  bridge,
  devInfo,
  diagnostics,
  appleIntelligenceSyncEnabled = false,
  onToggleAppleIntelligenceSync,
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
      devInfo?.modelPath === "apple-foundation-models" ||
      llmInfo?.modelFormat === "foundation-models",
  );
  const aiSyncActive = aiReady && appleIntelligenceSyncEnabled;
  const defaultEngine = aiSyncActive
    ? "Apple Intelligence + lokal tekstmotor"
    : onnxStatus?.available
      ? "Dansk Hybrid + Core ML"
      : "Lokal dansk tekstmotor";

  return (
    <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div>
        <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-pine dark:text-ok">
          Lokal tekstforståelse (0 bytes Aula-data i skyen ved almindelig brug)
        </p>
        <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
          Lokal motor på din iPhone
        </h2>
      </div>

      <div class="rounded-2xl border border-hairline bg-tinted p-3 text-xs">
        <p class="tnum text-[11px] font-medium text-ink-muted">Aktiv motor</p>
        <p class="tnum mt-0.5 break-words font-semibold text-ink">
          {diagnostics.aiEngine || defaultEngine}
        </p>
      </div>

      <OnnxGateStatusBadge
        status={onnxStatus}
        llmInfo={llmInfo}
        fallbackOnly={aiSyncActive}
      />

      {aiReady && (
        <div class="space-y-2 rounded-2xl border border-pine-border bg-pine-soft px-3 py-2.5 text-xs leading-relaxed text-pine-soft-ink">
          <p class="font-semibold">
            {aiSyncActive
              ? "Apple Intelligence aktiv til Aula-synk (eksperimentel)"
              : "Apple Intelligence klar · slået fra til Aula-synk"}
          </p>
          <p>
            {aiSyncActive
              ? "Kører lokalt på nyere beskeder i forgrunden. Taskeros standardmotor (skole-parser + SkoleGateV7) bruges fortsat som sikkerhedsnet og ved baggrundssynk."
              : "Standardmotoren (skole-parser + SkoleGateV7) bruges til Aula og ugeplaner for mest ensartet kvalitet. Apple Intelligence hjælper stadig ved forslag på kamera-scannede papirsedler."}
          </p>
          {onToggleAppleIntelligenceSync && (
            <label class="flex min-h-[44px] cursor-pointer items-center justify-between gap-2 rounded-xl border border-hairline bg-card/80 px-2.5 py-2 text-[11px] font-semibold text-ink">
              <span>Brug Apple Intelligence til Aula-synk (eksperimentel)</span>
              <input
                type="checkbox"
                checked={appleIntelligenceSyncEnabled}
                onChange={(e) =>
                  onToggleAppleIntelligenceSync(
                    (e.currentTarget as HTMLInputElement).checked,
                  )
                }
                class="h-4 w-4 accent-pine"
              />
            </label>
          )}
        </div>
      )}

      {!aiReady && llmInfo?.lastError === "apple_intelligence_not_enabled" && (
        <p class="rounded-2xl border border-brand-border bg-brand-tint px-3 py-2 text-xs leading-relaxed text-brand-tint-ink">
          Din iPhone understøtter Apple Intelligence - du kan evt. slå den til
          på dansk i iOS Indstillinger til eksperimentel brug. Billedlæsning og
          Taskeros lokale standardmotor kører allerede offline på din iPhone.
        </p>
      )}

      {!aiReady && llmInfo?.lastError === "model_not_ready" && (
        <p class="rounded-2xl border border-brand-border bg-brand-tint px-3 py-2 text-xs leading-relaxed text-brand-tint-ink">
          iOS klargør stadig Apple Intelligence i baggrunden. Indtil da bruges
          Taskeros hurtige standardmotor automatisk.
        </p>
      )}

      {!aiReady && llmInfo?.lastError === "unsupported_locale" && (
        <p class="rounded-2xl border border-hairline bg-tinted px-3 py-2 text-xs leading-relaxed text-ink-muted">
          Dansk sprog i iOS/Siri kræves for Apple Intelligence. Taskeros
          standardmotor kører allerede lokalt offline på din iPhone.
        </p>
      )}

      <p class="text-xs leading-relaxed text-ink-muted">
        Billedlæsning og tekstforståelse kører direkte på din iPhone uden tunge
        downloads - 0 bytes Aula-data i skyen ved almindelig brug (kun valgfri
        anonymiseret fejlrapportering).
      </p>

      <details class="rounded-2xl border border-hairline bg-tinted p-3 text-xs text-ink-muted">
        <summary class="cursor-pointer font-semibold text-ink">
          Teknisk status
        </summary>
        <div class="tnum mt-2 space-y-1 text-[11px]">
          <p>Hukommelse / iOS: {osLabel}</p>
          <p>OCR &amp; PDF: Apple Vision + PDFKit (lokalt)</p>
          <p>Regelmotor: Dansk Hybrid-motor (skole-parser)</p>
        </div>
      </details>
    </section>
  );
}
