import {
  buildTextExtractionPrompt,
  normalizeLlmOutput,
} from "skole-parser";
import { useState } from "preact/hooks";
import { DEFAULT_LOCAL_MODEL } from "../bridge/browser-fallback-bridge.ts";
import {
  normalizeInstalledFiles,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type {
  GemmaModelStatus,
  GemmaTransferState,
  LocalModelSpec,
} from "../types.ts";
import { ChevronDownIcon, ChevronUpIcon } from "./Icons.tsx";

/** Runs a 1-sentence local prompt benchmark against the active native model. */
export async function runQuickLocalModelTest(
  bridge: TaskeroBridge,
): Promise<{ ok: boolean; summary: string }> {
  const prompt = buildTextExtractionPrompt({
    today: "2026-11-26",
    weekLabel: "2026-W48",
    sourceLabel: "Modeltest",
    chunkText: "Husk gummistøvler til skovtur fredag d. 27/11.",
  });
  const t0 = Date.now();
  const res = await bridge.runLocalGemmaPrompt(prompt);
  const sec = ((Date.now() - t0) / 1000).toFixed(1);
  if (!res.available || !res.output) {
    return {
      ok: false,
      summary: `Modeltest fejlede (${sec}s): ${res.error ?? "Ingen lokal model tilgængelig"}`,
    };
  }
  const norm = normalizeLlmOutput(res.output, {
    today: "2026-11-26",
    source: "prose",
  });
  const modelLabel = res.modelName ?? "Lokal model";
  if (norm.parseError) {
    return {
      ok: false,
      summary: `${modelLabel} svarede på ${sec}s, men ikke gyldig JSON (${norm.parseError.slice(0, 60)})`,
    };
  }
  return {
    ok: true,
    summary: `${modelLabel}: ${norm.actions.length} handling udtrukket på ${sec}s ✓`,
  };
}

export function parseModelProgressEvent(
  detail: Record<string, unknown>,
): GemmaModelStatus | null {
  if (detail.type !== "gemma_model_progress") return null;
  return {
    state: (typeof detail.state === "string"
      ? detail.state
      : "idle") as GemmaTransferState,
    bytesDownloaded: Number(detail.bytesDownloaded ?? 0),
    totalBytes: Number(detail.totalBytes ?? 0),
    percent: Number(detail.percent ?? 0),
    onWifi: Boolean(detail.onWifi),
    freeMb: Number(detail.freeMb ?? 0),
    modelPath: typeof detail.modelPath === "string" ? detail.modelPath : null,
    modelName: typeof detail.modelName === "string" ? detail.modelName : null,
    modelId: typeof detail.modelId === "string" ? detail.modelId : null,
    modelLabel:
      typeof detail.modelLabel === "string" ? detail.modelLabel : null,
    installedFiles: normalizeInstalledFiles(detail.installedFiles),
    error: typeof detail.error === "string" ? detail.error : null,
    downloadUrl:
      typeof detail.downloadUrl === "string"
        ? detail.downloadUrl
        : DEFAULT_LOCAL_MODEL.downloadUrl,
  };
}

export function DanskHybridDefaultBanner({ isActive }: { isActive: boolean }) {
  return (
    <div class="space-y-1 rounded-2xl border border-pine-border bg-pine-soft p-3">
      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="tnum rounded-full bg-pine px-2 py-0.5 text-[10px] font-semibold uppercase text-pine-ink">
            Anbefalet standard
          </span>
          <span class="tnum rounded-full border border-pine-border bg-card px-2 py-0.5 text-[10px] font-semibold text-pine-soft-ink">
            Hurtigst · &lt; 50 ms
          </span>
        </div>
        {isActive && (
          <span class="tnum text-[11px] font-semibold text-ok-ink">
            Aktiv ✓
          </span>
        )}
      </div>
      <p class="text-xs font-semibold text-ink">
        Dansk Hybrid-motor (skole-parser)
      </p>
      <p class="text-[11px] leading-snug text-ink-muted">
        Kører lokalt med det samme uden download (0 MB ekstra lager/RAM) og er
        altid aktiv som hurtig sikkerhedsmotor.
      </p>
    </div>
  );
}

function ModelOptionButton({
  model,
  isSelected,
  isActive,
  isInstalled,
  disabled,
  onSelect,
}: {
  model: LocalModelSpec;
  isSelected: boolean;
  isActive?: boolean;
  isInstalled: boolean;
  disabled?: boolean;
  onSelect: (modelId: string) => void;
}) {
  return (
    <button
      key={model.id}
      type="button"
      disabled={disabled}
      onClick={() => onSelect(model.id)}
      aria-pressed={isSelected}
      class={`flex flex-col items-start gap-1 rounded-2xl border p-3 text-left transition active:scale-[0.99] disabled:opacity-60 ${
        isSelected
          ? "border-pine bg-pine-soft ring-1 ring-pine/40 dark:border-ok dark:ring-ok/40"
          : "border-hairline bg-tinted hover:border-brand-border"
      }`}
    >
      <div class="flex w-full items-center justify-between gap-1.5">
        <span class="tnum text-[10px] font-semibold tracking-wider uppercase text-pine dark:text-ok">
          {model.badge ?? `.${model.format}`}
        </span>
        {(isActive || isInstalled) && (
          <div class="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {isActive && (
              <span class="tnum rounded-full bg-pine px-2 py-0.5 text-[10px] font-semibold text-pine-ink">
                Aktiv ✓
              </span>
            )}
            {isInstalled && (
              <span class="tnum rounded-full bg-ok-tint px-2 py-0.5 text-[10px] font-semibold text-ok-ink">
                Installeret
              </span>
            )}
          </div>
        )}
      </div>
      <span class="text-xs font-semibold leading-snug text-ink">
        {model.name}
      </span>
      <span class="tnum text-[11px] text-ink-muted">
        {model.sizeLabel} · .{model.format} · {model.license}
      </span>
    </button>
  );
}

