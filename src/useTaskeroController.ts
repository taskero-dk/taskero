import { useEffect, useRef, useState } from "preact/hooks";
import { executeClearCacheAndReload } from "./aula/clear-cache-helper.ts";
import { filterActionsWithNoiseProfile } from "./aula/noise-learning.ts";
import type { SourceMessageView } from "./aula/source-message-lookup.ts";
import {
  consumePendingSchemaResync,
  loadPersistedState,
  mergeSyncedStatePreservingUserMutations,
  savePersistedState,
  syncLiveAula,
  todayInCopenhagen,
} from "./aula/sync-engine.ts";
import {
  type AulaBindOverlapStatus,
  readStoredAulaOverlapStatus,
} from "./auth/aula-bind-client.ts";
import { nativeBridge } from "./bridge/native-bridge.ts";
import { shouldOpenBetaWelcomeAfterSync } from "./components/BetaWelcomeModal.tsx";
import { setAulaClearCacheContext } from "./components/clear-cache-context.ts";
import {
  buildSourceOverlayHandlers,
  consumeAndMergeNativeCheckedIds,
  copyMobilePayBox,
  createSessionResetHandlers,
  performSyncCalendarNow,
  resolveTopHeaderDayFlip,
  toggleCheckedActionAndSync,
  toggleUiThemeWithBridge,
} from "./controller-action-helpers.ts";
import { useHoldsport } from "./holdsport/useHoldsport.ts";
import { useManualReminders } from "./manual/useManualReminders.ts";
import {
  applyMergedSyncResult,
  handleAulaSyncFailure,
  runLoginMitIdFlow,
  runSyncPreChecks,
} from "./sync-controller-helpers.ts";
import type { StartLoginMode, TaskeroAppState } from "./types.ts";
import { useAutoAndBackgroundSync } from "./useAutoAndBackgroundSync.ts";
import { useNoiseAndFeedback } from "./useNoiseAndFeedback.ts";
import { useSlipIntake } from "./useSlipIntake.ts";
import { useSourceMessage } from "./useSourceMessage.ts";
import { useTaskeroAccount } from "./useTaskeroAccount.ts";

