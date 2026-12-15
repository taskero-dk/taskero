import { useRef, useState } from "preact/hooks";
import {
  DEFAULT_LOCAL_MODEL,
  LOCAL_MODEL_CATALOG,
} from "../bridge/browser-fallback-bridge.ts";
import {
  type DeviceLlmRuntimeInfo,
  isIosBridge,
  type OnnxGateStatus,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type {
  DeviceInfo,
  GemmaModelStatus,
  GemmaTransferState,
  LocalModelSpec,
  SyncDiagnostics,
} from "../types.ts";
import { IosEngineStatusCard } from "./IosEngineStatusCard.tsx";
import {
  DownloadModelActions,
  ReadyModelActions,
} from "./LocalModelActionsPanel.tsx";
import {
  formatAndroidVersionLabel,
  useLocalGemmaEvents,
} from "./local-gemma-helpers.ts";
import {
  DanskHybridDefaultBanner,
  ModelCatalogPicker,
  ModelTransferProgressBanner,
  runQuickLocalModelTest,
  WifiConfirmBanner,
} from "./ModelCatalogPicker.tsx";
import { OnnxGateStatusBadge } from "./OnnxGateStatusBadge.tsx";

interface LocalGemmaCardProps {
  bridge: TaskeroBridge;
  devInfo: DeviceInfo | null;
  diagnostics: SyncDiagnostics;
  onDeviceInfoChange: (info: DeviceInfo) => void;
  appleIntelligenceSyncEnabled?: boolean;
  onToggleAppleIntelligenceSync?: (enabled: boolean) => void;
}

export function LocalGemmaCard({
  bridge,
  devInfo,
  diagnostics,
  onDeviceInfoChange,
  appleIntelligenceSyncEnabled,
  onToggleAppleIntelligenceSync,
}: LocalGemmaCardProps) {
  const [catalog, setCatalog] = useState<LocalModelSpec[]>(LOCAL_MODEL_CATALOG);
  const [selectedModelId, setSelectedModelId] = useState<string>(
    LOCAL_MODEL_CATALOG[0]?.id ?? DEFAULT_LOCAL_MODEL.id,
  );
  const [modelStatus, setModelStatus] = useState<GemmaModelStatus | null>(null);
  const [llmInfo, setLlmInfo] = useState<DeviceLlmRuntimeInfo | null>(null);
  const [onnxStatus, setOnnxStatus] = useState<OnnxGateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsWifiConfirm, setNeedsWifiConfirm] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);
  const [initMsg, setInitMsg] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    summary: string;
  } | null>(null);
  const prevStateRef = useRef<GemmaTransferState | null>(null);
  const prevModelIdRef = useRef<string | null>(null);
  const userSelectedRef = useRef(false);

  const selectedModel =
    catalog.find((m) => m.id === selectedModelId) ??
    catalog[0] ??
    DEFAULT_LOCAL_MODEL;

  async function refreshAll() {
    const [status, info, runtime] = await Promise.all([
      bridge.getGemmaModelStatus(),
      bridge.getDeviceInfo(),
      bridge.getDeviceAndLlmInfo().catch(() => null),
    ]);
    prevStateRef.current = status.state;
    prevModelIdRef.current = status.modelId ?? null;
    setModelStatus(status);
    setLlmInfo(runtime);
    onDeviceInfoChange(info);
  }

  const isIos = isIosBridge(bridge);

  useLocalGemmaEvents({
    bridge,
    isIos,
    onDeviceInfoChange,
    setCatalog,
    setOnnxStatus,
    setModelStatus,
    setLlmInfo,
    setSelectedModelId,
    setInitMsg,
    setStatusMsg,
    setNeedsWifiConfirm,
    prevStateRef,
    prevModelIdRef,
    userSelectedRef,
  });

  if (isIos) {
    return (
      <IosEngineStatusCard
        bridge={bridge}
        devInfo={devInfo}
        diagnostics={diagnostics}
        appleIntelligenceSyncEnabled={appleIntelligenceSyncEnabled}
        onToggleAppleIntelligenceSync={onToggleAppleIntelligenceSync}
      />
    );
  }

  async function withBusy(fn: () => Promise<void>, resetMessages = true) {
    setBusy(true);
    if (resetMessages) {
      setStatusMsg(null);
      setNeedsWifiConfirm(false);
    }
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  }

  const resetTest = () => {
    setTestResult(null);
    setInitMsg(null);
  };

  const handleStartDownload = (allowCellular: boolean) =>
    withBusy(async () => {
      const res = await bridge.startGemmaModelDownload(
        allowCellular,
        selectedModel,
      );
      if (res.needsWifiConfirm) {
        setNeedsWifiConfirm(true);
        setModelStatus(await bridge.getGemmaModelStatus());
        return;
      }
      if (!res.ok && res.error) {
        setStatusMsg(res.error);
        setModelStatus(await bridge.getGemmaModelStatus());
        return;
      }
      const activated = Boolean(
        (res as { activatedExisting?: boolean }).activatedExisting,
      );
      if (activated || !res.started) {
        resetTest();
        await refreshAll();
      } else {
        setModelStatus(await bridge.getGemmaModelStatus());
      }
    });

  const handleActivateExisting = () =>
    withBusy(async () => {
      resetTest();
      const res = await bridge.startGemmaModelDownload(true, selectedModel);
      if (!res.ok && res.error) setStatusMsg(res.error);
      await refreshAll();
    });

  const handleCancelTransfer = () =>
    withBusy(async () => {
      await bridge.cancelGemmaModelDownload(false);
      setModelStatus(await bridge.getGemmaModelStatus());
    }, false);

  const handlePickModel = () =>
    withBusy(async () => {
      const res = await bridge.pickLocalGemmaModel();
      if (res.ok && res.copying) {
        setStatusMsg("Kopierer model til app-lager…");
        setModelStatus(await bridge.getGemmaModelStatus());
      } else if (res.ok && res.modelPath) {
        setStatusMsg(`Lokal AI-model valgt: ${res.modelPath.split("/").pop()}`);
        await refreshAll();
      } else if (res.error) setStatusMsg(res.error);
    });

  const handleDeleteModel = () =>
    withBusy(async () => {
      resetTest();
      await bridge.deleteLocalGemmaModel();
      await refreshAll();
    });

  async function handleTestModel() {
    setTesting(true);
    setTestResult(null);
    try {
      setTestResult(await runQuickLocalModelTest(bridge));
      setLlmInfo(await bridge.getDeviceAndLlmInfo().catch(() => null));
    } finally {
      setTesting(false);
    }
  }

  const state = modelStatus?.state ?? (devInfo?.modelPath ? "ready" : "idle");
  const isTransferring = state === "downloading" || state === "copying";
  const isReady =
    state === "ready" || (!isTransferring && Boolean(devInfo?.modelPath));
  const mb = (n: number) => Math.round(n / (1024 * 1024));
  const dlMb = mb(modelStatus?.bytesDownloaded ?? 0);
  const totalMb = mb(modelStatus?.totalBytes || selectedModel.sizeBytes);
  const percent = modelStatus?.percent ?? 0;
  const installedFile =
    modelStatus?.modelName ?? devInfo?.modelPath?.split("/").pop() ?? null;
  const installedLabel =
    modelStatus?.modelLabel ?? installedFile ?? selectedModel.name;
  const rawInstalledFiles = modelStatus?.installedFiles ?? [];
  const installedFiles =
    isReady && installedFile && !rawInstalledFiles.includes(installedFile)
      ? [...rawInstalledFiles, installedFile]
      : rawInstalledFiles;
  const isSelectedInstalled =
    isReady &&
    (modelStatus?.modelId === selectedModel.id ||
      (Boolean(installedFile) && installedFile === selectedModel.fileName));
  const isSelectedDownloaded = installedFiles.includes(selectedModel.fileName);
  const hasResumableForSelected =
    (modelStatus?.bytesDownloaded ?? 0) > 0 &&
    (!modelStatus?.modelId || modelStatus.modelId === selectedModel.id);
  const errorText =
    statusMsg ?? (state === "error" ? modelStatus?.error : null);
  const gpuFallbackNote =
    llmInfo?.gpuInitFailed && llmInfo.gpuInitError
      ? `Grafikacceleration kunne ikke startes - bruger ${llmInfo.backend === "CPU" ? "reserve på enheden" : "Dansk Hybrid-motor"}`
      : null;

  return (
    <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div>
        <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-pine dark:text-ok">
          Lokal tekstforståelse (0 bytes Aula-data i skyen ved almindelig brug)
        </p>
        <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
          Lokal motor &amp; enhedsstatus
        </h2>
      </div>

      <div class="grid grid-cols-2 gap-2 text-xs">
        <div class="rounded-2xl border border-hairline bg-tinted p-3">
          <p class="tnum text-[11px] font-medium text-ink-muted">
            Hukommelse / Android
          </p>
          <p class="tnum mt-0.5 font-semibold text-ink">
            {devInfo
              ? `${devInfo.ramGb} GB · ${formatAndroidVersionLabel(devInfo.sdkInt)}`
              : "Indlæser…"}
          </p>
        </div>
        <div class="rounded-2xl border border-hairline bg-tinted p-3">
          <p class="tnum text-[11px] font-medium text-ink-muted">Aktiv motor</p>
          <p class="tnum mt-0.5 break-words font-semibold text-ink">
            {initMsg ?? (isReady ? diagnostics.aiEngine : "Dansk Hybrid-motor")}
          </p>
        </div>
      </div>

      <DanskHybridDefaultBanner
        isActive={!isReady || diagnostics.aiEngine === "Dansk Hybrid-motor"}
      />
      <OnnxGateStatusBadge
        status={onnxStatus}
        llmInfo={llmInfo}
        fallbackOnly={isReady}
      />

      {gpuFallbackNote && (
        <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-xs font-medium text-ochre-ink">
          {gpuFallbackNote}
        </p>
      )}

      <div class="space-y-1.5 text-xs text-ink-muted">
        <p>
          Billeder og PDF-sedler læses lokalt på telefonen (0 bytes Aula-data i
          skyen ved almindelig brug - kun valgfri anonymiseret
          fejlrapportering). Valgfri stor sprogmodel nedenfor er kun for
          nysgerrige og gør ikke overblikket hurtigere:
        </p>
        <details class="rounded-xl border border-hairline bg-tinted px-2.5 py-1.5 text-[11px]">
          <summary class="cursor-pointer font-semibold text-ink">
            Tekniske detaljer
          </summary>
          <p class="mt-1">
            Offline tekstlæsning via Google ML Kit + PdfRenderer. Valgfri model:{" "}
            {selectedModel.name} ({selectedModel.sizeLabel} ·{" "}
            {selectedModel.license}) via Hugging Face eller lokal{" "}
            <code class="tnum text-ink">.litertlm</code>/
            <code class="tnum text-ink">.gguf</code>.
          </p>
        </details>
      </div>

      <ModelCatalogPicker
        catalog={catalog}
        selectedId={selectedModel.id}
        installedModelId={isReady ? modelStatus?.modelId : null}
        installedFileName={isReady ? installedFile : null}
        installedFiles={installedFiles}
        disabled={busy || isTransferring}
        onSelect={(id) => {
          userSelectedRef.current = true;
          setSelectedModelId(id);
          setNeedsWifiConfirm(false);
          setStatusMsg(null);
        }}
      />

      {isTransferring ? (
        <ModelTransferProgressBanner
          isCopying={state === "copying"}
          label={installedLabel}
          dlMb={dlMb}
          totalMb={totalMb}
          percent={percent}
          busy={busy}
          onCancel={() => void handleCancelTransfer()}
        />
      ) : isReady ? (
        <ReadyModelActions
          installedLabel={installedLabel}
          selectedModel={selectedModel}
          isSelectedInstalled={isSelectedInstalled}
          isSelectedDownloaded={isSelectedDownloaded}
          busy={busy}
          testing={testing}
          testResult={testResult}
          onStartDownload={(c) => void handleStartDownload(c)}
          onActivateExisting={() => void handleActivateExisting()}
          onPickModel={() => void handlePickModel()}
          onDeleteModel={() => void handleDeleteModel()}
          onTestModel={() => void handleTestModel()}
        />
      ) : (
        <DownloadModelActions
          selectedModel={selectedModel}
          isSelectedDownloaded={isSelectedDownloaded}
          hasResumableForSelected={hasResumableForSelected}
          percent={percent}
          busy={busy}
          onStartDownload={(c) => void handleStartDownload(c)}
          onActivateExisting={() => void handleActivateExisting()}
          onPickModel={() => void handlePickModel()}
          onOpenExternal={(u) => void bridge.openExternalUrl(u)}
        />
      )}

      {needsWifiConfirm && (
        <WifiConfirmBanner
          model={selectedModel}
          busy={busy}
          onConfirmCellular={() => void handleStartDownload(true)}
          onDismiss={() => setNeedsWifiConfirm(false)}
        />
      )}

      {errorText && (
        <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
          {errorText}
        </p>
      )}
    </section>
  );
}
