import { useEffect, useRef } from "preact/hooks";
import {
  parseJsonObject,
  toCopenhagenDateIso,
} from "./aula/aula-text-utils.ts";
import {
  mergeSfoHistoryMaps,
  mergeSfoPresenceSnapshot,
  stripDemoSfoHistory,
} from "./aula/sfo-timeline.ts";
import { nowTimeCopenhagen } from "./aula/sfo-timeline-helpers.ts";
import type { IncomingSharePayload } from "./aula/share-intake.ts";
import { mergeNativeHydratedState } from "./aula/state-merge.ts";
import {
  parseHydratedState,
  saveLocalStateOnly,
  todayInCopenhagen,
} from "./aula/sync-engine.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import type {
  AulaSessionStatus,
  SfoHistoryMap,
  TaskeroAppState,
} from "./types.ts";

const AUTO_SYNC_STALE_MS = 15 * 60_000;
const AUTO_SYNC_COOLDOWN_MS = 5 * 60_000;

export function useAutoAndBackgroundSync(params: {
  bridge: TaskeroBridge;
  state: TaskeroAppState;
  setState: (
    updater: TaskeroAppState | ((prev: TaskeroAppState) => TaskeroAppState),
  ) => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
  isEntitled: boolean;
  syncing: boolean;
  needsReauth: boolean;
  setNeedsReauth: (updater: boolean | ((prev: boolean) => boolean)) => void;
  onAutoSync: () => Promise<unknown>;
  onMergeChecked: () => Promise<void>;
  onIncomingShare: (payload: IncomingSharePayload) => Promise<void>;
}) {
  const stateRef = useRef(params.state);
  stateRef.current = params.state;
  const syncingRef = useRef(params.syncing);
  syncingRef.current = params.syncing;
  const entitledRef = useRef(params.isEntitled);
  entitledRef.current = params.isEntitled;
  const needsReauthRef = useRef(params.needsReauth);
  needsReauthRef.current = params.needsReauth;
  const onAutoSyncRef = useRef(params.onAutoSync);
  onAutoSyncRef.current = params.onAutoSync;
  const onMergeCheckedRef = useRef(params.onMergeChecked);
  onMergeCheckedRef.current = params.onMergeChecked;
  const onIncomingShareRef = useRef(params.onIncomingShare);
  onIncomingShareRef.current = params.onIncomingShare;

  const lastAutoAttemptMsRef = useRef(0);
  const hydratedInitialRef = useRef(false);

  async function hydrateFromNativeIfNewer(): Promise<string | null> {
    const startSnapshot = stateRef.current;
    let effectiveLastSyncAt = startSnapshot.diagnostics.lastSyncAt;
    const [raw, sfoRaw] = await Promise.all([
      params.bridge.readNativeAppState?.() ?? Promise.resolve(null),
      params.bridge.readNativeSfoLog?.() ?? Promise.resolve(null),
    ]);
    const nativeSfoMap = sfoRaw
      ? (parseJsonObject(sfoRaw) as SfoHistoryMap | null)
      : null;

    if (!raw && !nativeSfoMap) {
      if (stateRef.current.mode === "live") {
        void params.bridge.writeNativeAppState?.(
          JSON.stringify(stateRef.current),
        );
        saveLocalStateOnly(stateRef.current, params.bridge);
      }
      hydratedInitialRef.current = true;
      return effectiveLastSyncAt;
    }

    const hydrated = raw ? parseHydratedState(raw) : null;
    const curAt = startSnapshot.diagnostics.lastSyncAt ?? "";
    const natAt = hydrated?.diagnostics.lastSyncAt ?? "";
    const preferLiveOverDemo =
      startSnapshot.mode === "demo" && hydrated?.mode === "live";
    const useNativeBase = Boolean(
      hydrated && (preferLiveOverDemo || (natAt && (!curAt || natAt > curAt))),
    );
    if (useNativeBase && hydrated) {
      const todayIso = todayInCopenhagen();
      const liveNow =
        hydrated.mode === "live" ? nowTimeCopenhagen() : undefined;
      let rawHistory = mergeSfoHistoryMaps(
        hydrated.sfoHistory,
        nativeSfoMap ?? undefined,
        todayIso,
        liveNow,
      );
      if (
        hydrated.mode === "live" &&
        toCopenhagenDateIso(hydrated.diagnostics.lastSyncAt) === todayIso &&
        hydrated.presence.length > 0
      ) {
        rawHistory = mergeSfoPresenceSnapshot(
          rawHistory,
          hydrated.presence,
          todayIso,
          liveNow,
        );
      }
      const cleanHistory =
        hydrated.mode === "live"
          ? stripDemoSfoHistory(rawHistory, hydrated.children)
          : rawHistory;
      const nativeBase: TaskeroAppState =
        cleanHistory !== hydrated.sfoHistory
          ? { ...hydrated, sfoHistory: cleanHistory }
          : hydrated;
      params.setState((latestPrev) => {
        const latestAt = latestPrev.diagnostics.lastSyncAt ?? "";
        const upgradeDemoToLive =
          latestPrev.mode === "demo" && nativeBase.mode === "live";
        if (!upgradeDemoToLive && latestAt && natAt && natAt <= latestAt) {
          return latestPrev;
        }
        const merged = mergeNativeHydratedState(
          latestPrev,
          nativeBase,
          startSnapshot,
        );
        saveLocalStateOnly(merged, params.bridge);
        return merged;
      });
      effectiveLastSyncAt = natAt;
    } else if (nativeSfoMap) {
      params.setState((latestPrev) => {
        const todayIso = todayInCopenhagen();
        const liveNow =
          latestPrev.mode === "live" ? nowTimeCopenhagen() : undefined;
        let rawMerged = mergeSfoHistoryMaps(
          latestPrev.sfoHistory,
          nativeSfoMap,
          todayIso,
          liveNow,
        );
        if (
          latestPrev.mode === "live" &&
          toCopenhagenDateIso(latestPrev.diagnostics.lastSyncAt) === todayIso &&
          latestPrev.presence.length > 0
        ) {
          rawMerged = mergeSfoPresenceSnapshot(
            rawMerged,
            latestPrev.presence,
            todayIso,
            liveNow,
          );
        }
        const merged =
          latestPrev.mode === "live"
            ? stripDemoSfoHistory(rawMerged, latestPrev.children)
            : rawMerged;
        if (
          JSON.stringify(merged) === JSON.stringify(latestPrev.sfoHistory ?? {})
        ) {
          return latestPrev;
        }
        const nextState = { ...latestPrev, sfoHistory: merged };
        saveLocalStateOnly(nextState, params.bridge);
        return nextState;
      });
    }
    hydratedInitialRef.current = true;
    return effectiveLastSyncAt;
  }

  async function maybeTriggerAutoSync(overrideLastSyncAt?: string | null) {
    if (
      !entitledRef.current ||
      !stateRef.current.session.connected ||
      syncingRef.current ||
      needsReauthRef.current
    ) {
      return;
    }
    const now = Date.now();
    if (now - lastAutoAttemptMsRef.current < AUTO_SYNC_COOLDOWN_MS) return;

    const lastSyncAt =
      overrideLastSyncAt !== undefined
        ? overrideLastSyncAt
        : stateRef.current.diagnostics.lastSyncAt;
    const lastSyncMs = lastSyncAt ? Date.parse(lastSyncAt) : 0;
    if (
      Number.isFinite(lastSyncMs) &&
      lastSyncMs > 0 &&
      now - lastSyncMs < AUTO_SYNC_STALE_MS
    ) {
      return;
    }

    const info = await params.bridge.getDeviceInfo();
    if (info.backgroundSyncRunning) return;
    if (
      !entitledRef.current ||
      !stateRef.current.session.connected ||
      syncingRef.current ||
      needsReauthRef.current
    ) {
      return;
    }
    if (Date.now() - lastAutoAttemptMsRef.current < AUTO_SYNC_COOLDOWN_MS) {
      return;
    }
    lastAutoAttemptMsRef.current = Date.now();
    try {
      const ok = await onAutoSyncRef.current();
      if (ok === false) {
        lastAutoAttemptMsRef.current = 0;
      }
    } catch {
      lastAutoAttemptMsRef.current = 0;
    }
  }

  async function maybeQuickPollSfo() {
    if (
      !entitledRef.current ||
      !stateRef.current.session.connected ||
      syncingRef.current ||
      needsReauthRef.current ||
      !params.bridge.pollSfoPresenceNow
    ) {
      return;
    }
    const changed = await params.bridge.pollSfoPresenceNow().catch(() => false);
    if (changed) {
      void hydrateFromNativeIfNewer();
    }
  }

  useEffect(() => {
    void onMergeCheckedRef.current();
    void params.bridge
      .getAulaSessionStatus()
      .then((session: AulaSessionStatus) => {
        params.setState((prev) => ({ ...prev, session }));
        params.setNeedsReauth((prevNeed) =>
          session.connected
            ? false
            : stateRef.current.mode === "live"
              ? true
              : prevNeed,
        );
      });
    void params.bridge.getPendingSharePayload().then((share) => {
      if (share) void onIncomingShareRef.current(share);
    });
    void hydrateFromNativeIfNewer().then((lastSyncAt) => {
      void maybeQuickPollSfo();
      return maybeTriggerAutoSync(lastSyncAt);
    });

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        void onMergeCheckedRef.current();
        void hydrateFromNativeIfNewer().then((lastSyncAt) => {
          void maybeQuickPollSfo();
          return maybeTriggerAutoSync(lastSyncAt);
        });
      }
    };
    const onNative = (evt: Event) => {
      const detail = (evt as CustomEvent<Record<string, unknown>>).detail;
      if (!detail) return;
      if (detail.type === "pack_ack" && typeof detail.actionId === "string") {
        const ackId = detail.actionId;
        if (ackId === "test-pack") return;
        params.updateState((prev) => ({
          ...prev,
          checkedActionIds: prev.checkedActionIds.includes(ackId)
            ? prev.checkedActionIds
            : [...prev.checkedActionIds, ackId],
        }));
      } else if (detail.type === "shared_intake") {
        void onIncomingShareRef.current({
          uri: typeof detail.uri === "string" ? detail.uri : undefined,
          mimeType:
            typeof detail.mimeType === "string" ? detail.mimeType : undefined,
          fileName:
            typeof detail.fileName === "string" ? detail.fileName : undefined,
          text: typeof detail.text === "string" ? detail.text : undefined,
        });
      } else if (detail.type === "background_sync_tick") {
        void onAutoSyncRef.current();
      } else if (detail.type === "background_sync_completed") {
        void hydrateFromNativeIfNewer();
      }
    };

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("taskero:native-event", onNative);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("taskero:native-event", onNative);
    };
  }, []);

  useEffect(() => {
    if (!hydratedInitialRef.current) return;
    void maybeTriggerAutoSync();
  }, [params.isEntitled, params.state.session.connected, params.needsReauth]);
}
