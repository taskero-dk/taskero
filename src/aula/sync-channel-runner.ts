import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { TaskeroAppState } from "../types.ts";
import {
  type AulaBootstrapContext,
  fetchBirthdaysForChildren,
  fetchCalendarData,
  fetchPresenceForChildrenWithStatus,
  resolvePresenceFallback,
} from "./aula-api.ts";
import { resolveCalendarAndBirthdayFallback } from "./aula-calendar-api.ts";
import { fetchSilentInboxAndPosts } from "./aula-inbox-api.ts";
import { createResilientSubChannelBridge } from "./aula-retry.ts";
import { fetchAllProviderWeekplans } from "./aula-widgets.ts";
import type { SyncChannelStatuses } from "./sync-diagnostics.ts";
import { getDeviceAndLlmInfoSafe } from "./telemetry-types.ts";
import { resolveWeekplanFallback } from "./weekplan-resilience.ts";

export async function resolveSyncRuntimeConfig(
  bridge: TaskeroBridge,
  isBackground?: boolean,
  options?: { appleIntelligenceSyncEnabled?: boolean },
) {
  const [devInfo, rawRuntimeDeviceInfo, onnxGateStatus] = await Promise.all([
    bridge.getDeviceInfo(),
    getDeviceAndLlmInfoSafe(bridge),
    bridge.getOnnxGateStatus
      ? bridge.getOnnxGateStatus().catch(() => null)
      : Promise.resolve(null),
  ]);
  const isAppleIntelligencePath = Boolean(
    devInfo.modelPath?.startsWith("apple-intelligence://") ||
      devInfo.modelPath === "apple-foundation-models" ||
      (Boolean(devInfo.modelPath) &&
        rawRuntimeDeviceInfo?.modelFormat === "foundation-models"),
  );
  const useGemma =
    Boolean(devInfo.modelPath) &&
    (!isAppleIntelligencePath ||
      (!isBackground && options?.appleIntelligenceSyncEnabled === true));
  const onnxGateAvailable =
    rawRuntimeDeviceInfo?.modelFormat === "onnx-gate" ||
    onnxGateStatus?.available === true;
  const onnxGateActive = !useGemma && onnxGateAvailable;
  const onnxGateBackend: "CoreML" | "CPU" =
    onnxGateStatus?.backend === "CoreML" ||
    rawRuntimeDeviceInfo?.backend === "CoreML"
      ? "CoreML"
      : "CPU";
  const modelKey =
    useGemma && devInfo.modelPath
      ? devInfo.modelPath.split("/").pop() || "local-llm"
      : onnxGateActive
        ? "onnx-gate"
        : "heuristic";
  const runtimeDeviceInfo =
    !useGemma && rawRuntimeDeviceInfo?.modelFormat === "foundation-models"
      ? onnxGateActive
        ? {
            ...rawRuntimeDeviceInfo,
            activeModelKey: onnxGateStatus?.modelId ?? "skole-gate-da-v7",
            modelFormat: "onnx-gate" as const,
            backend: onnxGateBackend,
          }
        : {
            ...rawRuntimeDeviceInfo,
            activeModelKey: null,
            modelFormat: "none" as const,
            backend: "none" as const,
          }
      : rawRuntimeDeviceInfo;
  const lowRamBackground = Boolean(
    isBackground &&
      (devInfo.lowMemory === true ||
        (typeof devInfo.availMemMb === "number" && devInfo.availMemMb < 1100)),
  );
  const canRunLlmNow = useGemma && !lowRamBackground;
  const maxLlmCalls = isBackground ? (modelKey.endsWith(".gguf") ? 2 : 4) : 12;
  return {
    useGemma,
    modelKey,
    lowRamBackground,
    canRunLlmNow,
    maxLlmCalls,
    onnxGateActive,
    onnxGateBackend,
    runtimeDeviceInfo,
  };
}

export async function fetchAndResolveSyncChannels(params: {
  bridge: TaskeroBridge;
  prevState: TaskeroAppState;
  ctx: AulaBootstrapContext;
  todayIso: string;
  thisWeek: string;
  nextWeek: string;
  log: (msg: string) => void;
  onStatusNote?: (msg: string) => void;
}) {
  const { bridge, prevState, ctx, todayIso, thisWeek, nextWeek, log } = params;
  const subBridge = createResilientSubChannelBridge(bridge, {
    onRetryStatus: params.onStatusNote,
    onDegradedWarning: log,
  });

  const [presenceRes, calData, bdayData, weekData, inboxData] =
    await Promise.all([
      fetchPresenceForChildrenWithStatus(
        subBridge,
        ctx.apiUrl,
        ctx.children,
        todayIso,
        undefined,
        { onStatusNote: params.onStatusNote },
      ),
      fetchCalendarData({
        bridge: subBridge,
        apiUrl: ctx.apiUrl,
        children: ctx.children,
        todayIso,
      }),
      fetchBirthdaysForChildren({
        bridge: subBridge,
        apiUrl: ctx.apiUrl,
        children: ctx.children,
        todayIso,
        cache: prevState.birthdayCache,
      }),
      fetchAllProviderWeekplans({
        bridge: subBridge,
        apiUrl: ctx.apiUrl,
        widgets: ctx.widgets,
        widgetInstitutions: ctx.widgetInstitutions,
        guardianUserId: ctx.guardianUserId,
        institutionCodes: ctx.institutionCodes,
        children: ctx.children,
        thisWeek,
        nextWeek,
      }),
      fetchSilentInboxAndPosts({
        bridge: subBridge,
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
  const { presence, preserved } = resolvePresenceFallback({
    canPreserveLive,
    children: ctx.children,
    presenceRes,
    prevPresence: prevState.presence,
    todayIso,
    prevLastSyncAt: prevState.diagnostics.lastSyncAt,
  });
  if (preserved) {
    log("Tilstedeværelse fejlede midlertidigt — bevarer seneste status");
  }

  const calView = resolveCalendarAndBirthdayFallback({
    canPreserveLive,
    todayIso,
    prevState,
    calData,
    bdayData,
  });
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

  const channelStatuses: SyncChannelStatuses = {
    presence: presenceRes.degraded ? "partial" : "ok",
    calendar: calData.degraded || bdayData.degraded ? "partial" : "ok",
    inbox: inboxData.degraded ? "partial" : "ok",
    weekplans: weekPlanView.preservedFromPrev ? "partial" : "ok",
  };

  return {
    subBridge,
    presence,
    calView,
    bdayData,
    weekData,
    weekPlanView,
    effectiveThreads,
    effectivePosts,
    channelStatuses,
  };
}