export function useTaskeroController() {
  const acct = useTaskeroAccount(nativeBridge);
  const todayIso = todayInCopenhagen();
  const [state, setState] = useState<TaskeroAppState>(() =>
    loadPersistedState(),
  );
  const holdsport = useHoldsport({
    bridge: nativeBridge,
    aulaChildren: state.children,
    todayIso,
  });
  const stateRef = useRef(state);
  stateRef.current = state;
  const [tab, setTab] = useState<
    "overblik" | "aula" | "kalender" | "privatliv"
  >("overblik");
  const [selectedChild, setSelectedChild] = useState("ALL");
  const [syncing, setSyncing] = useState(false);
  const [syncStep, setSyncStep] = useState<1 | 2 | 3 | null>(null);
  const [syncStatusText, setSyncStatusText] = useState<string | null>(null);
  const [aulaOverlapStatus, setAulaOverlapStatus] =
    useState<AulaBindOverlapStatus | null>(() => readStoredAulaOverlapStatus());
  const [directSourceView, setDirectSourceView] =
    useState<SourceMessageView | null>(null);
  const [copiedBox, setCopiedBox] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const slipIntake = useSlipIntake({
    bridge: nativeBridge,
    getState: () => stateRef.current,
    todayIso,
    isEntitled: () => acct.isEntitled,
    isDemoPreview: () => acct.demoPreview,
    requireEntitlement: () => requireEntitlement(),
    applyState: (next) => applyState(next),
    setBannerError,
    onConfirmed: () => setTab("overblik"),
  });
  const [needsReauth, setNeedsReauth] = useState(
    () => state.mode === "live" && !state.session.connected,
  );
  const [loginSuccessNotice, setLoginSuccessNotice] = useState<string | null>(
    null,
  );
  const [isDark, setIsDark] = useState(() =>
    typeof document !== "undefined"
      ? document.documentElement.classList.contains("dark")
      : false,
  );
  const [manualTomorrow, setManualTomorrow] = useState<boolean | null>(null);

  const autoFlip = resolveTopHeaderDayFlip({
    presence: state.presence,
    eveningWindowEnabled: state.eveningWindowEnabled,
  });
  const showTomorrow = manualTomorrow ?? autoFlip.showTomorrow;

  function applyState(
    next: TaskeroAppState | ((prev: TaskeroAppState) => TaskeroAppState),
  ) {
    if (typeof next !== "function") stateRef.current = next;
    setState((prev) => {
      const resolved = typeof next === "function" ? next(prev) : next;
      stateRef.current = resolved;
      return resolved;
    });
  }

  function updateState(updater: (prev: TaskeroAppState) => TaskeroAppState) {
    applyState((prev) => {
      const next = updater(prev);
      savePersistedState(next);
      return next;
    });
  }

  const nf = useNoiseAndFeedback({
    bridge: nativeBridge,
    state,
    applyState,
    updateState,
    account: acct.account,
    demoPreview: acct.demoPreview,
    accountToken: acct.account?.token ?? null,
    todayIso,
    setBannerError,
    onRefreshAccount: acct.refresh,
  });
  const sm = useSourceMessage({
    state,
    selectedChild,
    setSelectedChild,
    setTab,
    updateState,
  });
  const manual = useManualReminders({
    bridge: nativeBridge,
    getState: () => stateRef.current,
    todayIso,
  });

  const mergeNativeCheckedIds = () =>
    consumeAndMergeNativeCheckedIds(nativeBridge, updateState);

  function requireEntitlement(): boolean {
    if (acct.isEntitled) return true;
    acct.setDemoPreview(false);
    setBannerError(
      "Log ind med en aktiv Taskero-konto for at bruge live Aula, seddel-skanning og kalendersynk.",
    );
    return false;
  }

  async function withForegroundSync<T>(fn: () => Promise<T>): Promise<T> {
    await nativeBridge.setForegroundSyncActive?.(true);
    setSyncing(true);
    setSyncStep(1);
    setSyncStatusText(null);
    try {
      return await fn();
    } finally {
      setSyncing(false);
      setSyncStep(null);
      setSyncStatusText(null);
      void nativeBridge.setForegroundSyncActive?.(false);
    }
  }

  async function runSyncWithState(
    automatic?: boolean,
  ): Promise<TaskeroAppState> {
    const liveTodayIso = todayInCopenhagen();
    const syncStartSnapshot = stateRef.current;
    const syncedNext = await syncLiveAula(
      syncStartSnapshot,
      nativeBridge,
      liveTodayIso,
      {
        skipPersist: true,
        account: acct.account,
        onProgress: (step, label) => {
          setSyncStep(step);
          setSyncStatusText(label);
        },
        onStatusNote: (msg) => setSyncStatusText(msg),
        onOverlapStatus: (st) => setAulaOverlapStatus(st),
      },
    );
    const immediateMerged = mergeSyncedStatePreservingUserMutations(
      stateRef.current,
      syncedNext,
      syncStartSnapshot,
    );
    applyState((latestPrev) =>
      applyMergedSyncResult({
        latestState: latestPrev,
        syncedNext,
        syncStartSnapshot,
        bridge: nativeBridge,
        todayIso: liveTodayIso,
      }),
    );
    setNeedsReauth(false);
    if (
      shouldOpenBetaWelcomeAfterSync({
        account: acct.account,
        demoPreview: acct.demoPreview,
        automatic,
      })
    ) {
      nf.openBetaWelcome();
    }
    return immediateMerged;
  }

  async function handleSyncNow(opts?: {
    automatic?: boolean;
  }): Promise<boolean> {
    void holdsport.syncNow(Boolean(opts?.automatic));
    const okToSync = await runSyncPreChecks({
      acct,
      bridge: nativeBridge,
      isLiveMode: stateRef.current.mode === "live",
      requireEntitlement,
      setBannerError,
      setNeedsReauth,
      setTab,
      updateState,
      missingSessionMsg:
        "Log ind i Aula med MitID under 'Indstillinger' for at hente dine egne data.",
    });
    if (!okToSync) return false;
    try {
      await withForegroundSync(() => runSyncWithState(opts?.automatic));
      return true;
    } catch (err) {
      await handleAulaSyncFailure({
        err,
        bridge: nativeBridge,
        isLiveMode: stateRef.current.mode === "live",
        todayIso: todayInCopenhagen(),
        setNeedsReauth,
        setBannerError,
        updateState,
      });
      return false;
    }
  }

  const syncNowRef = useRef(handleSyncNow);
  syncNowRef.current = handleSyncNow;
  const schemaResyncDoneRef = useRef(false);

  useAutoAndBackgroundSync({
    bridge: nativeBridge,
    state,
    setState: applyState,
    updateState,
    isEntitled: acct.isEntitled,
    syncing,
    needsReauth,
    setNeedsReauth,
    onAutoSync: () => syncNowRef.current({ automatic: true }),
    onMergeChecked: mergeNativeCheckedIds,
    onIncomingShare: slipIntake.handleIncomingShare,
  });

  useEffect(() => {
    if (
      schemaResyncDoneRef.current ||
      !acct.isEntitled ||
      !state.session.connected
    ) {
      return;
    }
    if (consumePendingSchemaResync()) {
      schemaResyncDoneRef.current = true;
      void syncNowRef.current({ automatic: true });
    }
  }, [acct.isEntitled, state.session.connected]);

  useEffect(() => {
    void nativeBridge.setSystemBarTheme(isDark);
  }, [isDark]);

  useEffect(() => {
    setAulaClearCacheContext({
      sessionConnected: state.session.connected && !needsReauth,
      reconnectMitId: () => void handleLoginMitId("oauth"),
    });
    return () => setAulaClearCacheContext(null);
  }, [state.session.connected, needsReauth]);

  const handleLoginMitId = (authMode: StartLoginMode = "oauth") =>
    runLoginMitIdFlow({
      authMode,
      bridge: nativeBridge,
      todayIso,
      isLiveMode: () => stateRef.current.mode === "live",
      requireEntitlement,
      withForegroundSync,
      runSyncWithState,
      setNeedsReauth,
      setBannerError,
      setTab,
      setLoginSuccessNotice,
      updateState,
    });

  const resetHandlers = createSessionResetHandlers({
    bridge: nativeBridge,
    todayIso,
    logoutAccount: acct.logout,
    clearOverlap: () => setAulaOverlapStatus(null),
    setNeedsReauth,
    setLoginSuccessNotice,
    setBannerError,
    applyState,
  });

  return {
    acct,
    holdsport,
    todayIso,
    state,
    setState: applyState,
    updateState,
    tab,
    setTab,
    selectedChild,
    setSelectedChild,
    syncing,
    syncStep,
    syncStatusText,
    aulaOverlapStatus,
    copiedBox,
    manual,
    ...slipIntake,
    bannerError,
    setBannerError,
    needsReauth,
    loginSuccessNotice,
    dismissLoginSuccess: () => setLoginSuccessNotice(null),
    isDark,
    showTomorrow,
    flipReason: autoFlip.reason,
    ...nf,
    ...sm,
    ...buildSourceOverlayHandlers({
      stateRef,
      selectedChild,
      sm,
      directSourceView,
      setDirectSourceView,
    }),
    toggleTomorrow: () =>
      setManualTomorrow((v) => !(v ?? autoFlip.showTomorrow)),
    handleSyncNow,
    handleToggleChecked: (id: string) =>
      toggleCheckedActionAndSync({
        id,
        bridge: nativeBridge,
        todayIso,
        updateState,
      }),
    handleCopyMobilePay: (box: string) => copyMobilePayBox(box, setCopiedBox),
    handleLoginMitId,
    ...resetHandlers,
    handleClearCacheAndReload: (clearManualSlips: boolean) =>
      executeClearCacheAndReload({
        bridge: nativeBridge,
        prevState: stateRef.current,
        clearManualSlips,
        todayIso,
        applyState,
        onReloadSync: () => syncNowRef.current().then(() => undefined),
      }),
    handleSyncCalendarNow: async () => {
      if (!requireEntitlement()) return;
      await performSyncCalendarNow({
        bridge: nativeBridge,
        state: stateRef.current,
        holdsportState: holdsport.state,
        updateState,
      });
    },
    handleToggleTheme: () =>
      toggleUiThemeWithBridge(isDark, setIsDark, nativeBridge),
    getVisibleActionsCount: () =>
      filterActionsWithNoiseProfile(state.actions, state.noiseProfile).visible
        .length,
  };
}
