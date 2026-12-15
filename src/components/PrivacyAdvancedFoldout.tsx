import { useState } from "preact/hooks";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { DeviceInfo, SyncDiagnostics } from "../types.ts";
import { BetaSnapshotPromptModal } from "./BetaSnapshotPromptModal.tsx";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  FlagIcon,
  FlaskIcon,
} from "./Icons.tsx";
import { LocalAiCompareCard } from "./LocalAiCompareCard.tsx";
import { LocalGemmaCard } from "./LocalGemmaCard.tsx";

interface PrivacyAdvancedFoldoutProps {
  bridge: TaskeroBridge;
  devInfo: DeviceInfo | null;
  diagnostics: SyncDiagnostics;
  onDeviceInfoChange: (info: DeviceInfo) => void;
  appleIntelligenceSyncEnabled?: boolean;
  onToggleAppleIntelligenceSync?: (enabled: boolean) => void;
  onOpenSyncReport?: () => void;
  onSendBenchmarkBundle?: (
    anonymize: boolean,
    excludePrivate?: boolean,
    note?: string,
  ) => Promise<{ ok: boolean; reportId?: string; error?: string }>;
}

export function PrivacyAdvancedFoldout({
  bridge,
  devInfo,
  diagnostics,
  onDeviceInfoChange,
  appleIntelligenceSyncEnabled,
  onToggleAppleIntelligenceSync,
  onOpenSyncReport,
  onSendBenchmarkBundle,
}: PrivacyAdvancedFoldoutProps) {
  const [showLogs, setShowLogs] = useState(false);
  const [benchModalOpen, setBenchModalOpen] = useState(false);
  const [benchMsg, setBenchMsg] = useState<string | null>(null);

  return (
    <details class="group rounded-2xl border border-hairline bg-tinted px-3 py-1.5 text-ink">
      <summary class="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-ink">
        <span class="font-display tracking-[-0.012em]">
          Avanceret &amp; Beta-værktøjer
        </span>
        <span class="flex shrink-0 items-center gap-1.5">
          <span class="tnum text-[11px] font-medium text-ink-subtle">
            Ekstra motorer · Log · Test
          </span>
          <ChevronDownIcon class="h-4 w-4 shrink-0 text-ink-subtle transition group-open:rotate-180" />
        </span>
      </summary>

      <div class="mt-2 space-y-3 pb-1.5">
        <LocalGemmaCard
          bridge={bridge}
          devInfo={devInfo}
          diagnostics={diagnostics}
          onDeviceInfoChange={onDeviceInfoChange}
          appleIntelligenceSyncEnabled={appleIntelligenceSyncEnabled}
          onToggleAppleIntelligenceSync={onToggleAppleIntelligenceSync}
        />

        <LocalAiCompareCard bridge={bridge} />

        {(onSendBenchmarkBundle || onOpenSyncReport) && (
          <div class="space-y-2 rounded-2xl border border-ochre-border bg-ochre-tint p-3">
            {onSendBenchmarkBundle && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setBenchMsg(null);
                    setBenchModalOpen(true);
                  }}
                  class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-2 text-xs font-semibold text-pine-ink disabled:opacity-50"
                >
                  <FlaskIcon class="h-4 w-4 shrink-0" />
                  <span>Gennemse &amp; send benchmark-pakke</span>
                </button>
                <p class="rounded-xl border border-hairline bg-card/70 px-2.5 py-2 text-[11px] leading-relaxed text-ink-muted">
                  <strong>Anonymisering er altid slået til:</strong>{" "}
                  Børne-/forældrenavne og telefonnumre fjernes automatisk på
                  telefonen før afsendelse, og private 1:1-beskeder /
                  kontaktbøger udelades altid. Du kan se hele JSON-pakken før
                  afsendelse.
                </p>
                {benchMsg && (
                  <p class="tnum text-[11px] font-semibold text-ok-ink">
                    {benchMsg}
                  </p>
                )}
                <BetaSnapshotPromptModal
                  open={benchModalOpen}
                  reasonCode="benchmark_capture"
                  badgeLabel="Benchmark-pakke · Forhåndsvisning"
                  heading="Gennemse & send benchmark-pakke"
                  confirmLabel="Send benchmark-pakke nu"
                  onClose={() => setBenchModalOpen(false)}
                  onSendSnapshot={async (anonymize, excludePrivate, note) => {
                    const res = await onSendBenchmarkBundle(
                      anonymize,
                      excludePrivate,
                      note,
                    );
                    if (res.ok) {
                      setBenchMsg(
                        `✓ Benchmark-pakke sendt (#${(res.reportId ?? "").slice(0, 8)})`,
                      );
                    }
                    return res;
                  }}
                />
              </>
            )}
            {onOpenSyncReport && (
              <button
                type="button"
                onClick={onOpenSyncReport}
                class="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink"
              >
                <FlagIcon class="h-4 w-4 shrink-0 text-clay" />
                <span>Send let Aula-struktur rapport (Beta)</span>
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => setShowLogs((v) => !v)}
          class="inline-flex min-h-[38px] items-center gap-1 text-xs font-semibold text-ink-muted underline-offset-2 hover:underline"
        >
          <span>
            {showLogs
              ? "Skjul lokal synk-log"
              : "Vis lokal synk-log & diagnose"}
          </span>
          {showLogs ? (
            <ChevronUpIcon class="h-4 w-4 shrink-0" />
          ) : (
            <ChevronDownIcon class="h-4 w-4 shrink-0" />
          )}
        </button>

        {showLogs && (
          <div class="tnum rounded-2xl border border-hairline bg-card p-3 text-[11px] text-ink-muted">
            <p class="font-semibold text-ink">
              Kanaler: {diagnostics.channels.join(" · ")}
            </p>
            <p class="mt-1 text-ok-ink">
              Cache hits: {diagnostics.cacheHits} · Misses:{" "}
              {diagnostics.cacheMisses}
            </p>
            {diagnostics.lastError && (
              <p class="mt-1 text-clay-ink">Fejl: {diagnostics.lastError}</p>
            )}
            <ul class="mt-2 space-y-1 text-ink-muted">
              {diagnostics.logLines.map((line, i) => (
                <li key={`${i}-${line}`}>{line}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
