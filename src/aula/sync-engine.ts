import { enforceAulaHouseholdBinding } from "../auth/aula-bind-client.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { TaskeroAccountState, TaskeroAppState } from "../types.ts";
import {
  discoverAndBootstrapAula,
  fetchBirthdaysForChildren,
  fetchCalendarData,
  fetchPresenceForChildrenWithStatus,
  resolvePresenceFallback,
} from "./aula-api.ts";
import { resolveCalendarAndBirthdayFallback } from "./aula-calendar-api.ts";
import { fetchSilentInboxAndPosts } from "./aula-inbox-api.ts";
import { getIsoWeekString } from "./aula-text-utils.ts";
import { fetchAllProviderWeekplans } from "./aula-widgets.ts";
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
  appendLlmSummaryLogs,
  buildSyncChannels,
  type SyncChannelStatuses,
} from "./sync-diagnostics.ts";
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
  getDeviceAndLlmInfoSafe,
  readExtendedDiagnostics,
  type SyncedTaskeroAppState,
} from "./telemetry-types.ts";
import { resolveWeekplanFallback } from "./weekplan-resilience.ts";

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
  },
): Promise<SyncedTaskeroAppState> {
  const logs: string[] = [];
  const log = (msg: string) => logs.push(`[${todayIso}] ${msg}`);
  const [devInfo, runtimeDeviceInfo] = await Promise.all([
    bridge.getDeviceInfo(),
    getDeviceAndLlmInfoSafe(bridge),
  ]);
  const useGemma = Boolean(devInfo.modelPath);
  const modelKey = devInfo.modelPath
    ? devInfo.modelPath.split("/").pop() || "local-llm"
    : runtimeDeviceInfo?.modelFormat === "onnx-gate"
      ? "onnx-gate"
      : "heuristic";
  const lowRamBackground = Boolean(
    options?.isBackground &&
      (devInfo.lowMemory === true ||
        (typeof devInfo.availMemMb === "number" && devInfo.availMemMb < 1100)),
  );
  const canRunLlmNow = useGemma && !lowRamBackground;
  const maxLlmCalls = options?.isBackground
    ? modelKey.endsWith(".gguf")
      ? 2
      : 4
    : 12;
  let llmCallsSoFar = 0;

  const ctx = await discoverAndBootstrapAula(
    bridge,
    prevState.session.lastApiVersion,
  );
  await enforceAulaHouseholdBinding({
    bridge,
    guardianUserId: ctx.guardianUserId,
    children: ctx.children,
    account: options?.account,
  });
  log(`Aula API v${ctx.apiVersion} · ${ctx.children.length} børn fundet`);

  const now = new Date(`${todayIso}T12:00:00Z`);
  const nextW = new Date(now.getTime() + 7 * 86_400_000);
  const thisWeek = getIsoWeekString(now);
  const nextWeek = getIsoWeekString(nextW);

  const [presenceRes, calData, bdayData, weekData, inboxData] =
    await Promise.all([
      fetchPresenceForChildrenWithStatus(bridge, ctx.apiUrl, ctx.children),
      fetchCalendarData({
        bridge,
        apiUrl: ctx.apiUrl,
        children: ctx.children,
        todayIso,
      }),
      fetchBirthdaysForChildren({
        bridge,
        apiUrl: ctx.apiUrl,
        children: ctx.children,
        todayIso,
        cache: prevState.birthdayCache,
      }),
      fetchAllProviderWeekplans({
        bridge,
        apiUrl: ctx.apiUrl,
        widgets: ctx.widgets,
        guardianUserId: ctx.guardianUserId,
        institutionCodes: ctx.institutionCodes,
        children: ctx.children,
        thisWeek,
        nextWeek,
      }),
      fetchSilentInboxAndPosts({
        bridge,
        apiUrl: ctx.apiUrl,
        children: ctx.children,
        institutionProfileIds: ctx.institutionProfileIds,
        todayIso,
        prevThreads: prevState.threads,
        attCache: prevState.attachmentTextCache,
      }),
    ]);

  for (const warning of [
    ...presenceRes.warnings,
    ...calData.warnings,
    ...bdayData.warnings,
    ...weekData.warnings,
    ...inboxData.warnings,
  ]) {
    log(warning);
  }
  const canPreserveLive = prevState.mode === "live";
  const presenceView = resolvePresenceFallback({
    canPreserveLive,
    children: ctx.children,
    presenceRes,
    prevPresence: prevState.presence,
  });
  const presence = presenceView.presence;
  if (presenceView.preserved) {
    log("Tilstedeværelse fejlede midlertidigt — bevarer seneste status");
  }

  const calView = resolveCalendarAndBirthdayFallback({
    canPreserveLive,
    todayIso,
    prevState,
    calData,
    bdayData,
  });
  const effectiveLessons = calView.lessons;
  const effectiveMeetings = calView.meetings;
  const effectiveBirthdays = calView.birthdays;
  const effectiveCalendarActions = calView.calendarActions;
  if (calView.degraded) {
    log("Kalender/skema fejlede midlertidigt — bevarer seneste data");
  }

  const effectiveThreads =
    inboxData.threadsDegraded && canPreserveLive
      ? prevState.threads
      : inboxData.threads;
  const effectivePosts =
    inboxData.postsDegraded && canPreserveLive
      ? prevState.posts
      : inboxData.posts;
  if (inboxData.degraded && canPreserveLive) {
    log("Indbakke/opslag fejlede midlertidigt — bevarer seneste beskeder");
  }

  const weekPlanView = resolveWeekplanFallback({
    prevMode: prevState.mode,
    widgets: ctx.widgets,
    weekData,
    prevUgeplaner: prevState.ugeplaner,
    prevProviders: prevState.diagnostics.providers,
    thisWeek,
    nextWeek,
  });
  if (weekPlanView.preservedFromPrev) {
    log("Ugeplaner fejlede midlertidigt — bevarer seneste ugeplaner");
  }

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
    if (!r.cacheHit && r.llmMs !== undefined) {
      llmCallsSoFar += 1;
    }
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
    calendarActions: effectiveCalendarActions,
    calendarLessons: effectiveLessons,
    liveManualActions,
    weekPlanDocs: weekPlanView.docs,
    threads: effectiveThreads,
    posts: effectivePosts,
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

  const channelStatuses: SyncChannelStatuses = {
    presence: presenceRes.degraded ? "partial" : "ok",
    calendar: calData.degraded || bdayData.degraded ? "partial" : "ok",
    inbox: inboxData.degraded ? "partial" : "ok",
    weekplans: weekPlanView.preservedFromPrev ? "partial" : "ok",
  };
  const channels = buildSyncChannels(weekPlanView.providers, channelStatuses);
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
    bridge,
    apiUrl: ctx.apiUrl,
    children: ctx.children,
    presence,
    todayIso,
    prevHistory:
      prevState.mode === "demo"
        ? undefined
        : stripDemoSfoHistory(prevState.sfoHistory, ctx.children),
    isBackground: options?.isBackground,
  });

  const session = await bridge.getAulaSessionStatus();
  const diagnostics: ExtendedSyncDiagnostics = {
    lastSyncAt: new Date().toISOString(),
    apiVersion: ctx.apiVersion,
    channels,
    providers: weekPlanView.providers,
    cacheHits: telemetry.cacheHits,
    cacheMisses: telemetry.cacheMisses,
    aiEngine: telemetry.activeEngine,
    lastError: telemetry.firstNativeError,
    logLines: [...logs, ...prevState.diagnostics.logLines].slice(0, 20),
    llmRunStats: buildLlmRunStats(telemetry),
    chunks: telemetry.chunks,
    providerDiagnostics: weekData.providerDiagnostics,
    deviceInfo: runtimeDeviceInfo,
    actionProducedBy: pipeline.actionProducedBy,
  };
  const nextState: SyncedTaskeroAppState = {
    ...prevState,
    mode: "live",
    session: { ...session, connected: true, lastApiVersion: ctx.apiVersion },
    children: ctx.children,
    presence,
    lessons: effectiveLessons,
    ugeplaner: weekPlanView.docs,
    threads: effectiveThreads,
    posts: effectivePosts,
    meetings: effectiveMeetings,
    birthdays: effectiveBirthdays,
    lunchMenus: pipeline.lunchMenus,
    actions: pipeline.actions,
    manualActions: liveManualActions,
    chunkActionCache: boundChunkCache(chunkCache, touchedKeys),
    attachmentTextCache: attCache,
    birthdayCache: bdayData.birthdayCache,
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
