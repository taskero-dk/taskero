import { shouldFlipToTomorrow } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import { isAulaAuthExpiredError } from "./aula/aula-api.ts";
import { executeClearCacheAndReload } from "./aula/clear-cache-helper.ts";
import { buildDemoState } from "./aula/demo-fixtures.ts";
import { filterActionsWithNoiseProfile } from "./aula/noise-learning.ts";
import {
  applyUiThemePreference,
  buildCalendarEventsFromState,
  consumePendingSchemaResync,
  loadPersistedState,
  mergeSyncedStatePreservingUserMutations,
  savePersistedState,
  syncLiveAula,
  syncWidgetAndNotifications,
  todayInCopenhagen,
} from "./aula/sync-engine.ts";
import { nativeBridge } from "./bridge/native-bridge.ts";
import { shouldOpenBetaWelcomeAfterSync } from "./components/BetaWelcomeModal.tsx";
import type { StartLoginMode, TaskeroAppState } from "./types.ts";
import { useAutoAndBackgroundSync } from "./useAutoAndBackgroundSync.ts";
import { useNoiseAndFeedback } from "./useNoiseAndFeedback.ts";
import { useSlipIntake } from "./useSlipIntake.ts";
import { useSourceMessage } from "./useSourceMessage.ts";
import { isAccountEntitled, useTaskeroAccount } from "./useTaskeroAccount.ts";