interface ModelCatalogPickerProps {
  catalog: LocalModelSpec[];
  selectedId: string;
  installedModelId?: string | null;
  installedFileName?: string | null;
  installedFiles?: string[];
  disabled?: boolean;
  onSelect: (modelId: string) => void;
}

export function ModelCatalogPicker({
  catalog,
  selectedId,
  installedModelId,
  installedFileName,
  installedFiles,
  disabled,
  onSelect,
}: ModelCatalogPickerProps) {
  const [showExperimentalCpu, setShowExperimentalCpu] = useState(false);
  const primaryModels = catalog.filter((m) => m.format !== "gguf");
  const cpuModels = catalog.filter((m) => m.format === "gguf");

  const renderCard = (m: LocalModelSpec) => {
    const isActive =
      installedModelId === m.id ||
      (Boolean(installedFileName) && installedFileName === m.fileName);
    const isInstalled =
      isActive || Boolean(installedFiles?.includes(m.fileName));
    return (
      <ModelOptionButton
        key={m.id}
        model={m}
        isSelected={m.id === selectedId}
        isActive={isActive}
        isInstalled={isInstalled}
        disabled={disabled}
        onSelect={onSelect}
      />
    );
  };

  return (
    <div class="space-y-2">
      <div class="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
        {primaryModels.map(renderCard)}
      </div>
      {cpuModels.length > 0 && (
        <div class="space-y-2 pt-0.5">
          <button
            type="button"
            aria-expanded={showExperimentalCpu}
            onClick={() => setShowExperimentalCpu((v) => !v)}
            class="inline-flex min-h-[34px] items-center gap-1.5 text-[11px] font-semibold text-ink-muted underline-offset-2 hover:underline"
          >
            <span>Vis eksperimentelle CPU-modeller (langsom på mobil)</span>
            {showExperimentalCpu ? (
              <ChevronUpIcon class="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDownIcon class="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
          {showExperimentalCpu && (
            <div class="space-y-2 rounded-2xl border border-ochre-border bg-ochre-tint p-2.5">
              <p class="text-[11px] text-ochre-ink">
                Eksperimentel CPU-inferens tager typisk 30–50 sek. pr. besked på
                mobil — brug hellere Dansk Hybrid-motor eller Gemma LiteRT-LM.
              </p>
              <div class="grid grid-cols-1 gap-2">
                {cpuModels.map(renderCard)}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function WifiConfirmBanner({
  model,
  busy,
  onConfirmCellular,
  onDismiss,
}: {
  model: LocalModelSpec;
  busy: boolean;
  onConfirmCellular: () => void;
  onDismiss: () => void;
}) {
  return (
    <div class="space-y-2 rounded-2xl border border-ochre-border bg-ochre-tint p-3 text-xs text-ink">
      <p class="font-semibold text-ochre-ink">
        Ingen Wi-Fi-forbindelse registreret. {model.name} fylder{" "}
        {model.sizeLabel}.
      </p>
      <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
        <button
          type="button"
          disabled={busy}
          onClick={onConfirmCellular}
          class="min-h-[38px] rounded-[13px] bg-pine px-3 py-1.5 text-xs font-semibold text-pine-ink"
        >
          Hent på mobildata
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onDismiss}
          class="min-h-[38px] rounded-[13px] border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink"
        >
          Vent til Wi-Fi
        </button>
      </div>
    </div>
  );
}

export function ModelTransferProgressBanner({
  isCopying,
  label,
  dlMb,
  totalMb,
  percent,
  busy,
  onCancel,
}: {
  isCopying: boolean;
  label: string;
  dlMb: number;
  totalMb: number;
  percent: number;
  busy: boolean;
  onCancel: () => void;
}) {
  return (
    <div class="space-y-2 rounded-2xl border border-pine-border bg-pine-soft p-3">
      <div class="flex items-center justify-between gap-2 text-xs font-semibold text-pine-soft-ink">
        <span class="truncate">
          {isCopying ? "Kopierer lokal modelfil…" : `Henter ${label}…`}
        </span>
        <span class="tnum shrink-0">
          {dlMb} / {totalMb} MB ({percent}%)
        </span>
      </div>
      <div class="h-2 w-full overflow-hidden rounded-full border border-hairline bg-card">
        <div
          class="h-full rounded-full bg-pine transition-all dark:bg-ok"
          style={{ width: `${percent}%` }}
        />
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={onCancel}
        class="min-h-[38px] w-full rounded-[13px] border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink"
      >
        Annuller
      </button>
    </div>
  );
}
