import { isAulaAuthExpiredError } from "./aula/aula-api.ts";
import {
  mergeSyncedStatePreservingUserMutations,
  savePersistedState,
  syncWidgetAndNotifications,
} from "./aula/sync-engine.ts";
import { AulaGuardianMismatchError } from "./auth/aula-bind-client.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import type { StartLoginMode, TaskeroAppState } from "./types.ts";
import {
  isAccountEntitled,
  type TaskeroAccountController,
} from "./useTaskeroAccount.ts";

export const GUARDIAN_MISMATCH_GUIDANCE =
  "Denne Taskero-konto er låst til en anden MitID-værge. Log ud af Taskero-konto og brug din egen gratis partner-invitation på taskero.dk (eller log ind i Aula med det oprindelige MitID).";

export async function handleAulaSyncFailure(params: {
  err: unknown;
  bridge: TaskeroBridge;
  isLiveMode: boolean;
  todayIso: string;
  setNeedsReauth: (v: boolean) => void;
  setBannerError: (msg: string | null) => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
}): Promise<{ isGuardianMismatch: boolean; isAuthExpired: boolean }> {
  const { err, bridge, isLiveMode, todayIso } = params;
  if (err instanceof AulaGuardianMismatchError) {
    if (!isLiveMode) {
      await bridge.logoutAulaAndWipeSession().catch(() => undefined);
    }
    params.setNeedsReauth(false);
    params.setBannerError(GUARDIAN_MISMATCH_GUIDANCE);
    params.updateState((prev) => ({
      ...prev,
      session: !isLiveMode
        ? { ...prev.session, connected: false }
        : prev.session,
      diagnostics: {
        ...prev.diagnostics,
        lastError: GUARDIAN_MISMATCH_GUIDANCE,
        logLines: [
          `[${todayIso}] Fejl: MitID-værge matcher ikke Taskero-konto`,
          ...prev.diagnostics.logLines,
        ].slice(0, 20),
      },
    }));
    return { isGuardianMismatch: true, isAuthExpired: false };
  }

  const msg = err instanceof Error ? err.message : String(err);
  const expired = isAulaAuthExpiredError(err);
  if (expired) {
    params.setNeedsReauth(true);
    params.setBannerError(null);
  } else {
    params.setBannerError(msg);
  }
  params.updateState((prev) => ({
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
  return { isGuardianMismatch: false, isAuthExpired: expired };
}

export async function runSyncPreChecks(params: {
  acct: TaskeroAccountController;
  bridge: TaskeroBridge;
  isLiveMode: boolean;
  requireEntitlement: () => boolean;
  setBannerError: (msg: string | null) => void;
  setNeedsReauth: (v: boolean) => void;
  setTab: (tab: "overblik" | "aula" | "kalender" | "privatliv") => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
  missingSessionMsg: string;
}): Promise<boolean> {
  params.setBannerError(null);
  if (!params.requireEntitlement()) return false;
  if (
    params.acct.account &&
    Date.now() - params.acct.account.checkedAtMs > 300_000
  ) {
    const refreshed = await params.acct.refresh();
    if (!isAccountEntitled(refreshed)) {
      params.acct.setDemoPreview(false);
      params.setBannerError(
        "Din prøveadgang er udløbet. Forny på taskero.dk for at synkronisere.",
      );
      return false;
    }
  }
  const session = await params.bridge.getAulaSessionStatus();
  if (!session.connected) {
    if (params.isLiveMode) {
      params.setNeedsReauth(true);
      params.setBannerError(null);
      params.updateState((prev) => ({ ...prev, session }));
    } else {
      params.setTab("privatliv");
      params.setBannerError(params.missingSessionMsg);
    }
    return false;
  }
  return true;
}

export async function runLoginMitIdFlow(params: {
  authMode: StartLoginMode;
  bridge: TaskeroBridge;
  todayIso: string;
  isLiveMode: () => boolean;
  requireEntitlement: () => boolean;
  withForegroundSync: <T>(fn: () => Promise<T>) => Promise<T>;
  runSyncWithState: () => Promise<TaskeroAppState>;
  setNeedsReauth: (v: boolean) => void;
  setBannerError: (msg: string | null) => void;
  setTab: (tab: "overblik" | "aula" | "kalender" | "privatliv") => void;
  setLoginSuccessNotice: (msg: string | null) => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
}): Promise<void> {
  if (!params.requireEntitlement()) return;
  const res = await params.bridge.startAulaMitIdLogin(params.authMode);
  if (!res.ok) throw new Error(res.error ?? "MitID-login blev annulleret");
  params.setNeedsReauth(false);
  params.setBannerError(null);
  params.setTab("overblik");
  try {
    const next = await params.withForegroundSync(params.runSyncWithState);
    const kidCount = next.children.length;
    params.setLoginSuccessNotice(
      `MitID-login gennemført - Aula forbundet (${kidCount} ${kidCount === 1 ? "barn" : "børn"} synkroniseret)`,
    );
    setTimeout(() => params.setLoginSuccessNotice(null), 7000);
  } catch (err) {
    const failure = await handleAulaSyncFailure({
      err,
      bridge: params.bridge,
      isLiveMode: params.isLiveMode(),
      todayIso: params.todayIso,
      setNeedsReauth: params.setNeedsReauth,
      setBannerError: params.setBannerError,
      updateState: params.updateState,
    });
    if (failure.isGuardianMismatch) return;
    throw err;
  }
}

export function applyMergedSyncResult(params: {
  latestState: TaskeroAppState;
  syncedNext: TaskeroAppState;
  syncStartSnapshot: TaskeroAppState;
  bridge: TaskeroBridge;
  todayIso: string;
}): TaskeroAppState {
  const merged = mergeSyncedStatePreservingUserMutations(
    params.latestState,
    params.syncedNext,
    params.syncStartSnapshot,
  );
  savePersistedState(merged);
  if (
    merged.checkedActionIds.join(",") !==
      params.syncedNext.checkedActionIds.join(",") ||
    merged.manualActions.length !== params.syncedNext.manualActions.length
  ) {
    void syncWidgetAndNotifications(
      merged,
      params.bridge,
      params.todayIso,
      false,
    );
  }
  return merged;
}
