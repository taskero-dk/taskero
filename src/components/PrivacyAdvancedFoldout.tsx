import { useState } from "preact/hooks";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { DeviceInfo, SyncDiagnostics } from "../types.ts";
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
  onOpenSyncReport,
  onSendBenchmarkBundle,
}: PrivacyAdvancedFoldoutProps) {
  const [showLogs, setShowLogs] = useState(false);
  const anonymizeBench = true;
  const excludePrivateBench = true;
  const [benchBusy, setBenchBusy] = useState(false);
  const [benchMsg, setBenchMsg] = useState<string | null>(null);
  const benchToggles: Array<[boolean, string]> = [
    [anonymizeBench, "Anonymisér børne-/forældrenavne & telefonnumre"],
    [excludePrivateBench, "Udelad private 1:1-beskeder / kontaktbøger"],
  ];

  return (
    <details class="group rounded-2xl border border-hairline bg-tinted p-3 text-ink">
      <summary class="flex cursor-pointer list-none items-center justify-between gap-2 text-xs font-semibold text-ink">
        <span class="font-display tracking-[-0.012em]">
          Avanceret &amp; Beta-værktøjer
        </span>
        <span class="tnum text-[11px] font-medium text-ink-subtle">
          Lokal AI · Log · Benchmark
        </span>
      </summary>

      <div class="mt-3 space-y-3">
        <LocalGemmaCard
          bridge={bridge}
          devInfo={devInfo}
          diagnostics={diagnostics}
          onDeviceInfoChange={onDeviceInfoChange}
        />

        <LocalAiCompareCard bridge={bridge} />

        {(onSendBenchmarkBundle || onOpenSyncReport) && (
          <div class="space-y-2 rounded-2xl border border-ochre-border bg-ochre-tint p-3">
            {onSendBenchmarkBundle && (
              <>
                <button
                  type="button"
                  disabled={benchBusy}
                  onClick={async () => {
                    setBenchBusy(true);
                    setBenchMsg(null);
                    try {
                      const res = await onSendBenchmarkBundle(
                        anonymizeBench,
                        excludePrivateBench,
                      );
                      setBenchMsg(
                        res.ok
                          ? `✓ Benchmark-pakke sendt (#${(res.reportId ?? "").slice(0, 8)})`
                          : (res.error ?? "Kunne ikke sende benchmark-pakke."),
                      );
                    } finally {
                      setBenchBusy(false);
                    }
                  }}
                  class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-2 text-xs font-semibold text-pine-ink disabled:opacity-50"
                >
                  <FlaskIcon class="h-4 w-4 shrink-0" />
                  <span>
                    {benchBusy
                      ? "Sender benchmark-pakke…"
                      : "Send fuld benchmark-pakke (1 klik)"}
                  </span>
                </button>
                {benchToggles.map(([checked, label]) => (
                  <label
                    key={label}
                    class="flex items-center gap-2 text-[11px] font-medium text-ink"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled
                      class="h-4 w-4 rounded accent-pine opacity-75 dark:accent-ok"
                    />
                    <span>{label}</span>
                  </label>
                ))}
                {benchMsg && (
                  <p class="tnum text-[11px] font-semibold text-ok-ink">
                    {benchMsg}
                  </p>
                )}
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