export function useTaskeroController() {
  const acct = useTaskeroAccount(nativeBridge);
  const todayIso = todayInCopenhagen();
  const [state, setState] = useState<TaskeroAppState>(() =>
    loadPersistedState(),
  );
  const stateRef = useRef(state);
  stateRef.current = state;
  const [tab, setTab] = useState<
    "overblik" | "aula" | "kalender" | "privatliv"
  >("overblik");
  const [selectedChild, setSelectedChild] = useState("ALL");
  const [syncing, setSyncing] = useState(false);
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

  const anyPickedUp = state.presence.some((p) => p.isPickedUp);
  const autoFlip = shouldFlipToTomorrow({
    presenceState: anyPickedUp ? "hentet" : "til_stede",
    isEveningWindow: state.eveningWindowEnabled && new Date().getHours() >= 16,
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

  async function mergeNativeCheckedIds() {
    const ids = await nativeBridge.consumeNativeCheckedIds();
    if (ids.length === 0) return;
    updateState((prev) => ({
      ...prev,
      checkedActionIds: [...new Set([...prev.checkedActionIds, ...ids])],
    }));
  }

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
    try {
      return await fn();
    } finally {
      setSyncing(false);
      void nativeBridge.setForegroundSyncActive?.(false);
    }
  }

  async function runSyncWithState(
    automatic?: boolean,
  ): Promise<TaskeroAppState> {
    const syncStartSnapshot = stateRef.current;
    const syncedNext = await syncLiveAula(
      syncStartSnapshot,
      nativeBridge,
      todayIso,
      {
        skipPersist: true,
        account: acct.account,
      },
    );
    const immediateMerged = mergeSyncedStatePreservingUserMutations(
      stateRef.current,
      syncedNext,
      syncStartSnapshot,
    );
    applyState((latestPrev) => {
      const merged = mergeSyncedStatePreservingUserMutations(
        latestPrev,
        syncedNext,
        syncStartSnapshot,
      );
      savePersistedState(merged);
      if (
        merged.checkedActionIds.join(",") !==
          syncedNext.checkedActionIds.join(",") ||
        merged.manualActions.length !== syncedNext.manualActions.length
      ) {
        void syncWidgetAndNotifications(merged, nativeBridge, todayIso, false);
      }
      return merged;
    });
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

  async function handleSyncNow(opts?: { automatic?: boolean }) {
    setBannerError(null);
    if (!requireEntitlement()) return;

    if (acct.account && Date.now() - acct.account.checkedAtMs > 300_000) {
      const refreshed = await acct.refresh();
      if (!isAccountEntitled(refreshed)) {
        acct.setDemoPreview(false);
        setBannerError(
          "Din prøveadgang er udløbet. Forny på taskero.dk for at synkronisere.",
        );
        return;
      }
    }

    const session = await nativeBridge.getAulaSessionStatus();
    if (!session.connected) {
      if (stateRef.current.mode === "live") {
        setNeedsReauth(true);
        updateState((prev) => ({ ...prev, session }));
        setBannerError("Aula-sessionen er udløbet — log ind med MitID igen.");
      } else {
        setTab("privatliv");
        setBannerError(
          "Log ind i Aula med MitID under 'Indstillinger' for at hente dine egne data.",
        );
      }
      return;
    }

    try {
      await withForegroundSync(() => runSyncWithState(opts?.automatic));
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const expired = isAulaAuthExpiredError(err);
      if (expired) setNeedsReauth(true);
      setBannerError(msg);
      updateState((prev) => ({
        ...prev,
        session: expired ? { ...prev.session, connected: false } : prev.session,
        diagnostics: {
          ...prev.diagnostics,
          lastError: msg,
          logLines: [
            `[${todayIso}] Fejl: ${msg}`,
            ...prev.diagnostics.logLines,
          ].slice(0, 20),
        },
      }));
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

  async function handleLoginMitId(authMode: StartLoginMode = "oauth") {
    if (!requireEntitlement()) return;
    const res = await nativeBridge.startAulaMitIdLogin(authMode);
    if (!res.ok) throw new Error(res.error ?? "MitID-login blev annulleret");
    setNeedsReauth(false);
    setBannerError(null);
    setTab("overblik");
    try {
      const next = await withForegroundSync(() => runSyncWithState());
      const kidCount = next.children.length;
      setLoginSuccessNotice(
        `MitID-login gennemført — Aula forbundet (${kidCount} ${kidCount === 1 ? "barn" : "børn"} synkroniseret)`,
      );
      setTimeout(() => setLoginSuccessNotice(null), 7000);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isAulaAuthExpiredError(err)) setNeedsReauth(true);
      setBannerError(msg);
      throw err;
    }
  }

  return {
    acct,
    todayIso,
    state,
    setState: applyState,
    updateState,
    tab,
    setTab,
    selectedChild,
    setSelectedChild,
    syncing,
    copiedBox,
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
    toggleTomorrow: () =>
      setManualTomorrow((v) => !(v ?? autoFlip.showTomorrow)),
    handleSyncNow,
    handleToggleChecked(id: string) {
      updateState((prev) => {
        const checkedActionIds = prev.checkedActionIds.includes(id)
          ? prev.checkedActionIds.filter((x) => x !== id)
          : [...prev.checkedActionIds, id];
        const next = { ...prev, checkedActionIds };
        void syncWidgetAndNotifications(next, nativeBridge, todayIso, false);
        return next;
      });
    },
    handleCopyMobilePay(box: string) {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        navigator.clipboard.writeText(box).catch(() => undefined);
      }
      setCopiedBox(box);
      setTimeout(() => setCopiedBox(null), 2000);
    },
    handleLoginMitId,
    async handleLogout() {
      await nativeBridge.logoutAulaAndWipeSession();
      setNeedsReauth(false);
      setLoginSuccessNotice(null);
      setBannerError(null);
      applyState((prev) => {
        const demo: TaskeroAppState = {
          ...buildDemoState(todayIso),
          noiseProfile: prev.noiseProfile,
        };
        savePersistedState(demo);
        return demo;
      });
    },
    async handleWipeAll() {
      await nativeBridge.logoutAulaAndWipeSession();
      await acct.logout();
      if (typeof localStorage !== "undefined") localStorage.clear();
      setNeedsReauth(false);
      setLoginSuccessNotice(null);
      applyState(buildDemoState(todayIso));
    },
    handleClearCacheAndReload: (clearManualSlips: boolean) =>
      executeClearCacheAndReload({
        bridge: nativeBridge,
        prevState: stateRef.current,
        clearManualSlips,
        todayIso,
        applyState,
        onReloadSync: () => syncNowRef.current(),
      }),
    async handleSyncCalendarNow() {
      if (!requireEntitlement()) return;
      const cur = stateRef.current;
      if (!cur.selectedCalendarId) return;
      const res = await nativeBridge.syncActionsToCalendar({
        calendarId: cur.selectedCalendarId,
        events: buildCalendarEventsFromState(cur),
      });
      updateState((prev) => ({
        ...prev,
        lastCalendarSyncResult: res.ok
          ? `Synkroniseret ${res.upserted} aftaler ✓`
          : (res.error ?? "Kalenderfejl"),
      }));
    },
    handleToggleTheme() {
      const next = !isDark;
      setIsDark(next);
      applyUiThemePreference(next);
      void nativeBridge.setSystemBarTheme(next);
    },
    getVisibleActionsCount: () =>
      filterActionsWithNoiseProfile(state.actions, state.noiseProfile).visible
        .length,
  };
}
