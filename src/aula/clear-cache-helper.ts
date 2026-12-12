import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { TaskeroAppState } from "../types.ts";
import {
  savePersistedStateAsync,
  syncWidgetAndNotifications,
} from "./sync-engine.ts";
import type { ExtendedSyncDiagnostics } from "./telemetry-types.ts";

/** Builds a clean cache-reset state while keeping session, children, presence, SFO history, and noise profile intact. */
export function buildClearedCacheState(
  prev: TaskeroAppState,
  clearManualSlips: boolean,
  todayIso: string,
): TaskeroAppState {
  const nextManual = clearManualSlips ? [] : prev.manualActions;
  const prevDiag = prev.diagnostics as ExtendedSyncDiagnostics;
  const nextDiag: ExtendedSyncDiagnostics = {
    ...prevDiag,
    lastSyncAt: null,
    cacheHits: 0,
    cacheMisses: 0,
    lastError: null,
    logLines: [
      `[${todayIso}] Lokal cache ryddet — klar til frisk genindlæsning`,
    ],
    chunks: [],
    actionProducedBy: {},
  };
  return {
    ...prev,
    ugeplaner: [],
    threads: [],
    posts: [],
    lessons: [],
    meetings: [],
    birthdays: [],
    lunchMenus: [],
    manualActions: nextManual,
    actions: clearManualSlips ? [] : [...nextManual],
    checkedActionIds: [],
    chunkActionCache: {},
    attachmentTextCache: {},
    birthdayCache: {},
    notifiedActionKeys: [],
    actionSourceMap: {},
    diagnostics: nextDiag,
  };
}

/** Drains widget checkmarks, clears persisted caches, updates widgets, and triggers fresh Aula sync if connected. */
export async function executeClearCacheAndReload(params: {
  bridge: TaskeroBridge;
  prevState: TaskeroAppState;
  clearManualSlips: boolean;
  todayIso: string;
  applyState: (next: TaskeroAppState) => void;
  onReloadSync: () => Promise<void>;
}): Promise<TaskeroAppState> {
  await params.bridge.consumeNativeCheckedIds().catch(() => []);
  await params.bridge.clearAttachmentCache?.().catch(() => undefined);
  const cleared = buildClearedCacheState(
    params.prevState,
    params.clearManualSlips,
    params.todayIso,
  );
  params.applyState(cleared);
  await savePersistedStateAsync(cleared, params.bridge);
  await syncWidgetAndNotifications(
    cleared,
    params.bridge,
    params.todayIso,
    false,
  );
  if (cleared.mode === "live" && cleared.session.connected) {
    await params.onReloadSync();
  }
  return cleared;
}
