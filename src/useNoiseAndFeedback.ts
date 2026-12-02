import type { ExtractedAction } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  type buildMissedActionSubmission,
  dispatchMissedActionSubmission,
} from "./aula/missed-action-helper.ts";
import {
  clearNoiseProfile,
  recordNoiseFlag,
  removeLearnedNoiseRule,
  undoNoiseFlag,
} from "./aula/noise-learning.ts";
import { syncWidgetAndNotifications } from "./aula/sync-helpers.ts";
import type { BetaReportReasonCode } from "./aula/telemetry-types.ts";
import {
  buildBenchmarkBundlePayloadAsync,
  sanitizeSyncSnapshotItemData,
} from "./auth/benchmark-bundle.ts";
import {
  APP_VERSION,
  buildActionReportTarget,
  buildPostReportTarget,
  buildSyncSnapshotTarget,
  buildThreadReportTarget,
  buildUgeplanReportTarget,
  submitBetaFeedback,
  submitQuickActionFlag,
} from "./auth/beta-feedback-api.ts";
import {
  readAutoShareNoisePref,
  writeAutoShareNoisePref,
} from "./auth/beta-report-telemetry.ts";
import {
  recordBetaFeedbackSubmittedSafe,
  type TaskeroBetaPromptBridge,
} from "./bridge/native-bridge.ts";
import {
  markBetaWelcomeSeen,
  shouldAutoShowBetaWelcome,
} from "./components/BetaWelcomeModal.tsx";
import type {
  AulaPostItem,
  AulaThreadItem,
  BetaReportTarget,
  TaskeroAccountState,
  TaskeroAppState,
  UgeplanDocument,
} from "./types.ts";

export interface NoiseToastInfo {
  actionId: string;
  title: string;
  learnedRuleLabel: string | null;
  sharedToBeta?: boolean;
}

