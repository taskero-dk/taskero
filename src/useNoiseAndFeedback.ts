import type { ExtractedAction } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import { dispatchMissedActionSubmission } from "./aula/missed-action-helper.ts";
import {
  clearNoiseProfile,
  recordNoiseFlag,
  removeLearnedNoiseRule,
  undoNoiseFlag,
} from "./aula/noise-learning.ts";
import { syncWidgetAndNotifications } from "./aula/sync-helpers.ts";
import {
  readAutoShareNoisePref,
  writeAutoShareNoisePref,
} from "./auth/beta-report-telemetry.ts";
import { setBetaWelcomeActive } from "./beta-welcome-gate.ts";
import type { TaskeroBetaPromptBridge } from "./bridge/native-bridge.ts";
import {
  markBetaWelcomeSeen,
  shouldAutoShowBetaWelcome,
} from "./components/BetaWelcomeModal.tsx";
import { REMOVE_NOISE_RULE_EVENT } from "./components/OverblikSuppressedAndMenus.tsx";
import { registerLiveBackupHooks } from "./local-backup-helper.ts";
import {
  buildFeedbackTargetGetters,
  dispatchQuickActionFlag,
  sendBetaBundleReport,
} from "./noise-feedback-reports.ts";
import type {
  BetaReportTarget,
  TaskeroAccountState,
  TaskeroAppState,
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
  const [reportTarget, setReportTargetState] =
    useState<BetaReportTarget | null>(null);
  const reportTargetRef = useRef<BetaReportTarget | null>(null);
  reportTargetRef.current = reportTarget;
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
  const pendingModalToastRef = useRef<NoiseToastInfo | null>(null);
  const lastNoiseRef = useRef<{
    action: ExtractedAction;
    learnedRuleLabel: string | null;
    nextProfile: NonNullable<TaskeroAppState["noiseProfile"]>;
    sharedToBeta: boolean;
  } | null>(null);
  const autoWelcomeEmailRef = useRef<string | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;
  const updateStateRef = useRef(updateState);
  updateStateRef.current = updateState;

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

  useEffect(() => {
    setBetaWelcomeActive(betaWelcomeOpen);
    return () => setBetaWelcomeActive(false);
  }, [betaWelcomeOpen]);

  useEffect(() => {
    return registerLiveBackupHooks({
      getState: () => stateRef.current,
      updateState: (updater) => updateStateRef.current(updater),
      setAutoShareNoise: (next) => {
        autoShareNoiseRef.current = next;
        setAutoShareNoiseState(next);
      },
    });
  }, []);

  function showToast(info: NoiseToastInfo) {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setNoiseToast(info);
    toastTimerRef.current = setTimeout(() => setNoiseToast(null), 6500);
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

  const removeRuleRef = useRef<(ruleId: string) => void>(() => undefined);
  removeRuleRef.current = (ruleId: string) => {
    updateNoiseProfile((prev) => removeLearnedNoiseRule(prev, ruleId));
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onRemoveRule = (evt: Event) => {
      const ruleId = (evt as CustomEvent<unknown>).detail;
      if (typeof ruleId === "string" && ruleId) removeRuleRef.current(ruleId);
    };
    window.addEventListener?.(REMOVE_NOISE_RULE_EVENT, onRemoveRule);
    return () =>
      window.removeEventListener?.(REMOVE_NOISE_RULE_EVENT, onRemoveRule);
  }, []);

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

  function setReportTarget(target: BetaReportTarget | null) {
    setReportTargetState(target);
    if (!target && pendingModalToastRef.current) {
      const queued = pendingModalToastRef.current;
      pendingModalToastRef.current = null;
      showToast(queued);
    }
  }

  const submitQuickFlagAndRecord = (
    action: ExtractedAction,
    reasonCode: "noise" | "wrong_child",
    reportState: TaskeroAppState,
    silentError = false,
  ) =>
    dispatchQuickActionFlag({
      bridge,
      accountToken,
      quickFlaggedIds,
      action,
      reasonCode,
      reportState,
      excludePrivateThreads,
      silentError,
      setBannerError,
      markQuickFlagged: (id) =>
        setQuickFlaggedIds((prev) =>
          prev.includes(id) ? prev : [...prev, id],
        ),
    });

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
      sharedToBeta: false,
    };
    showToast({
      actionId: action.id,
      title: action.title,
      learnedRuleLabel,
      sharedToBeta: false,
    });
    if (canAutoShare) {
      const ok = await submitQuickFlagAndRecord(
        action,
        "noise",
        { ...state, noiseProfile: nextProfile },
        false,
      );
      if (ok) {
        if (lastNoiseRef.current?.action.id === action.id) {
          lastNoiseRef.current.sharedToBeta = true;
        }
        setNoiseToast((prev) =>
          prev && prev.actionId === action.id
            ? { ...prev, sharedToBeta: true }
            : prev,
        );
      }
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
    if (pendingModalToastRef.current?.actionId === actionId) {
      pendingModalToastRef.current = null;
    }
    if (lastNoiseRef.current?.action.id === actionId) {
      lastNoiseRef.current = null;
    }
    updateNoiseProfile((prev) => undoNoiseFlag(prev, actionId));
  }

  const handleRemoveNoiseRule = (ruleId: string) =>
    updateNoiseProfile((prev) => removeLearnedNoiseRule(prev, ruleId));

  function handleResetNoiseFilter() {
    setNoiseToast(null);
    pendingModalToastRef.current = null;
    lastNoiseRef.current = null;
    updateNoiseProfile(() => clearNoiseProfile());
  }

  async function handleSubmitMissedAction(
    submission: Parameters<
      typeof dispatchMissedActionSubmission
    >[0]["submission"],
  ) {
    const res = await dispatchMissedActionSubmission({
      bridge,
      state,
      todayIso,
      accountToken,
      demoPreview,
      applyState,
      updateState,
      submission,
    });
    if (res.ok && submission.sendToBeta !== false && accountToken) {
      void onRefreshAccount?.();
    }
    return res;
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
      const toastInfo: NoiseToastInfo = {
        actionId: action.id,
        title: action.title,
        learnedRuleLabel,
        sharedToBeta: true,
      };
      if (reportTargetRef.current) pendingModalToastRef.current = toastInfo;
      showToast(toastInfo);
    },
    handleSendBenchmarkBundle: (
      anonymize: boolean,
      excludePrivate = excludePrivateThreads,
      note?: string,
    ) =>
      sendBetaBundleReport({
        bridge,
        state,
        todayIso,
        accountToken,
        anonymize,
        reasonCode: "benchmark_capture",
        excludePrivate,
        note,
        onRefreshAccount,
      }),
    handleSendWeeklyPioneerFeedback: (
      _anonymize: boolean,
      note?: string,
      _excludePrivate = true,
    ) =>
      sendBetaBundleReport({
        bridge,
        state,
        todayIso,
        accountToken,
        anonymize: true,
        reasonCode: "weekly_pioneer_feedback",
        excludePrivate: true,
        note,
        onRefreshAccount,
      }),
    ...buildFeedbackTargetGetters({
      state,
      bridge,
      excludePrivateThreads,
      setReportTarget,
    }),
  };
}
