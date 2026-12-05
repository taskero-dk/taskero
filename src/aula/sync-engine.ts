import {
  type AulaBindOverlapStatus,
  enforceAulaHouseholdBinding,
  readStoredAulaOverlapStatus,
} from "../auth/aula-bind-client.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { TaskeroAccountState, TaskeroAppState } from "../types.ts";
import { discoverAndBootstrapAula } from "./aula-api.ts";
import { getIsoWeekString } from "./aula-text-utils.ts";
import {
  boundChunkCache,
  buildLlmRunStats,
  type ChunkExtractionResult,
  createSyncChunkTelemetry,
  extractChunkWithCache,
  recordChunkTelemetry,
} from "./chunk-extractor.ts";
import { syncAndBackfillSfoHistory } from "./sfo-history-backfill.ts";
import { stripDemoSfoHistory } from "./sfo-timeline.ts";
import {
  fetchAndResolveSyncChannels,
  resolveSyncRuntimeConfig,
} from "./sync-channel-runner.ts";
import { appendLlmSummaryLogs, buildSyncChannels } from "./sync-diagnostics.ts";
import {
  buildCalendarEventsFromState,
  CURRENT_ATTRIBUTION_SCHEMA_VERSION,
  savePersistedStateAsync,
  stripDemoManualActions,
  syncWidgetAndNotifications,
  todayInCopenhagen,
} from "./sync-helpers.ts";
import { runSyncExtractionPipeline } from "./sync-pipeline-helpers.ts";
import {
  type ExtendedSyncDiagnostics,
  readExtendedDiagnostics,
  type SyncedTaskeroAppState,
} from "./telemetry-types.ts";

export { mergeSyncedStatePreservingUserMutations } from "./state-merge.ts";
export {
  applyUiThemePreference,
  buildCalendarEventsFromState,
  consumePendingSchemaResync,
  loadPersistedState,
  parseHydratedState,
  processManualIntake,
  saveLocalStateOnly,
  savePersistedState,
  savePersistedStateAsync,
  syncWidgetAndNotifications,
  todayInCopenhagen,
} from "./sync-helpers.ts";