export function useNoiseAndFeedback({
  bridge,
  state,
  applyState,
  updateState,
  account = null,
  demoPreview = false,
  accountToken,
  todayIso,
  setBannerError,
  onRefreshAccount,
}: {
  bridge: TaskeroBetaPromptBridge;
  state: TaskeroAppState;
  applyState?: (next: TaskeroAppState) => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
  account?: TaskeroAccountState | null;
  demoPreview?: boolean;
  accountToken: string | null;
  todayIso: string;
  setBannerError: (msg: string | null) => void;
  onRefreshAccount?: () => Promise<unknown>;
}) {
  const [reportTarget, setReportTarget] = useState<BetaReportTarget | null>(
    null,
  );
  const [missedModalOpen, setMissedModalOpen] = useState(false);
  const [betaWelcomeOpen, setBetaWelcomeOpen] = useState(false);
  const [excludePrivateThreads, setExcludePrivateThreads] = useState(true);
  const [autoShareNoise, setAutoShareNoiseState] = useState(() =>
    readAutoShareNoisePref(),
  );
  const autoShareNoiseRef = useRef(autoShareNoise);
  autoShareNoiseRef.current = autoShareNoise;
  const [quickFlaggedIds, setQuickFlaggedIds] = useState<string[]>([]);
  const [noiseToast, setNoiseToast] = useState<NoiseToastInfo | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastNoiseRef = useRef<{
    action: ExtractedAction;
    learnedRuleLabel: string | null;
    nextProfile: NonNullable<TaskeroAppState["noiseProfile"]>;
    sharedToBeta: boolean;
  } | null>(null);
  const autoWelcomeEmailRef = useRef<string | null>(null);

  useEffect(() => {
    if (!account || demoPreview) {
      setBetaWelcomeOpen(false);
      return;
    }
    if (autoWelcomeEmailRef.current === account.email) return;
    if (shouldAutoShowBetaWelcome(account, demoPreview)) {
      autoWelcomeEmailRef.current = account.email;
      setBetaWelcomeOpen(true);
    }
  }, [account, demoPreview]);

  function showToast(info: NoiseToastInfo) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setNoiseToast(info);
    toastTimerRef.current = setTimeout(() => {
      setNoiseToast(null);
    }, 6500);
  }

  function updateNoiseProfile(
    updater: (
      prev: TaskeroAppState["noiseProfile"],
    ) => NonNullable<TaskeroAppState["noiseProfile"]>,
  ) {
    updateState((prev) => {
      const next: TaskeroAppState = {
        ...prev,
        noiseProfile: updater(prev.noiseProfile),
      };
      void syncWidgetAndNotifications(next, bridge, todayIso, false);
      return next;
    });
  }

  function applyLocalNoiseMark(action: ExtractedAction) {
    const nowIso = new Date().toISOString();
    const immediate = recordNoiseFlag(state.noiseProfile, action, nowIso);
    const learnedRuleLabel =
      immediate.promotedRule?.label ?? immediate.reinforcedRule?.label ?? null;
    updateNoiseProfile(
      (prev) => recordNoiseFlag(prev, action, nowIso).nextProfile,
    );
    return { learnedRuleLabel, nextProfile: immediate.nextProfile };
  }

  function setAutoShareNoise(next: boolean) {
    autoShareNoiseRef.current = next;
    setAutoShareNoiseState(next);
    writeAutoShareNoisePref(next);
  }

  async function submitQuickFlagAndRecord(
    action: ExtractedAction,
    reasonCode: "noise" | "wrong_child",
    reportState: TaskeroAppState,
    silentError = false,
  ): Promise<boolean> {
    if (!accountToken) {
      if (!silentError) {
        setBannerError("Log ind med din Taskero-konto for at sende feedback.");
      }
      return false;
    }
    if (quickFlaggedIds.includes(action.id)) return true;
    const res = await submitQuickActionFlag({
      bridge,
      token: accountToken,
      state: reportState,
      action,
      reasonCode,
      anonymize: true,
      excludePrivateThreads,
    });
    if (res.ok) {
      setQuickFlaggedIds((prev) =>
        prev.includes(action.id) ? prev : [...prev, action.id],
      );
      return true;
    }
    if (!silentError) {
      setBannerError(res.error ?? "Kunne ikke sende hurtig-rapport.");
    }
    return false;
  }

  async function handleQuickFlagAction(
    action: ExtractedAction,
    reasonCode: "noise" | "wrong_child",
  ) {
    if (reasonCode !== "noise") {
      await submitQuickFlagAndRecord(action, reasonCode, state);
      return;
    }
    const { learnedRuleLabel, nextProfile } = applyLocalNoiseMark(action);
    const canAutoShare =
      autoShareNoiseRef.current &&
      Boolean(accountToken) &&
      !quickFlaggedIds.includes(action.id);
    lastNoiseRef.current = {
      action,
      learnedRuleLabel,
      nextProfile,
      sharedToBeta: canAutoShare,
    };
    showToast({
      actionId: action.id,
      title: action.title,
      learnedRuleLabel,
      sharedToBeta: canAutoShare,
    });
    if (canAutoShare) {
      void submitQuickFlagAndRecord(
        action,
        "noise",
        { ...state, noiseProfile: nextProfile },
        true,
      );
    }
  }

  async function handleShareLastNoise(): Promise<boolean> {
    const target = lastNoiseRef.current;
    if (!target || target.sharedToBeta) return false;
    const ok = await submitQuickFlagAndRecord(target.action, "noise", {
      ...state,
      noiseProfile: target.nextProfile,
    });
    if (!ok) return false;
    target.sharedToBeta = true;
    showToast({
      actionId: target.action.id,
      title: target.action.title,
      learnedRuleLabel: target.learnedRuleLabel,
      sharedToBeta: true,
    });
    return true;
  }

  function handleRestoreSuppressed(actionId: string) {
    if (noiseToast?.actionId === actionId) setNoiseToast(null);
    if (lastNoiseRef.current?.action.id === actionId)
      lastNoiseRef.current = null;
    updateNoiseProfile((prev) => undoNoiseFlag(prev, actionId));
  }

  function handleRemoveNoiseRule(ruleId: string) {
    updateNoiseProfile((prev) => removeLearnedNoiseRule(prev, ruleId));
  }

  function handleResetNoiseFilter() {
    setNoiseToast(null);
    lastNoiseRef.current = null;
    updateNoiseProfile(() => clearNoiseProfile());
  }

  async function sendBundleReport(
    anonymize: boolean,
    reasonCode: "benchmark_capture" | "weekly_pioneer_feedback",
    excludePrivate: boolean,
    note?: string,
  ) {
    if (!accountToken) {
      const msg =
        reasonCode === "weekly_pioneer_feedback"
          ? "Log ind med din Taskero-konto for at sende beta-feedback."
          : "Log ind med din Taskero-konto for at sende benchmark-pakke.";
      return { ok: false, error: msg };
    }
    const trimmedNote = note?.trim().slice(0, 240) || undefined;
    const payload = await buildBenchmarkBundlePayloadAsync({
      state,
      bridge,
      todayIso,
      anonymize,
      excludePrivateThreads: excludePrivate,
      note: trimmedNote,
    });
    const itemData = payload.itemData as { userNote?: string } | undefined;
    const safeNote = trimmedNote ? (itemData?.userNote ?? trimmedNote) : "";
    const noteParts = [
      `anonymized=${anonymize}`,
      `excludePrivateThreads=${excludePrivate}`,
      ...(safeNote ? [safeNote] : []),
    ];
    const res = await submitBetaFeedback(bridge, accountToken, {
      appVersion: APP_VERSION,
      itemKind: "sync_snapshot",
      reasonCode,
      assignedChild: null,
      expectedChild: null,
      note: noteParts.join(" | "),
      payload,
    });
    if (res.ok) {
      await recordBetaFeedbackSubmittedSafe(bridge);
      void onRefreshAccount?.();
    }
    return res;
  }

  function handleSubmitMissedAction(
    submission: ReturnType<typeof buildMissedActionSubmission>,
  ) {
    return dispatchMissedActionSubmission({
      bridge,
      state,
      todayIso,
      accountToken,
      demoPreview,
      applyState,
      updateState,
      submission,
    });
  }

  return {
    reportTarget,
    setReportTarget,
    missedModalOpen,
    setMissedModalOpen,
    betaWelcomeOpen,
    openBetaWelcome: () => setBetaWelcomeOpen(true),
    dismissBetaWelcome: () => {
      if (account?.email) markBetaWelcomeSeen(account.email);
      setBetaWelcomeOpen(false);
    },
    handleSubmitMissedAction,
    excludePrivateThreads,
    setExcludePrivateThreads,
    autoShareNoise,
    setAutoShareNoise,
    handleShareLastNoise,
    quickFlaggedIds,
    noiseToast,
    dismissNoiseToast: () => setNoiseToast(null),
    handleQuickFlagAction,
    handleUndoLastNoise: () => {
      if (noiseToast) handleRestoreSuppressed(noiseToast.actionId);
    },
    handleRestoreSuppressed,
    handleRemoveNoiseRule,
    handleResetNoiseFilter,
    applyNoiseFromModal: (target: BetaReportTarget) => {
      if (target.itemKind !== "action") return;
      const id = String(target.itemData.id ?? "");
      const action = state.actions.find((a) => a.id === id);
      if (!action) return;
      const { learnedRuleLabel } = applyLocalNoiseMark(action);
      lastNoiseRef.current = null;
      showToast({
        actionId: action.id,
        title: action.title,
        learnedRuleLabel,
        sharedToBeta: true,
      });
    },
    handleSendBenchmarkBundle: (
      anonymize: boolean,
      excludePrivate = excludePrivateThreads,
      note?: string,
    ) => sendBundleReport(anonymize, "benchmark_capture", excludePrivate, note),
    handleSendWeeklyPioneerFeedback: (
      _anonymize: boolean,
      note?: string,
      _excludePrivate = true,
    ) => sendBundleReport(true, "weekly_pioneer_feedback", true, note),
    openActionReport: (
      a: ExtractedAction,
      initialReasonCode?: BetaReportReasonCode,
    ) =>
      setReportTarget(
        buildActionReportTarget(state, a, { bridge, initialReasonCode }),
      ),
    openThreadReport: (th: AulaThreadItem) =>
      setReportTarget(buildThreadReportTarget(th, { state, bridge })),
    openPostReport: (p: AulaPostItem) =>
      setReportTarget(buildPostReportTarget(p, { state, bridge })),
    openUgeplanReport: (d: UgeplanDocument) =>
      setReportTarget(buildUgeplanReportTarget(d, { state, bridge })),
    openSyncReport: (excludePrivate = excludePrivateThreads) => {
      const target = buildSyncSnapshotTarget(state, { bridge });
      setReportTarget({
        ...target,
        itemData: sanitizeSyncSnapshotItemData(target.itemData, excludePrivate),
      });
    },
  };
}
