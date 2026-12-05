import { useState } from "preact/hooks";
import type { LocalModelSpec } from "../types.ts";
import { CpuIcon, DownloadIcon, FlaskIcon, TrashIcon } from "./Icons.tsx";

interface ReadyModelActionsProps {
  installedLabel: string;
  selectedModel: LocalModelSpec;
  isSelectedInstalled: boolean;
  isSelectedDownloaded?: boolean;
  busy: boolean;
  testing: boolean;
  testResult: { ok: boolean; summary: string } | null;
  onStartDownload: (allowCellular: boolean) => void;
  onActivateExisting?: () => void;
  onPickModel: () => void;
  onDeleteModel: () => void;
  onTestModel: () => void;
}

export function ReadyModelActions({
  installedLabel,
  selectedModel,
  isSelectedInstalled,
  isSelectedDownloaded = false,
  busy,
  testing,
  testResult,
  onStartDownload,
  onActivateExisting,
  onPickModel,
  onDeleteModel,
  onTestModel,
}: ReadyModelActionsProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);

  return (
    <div class="space-y-2">
      <div class="flex items-center justify-between gap-2 rounded-2xl border border-pine-border bg-ok-tint px-3.5 py-2.5 text-xs">
        <span class="shrink-0 font-semibold text-ok-ink">Aktiv model</span>
        <span class="tnum truncate text-[11px] font-semibold text-ok-ink">
          {installedLabel}
        </span>
      </div>
      {!isSelectedInstalled && (
        <div class="space-y-2 rounded-2xl border border-brand-border bg-brand-tint p-3 text-xs">
          <p class="font-semibold text-brand-tint-ink">
            Valgt model: {selectedModel.name} ({selectedModel.sizeLabel})
          </p>
          {isSelectedDownloaded ? (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onActivateExisting
                  ? onActivateExisting()
                  : onStartDownload(true)
              }
              class="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-1.5 text-xs font-semibold text-pine-ink"
            >
              <CpuIcon class="h-4 w-4 shrink-0" />
              <span class="truncate">
                Aktivér {selectedModel.name} (allerede hentet)
              </span>
            </button>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => onStartDownload(false)}
              class="flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-1.5 text-xs font-semibold text-pine-ink"
            >
              <DownloadIcon class="h-4 w-4 shrink-0" />
              <span class="truncate">
                Hent og skift til {selectedModel.name}
              </span>
            </button>
          )}
        </div>
      )}
      <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
        <button
          type="button"
          disabled={busy || testing}
          onClick={onPickModel}
          class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
        >
          <CpuIcon class="h-4 w-4 shrink-0" />
          <span>Skift fil</span>
        </button>
        <button
          type="button"
          disabled={busy || testing}
          onClick={() => setConfirmDelete(true)}
          class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] border border-clay-border bg-clay-tint px-3 py-2 text-xs font-semibold text-clay-ink"
        >
          <TrashIcon class="h-4 w-4 shrink-0" />
          <span>Fjern model</span>
        </button>
      </div>
      {confirmDelete && (
        <div class="space-y-2 rounded-2xl border border-clay-border bg-clay-tint p-3 text-xs text-ink">
          <p class="font-semibold text-clay-ink">
            Fjern {installedLabel}? Modellen fylder {selectedModel.sizeLabel} og
            skal hentes igen, hvis du vil bruge den senere.
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmDelete(false);
                onDeleteModel();
              }}
              class="min-h-[38px] rounded-[13px] bg-clay px-3 py-1.5 font-semibold text-pine-ink disabled:opacity-50"
            >
              Ja, fjern model
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmDelete(false)}
              class="min-h-[38px] rounded-[13px] border border-hairline bg-card px-3 py-1.5 font-semibold text-ink disabled:opacity-50"
            >
              Annuller
            </button>
          </div>
        </div>
      )}
      <button
        type="button"
        disabled={busy || testing}
        onClick={onTestModel}
        class="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-pine-border bg-pine-soft px-3 py-2 text-xs font-semibold text-pine-soft-ink transition disabled:opacity-50"
      >
        <FlaskIcon class="h-4 w-4 shrink-0" />
        <span>
          {testing ? "Tester lokal AI-model…" : "Test aktiv AI-model"}
        </span>
      </button>
      {testResult && (
        <p
          class={`rounded-xl px-3 py-2 text-xs font-semibold ${
            testResult.ok
              ? "border border-pine-border bg-ok-tint text-ok-ink"
              : "border border-ochre-border bg-ochre-tint text-ochre-ink"
          }`}
        >
          {testResult.summary}
        </p>
      )}
    </div>
  );
}

interface DownloadModelActionsProps {
  selectedModel: LocalModelSpec;
  isSelectedDownloaded?: boolean;
  hasResumableForSelected: boolean;
  percent: number;
  busy: boolean;
  onStartDownload: (allowCellular: boolean) => void;
  onActivateExisting?: () => void;
  onPickModel: () => void;
  onOpenExternal: (url: string) => void;
}

export function DownloadModelActions({
  selectedModel,
  isSelectedDownloaded = false,
  hasResumableForSelected,
  percent,
  busy,
  onStartDownload,
  onActivateExisting,
  onPickModel,
  onOpenExternal,
}: DownloadModelActionsProps) {
  return (
    <div class="space-y-2">
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          isSelectedDownloaded && onActivateExisting
            ? onActivateExisting()
            : onStartDownload(isSelectedDownloaded)
        }
        class="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink transition disabled:opacity-50"
      >
        {isSelectedDownloaded ? (
          <CpuIcon class="h-[18px] w-[18px] shrink-0" />
        ) : (
          <DownloadIcon class="h-[18px] w-[18px] shrink-0" />
        )}
        <span class="truncate">
          {isSelectedDownloaded
            ? `Aktivér ${selectedModel.name} (allerede hentet)`
            : hasResumableForSelected
              ? `Genoptag download (${percent}%)`
              : `Hent ${selectedModel.name} (${selectedModel.sizeLabel} · Wi-Fi)`}
        </span>
      </button>

      <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          onClick={onPickModel}
          class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
        >
          <CpuIcon class="h-4 w-4 shrink-0" />
          <span class="truncate">Vælg .litertlm / .gguf</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => onOpenExternal(selectedModel.downloadUrl)}
          class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
        >
          <DownloadIcon class="h-4 w-4 shrink-0" />
          <span class="truncate">Hent i browser ({selectedModel.license})</span>
        </button>
      </div>
    </div>
  );
}