export async function syncLiveAula(
  prevState: TaskeroAppState,
  bridge: TaskeroBridge,
  todayIso = todayInCopenhagen(),
  options?: {
    isBackground?: boolean;
    skipPersist?: boolean;
    account?: TaskeroAccountState | null;
    onProgress?: (step: 1 | 2 | 3, label: string) => void;
    onStatusNote?: (msg: string) => void;
    onOverlapStatus?: (status: AulaBindOverlapStatus) => void;
  },
): Promise<SyncedTaskeroAppState> {
  const logs: string[] = [];
  const log = (msg: string) => logs.push(`[${todayIso}] ${msg}`);
  const reportedNotes = new Set<string>();
  const reportStatusNote = (msg: string) => {
    options?.onStatusNote?.(msg);
    if (!reportedNotes.has(msg)) {
      reportedNotes.add(msg);
      log(msg);
    }
  };

  const {
    useGemma,
    modelKey,
    lowRamBackground,
    canRunLlmNow,
    maxLlmCalls,
    runtimeDeviceInfo,
  } = await resolveSyncRuntimeConfig(bridge, options?.isBackground);
  let llmCallsSoFar = 0;

  options?.onProgress?.(1, "1/3 Finder børn og skoler");
  const ctx = await discoverAndBootstrapAula(
    bridge,
    prevState.session.lastApiVersion,
    { onStatusNote: reportStatusNote },
  );
  const bindRes = await enforceAulaHouseholdBinding({
    bridge,
    guardianUserId: ctx.guardianUserId,
    children: ctx.children,
    account: options?.account,
  });
  const overlap = bindRes.overlapStatus ?? readStoredAulaOverlapStatus();
  if (overlap) options?.onOverlapStatus?.(overlap);
  log(`Aula API v${ctx.apiVersion} · ${ctx.children.length} børn fundet`);

  const now = new Date(`${todayIso}T12:00:00Z`);
  const nextW = new Date(now.getTime() + 7 * 86_400_000);
  const thisWeek = getIsoWeekString(now);
  const nextWeek = getIsoWeekString(nextW);

  options?.onProgress?.(2, "2/3 Henter ugeplaner & beskeder");
  const ch = await fetchAndResolveSyncChannels({
    bridge,
    prevState,
    ctx,
    todayIso,
    thisWeek,
    nextWeek,
    log,
    onStatusNote: reportStatusNote,
  });

  options?.onProgress?.(3, "3/3 Analyserer lokalt (kan tage 20-60 sek.)");
  const chunkCache = { ...prevState.chunkActionCache };
  const attCache = { ...prevState.attachmentTextCache };
  const prevProducedBy = readExtendedDiagnostics(prevState).actionProducedBy;
  const telemetry = createSyncChunkTelemetry();
  const touchedKeys = new Set<string>();

  const runChunk = async (
    chunkParams: Omit<
      Parameters<typeof extractChunkWithCache>[0],
      | "bridge"
      | "todayIso"
      | "cache"
      | "useGemma"
      | "modelKey"
      | "telemetry"
      | "allowLlm"
      | "disallowReason"
      | "prevActionProducedBy"
    > & { useGemma?: boolean; modelKey?: string },
  ): Promise<ChunkExtractionResult> => {
    const chunkUseGemma = chunkParams.useGemma ?? useGemma;
    const chunkModelKey = chunkParams.modelKey ?? modelKey;
    const hitMaxCalls =
      chunkUseGemma && canRunLlmNow && llmCallsSoFar >= maxLlmCalls;
    const r = await extractChunkWithCache({
      ...chunkParams,
      bridge,
      todayIso,
      cache: chunkCache,
      useGemma: chunkUseGemma,
      modelKey: chunkModelKey,
      telemetry,
      allowLlm: chunkUseGemma && canRunLlmNow && !hitMaxCalls,
      disallowReason: hitMaxCalls ? "max_calls" : undefined,
      prevActionProducedBy: prevProducedBy,
    });
    touchedKeys.add(r.cacheKey);
    if (!r.cacheHit && r.llmMs !== undefined) llmCallsSoFar += 1;
    recordChunkTelemetry(telemetry, r);
    return r;
  };

  const liveManualActions =
    prevState.mode === "demo"
      ? []
      : stripDemoManualActions(prevState.manualActions, ctx.children);
  const onnxGateActive =
    !useGemma && runtimeDeviceInfo?.modelFormat === "onnx-gate";
  const pipeline = await runSyncExtractionPipeline({
    bridge,
    todayIso,
    thisWeek,
    calendarActions: ch.calView.calendarActions,
    calendarLessons: ch.calView.lessons,
    liveManualActions,
    weekPlanDocs: ch.weekPlanView.docs,
    threads: ch.effectiveThreads,
    posts: ch.effectivePosts,
    attCache,
    runChunk,
    onnxGateActive,
  });

  if (
    useGemma &&
    telemetry.activeEngine === "Dansk Hybrid-motor" &&
    telemetry.cacheHits > 0 &&
    telemetry.cacheMisses === 0
  ) {
    telemetry.activeEngine = prevState.diagnostics.aiEngine.startsWith("Lokal")
      ? prevState.diagnostics.aiEngine
      : `Lokal ${modelKey}`;
  } else if (
    onnxGateActive &&
    telemetry.activeEngine === "Dansk Hybrid-motor"
  ) {
    telemetry.activeEngine =
      runtimeDeviceInfo?.backend === "CoreML"
        ? "Dansk Hybrid + Core ML"
        : "Dansk Hybrid + ONNX CPU";
  }

  const channels = buildSyncChannels(
    ch.weekPlanView.providers,
    ch.channelStatuses,
  );
  const syncModeTag = options?.isBackground ? "Baggrundssynk" : "Synk";
  log(
    `${channels.length} kanaler synkroniseret (${syncModeTag}): ${pipeline.actions.length} handlinger (cache ${telemetry.cacheHits}/${telemetry.cacheHits + telemetry.cacheMisses})`,
  );
  appendLlmSummaryLogs({
    log,
    telemetry,
    useGemma,
    lowRamBackground,
    modelKey,
  });

  const nextSfoHistory = await syncAndBackfillSfoHistory({
    bridge: ch.subBridge,
    apiUrl: ctx.apiUrl,
    children: ctx.children,
    presence: ch.presence,
    todayIso,
    prevHistory:
      prevState.mode === "demo"
        ? undefined
        : stripDemoSfoHistory(prevState.sfoHistory, ctx.children),
    isBackground: options?.isBackground,
  });

  const session = await bridge.getAulaSessionStatus();
  const diagnostics: ExtendedSyncDiagnostics = {
    lastSyncAt:
      todayIso === todayInCopenhagen()
        ? new Date().toISOString()
        : `${todayIso}T12:00:00Z`,
    apiVersion: ctx.apiVersion,
    channels,
    providers: ch.weekPlanView.providers,
    cacheHits: telemetry.cacheHits,
    cacheMisses: telemetry.cacheMisses,
    aiEngine: telemetry.activeEngine,
    lastError: telemetry.firstNativeError,
    logLines: [...logs, ...prevState.diagnostics.logLines].slice(0, 20),
    llmRunStats: buildLlmRunStats(telemetry),
    chunks: telemetry.chunks,
    providerDiagnostics: ch.weekData.providerDiagnostics,
    deviceInfo: runtimeDeviceInfo,
    actionProducedBy: pipeline.actionProducedBy,
  };
  const nextState: SyncedTaskeroAppState = {
    ...prevState,
    mode: "live",
    session: { ...session, connected: true, lastApiVersion: ctx.apiVersion },
    children: ctx.children,
    presence: ch.presence,
    lessons: ch.calView.lessons,
    ugeplaner: ch.weekPlanView.docs,
    threads: ch.effectiveThreads,
    posts: ch.effectivePosts,
    meetings: ch.calView.meetings,
    birthdays: ch.calView.birthdays,
    lunchMenus: pipeline.lunchMenus,
    actions: pipeline.actions,
    manualActions: liveManualActions,
    chunkActionCache: boundChunkCache(chunkCache, touchedKeys),
    attachmentTextCache: attCache,
    birthdayCache: ch.bdayData.birthdayCache,
    attributionSchemaVersion: CURRENT_ATTRIBUTION_SCHEMA_VERSION,
    actionSourceMap: pipeline.actionSourceMap,
    noiseProfile: prevState.noiseProfile,
    sfoHistory: nextSfoHistory,
    diagnostics,
  };

  nextState.notifiedActionKeys = await syncWidgetAndNotifications(
    nextState,
    bridge,
    todayIso,
    true,
  );

  if (nextState.autoCalendarSync && nextState.selectedCalendarId) {
    const calRes = await bridge.syncActionsToCalendar({
      calendarId: nextState.selectedCalendarId,
      events: buildCalendarEventsFromState(nextState),
    });
    nextState.lastCalendarSyncResult = calRes.ok
      ? `Synkroniseret ${calRes.upserted} aftaler`
      : (calRes.error ?? "Kalenderfejl");
  }

  if (!options?.skipPersist) {
    await savePersistedStateAsync(nextState, bridge);
  }
  return nextState;
}
