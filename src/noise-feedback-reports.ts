import type { ExtractedAction } from "skole-parser";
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
  recordBetaFeedbackSubmittedSafe,
  type TaskeroBetaPromptBridge,
} from "./bridge/native-bridge.ts";
import type {
  AulaPostItem,
  AulaThreadItem,
  BetaReportTarget,
  TaskeroAppState,
  UgeplanDocument,
} from "./types.ts";

export async function dispatchQuickActionFlag(params: {
  bridge: TaskeroBetaPromptBridge;
  accountToken: string | null;
  quickFlaggedIds: string[];
  action: ExtractedAction;
  reasonCode: "noise" | "wrong_child";
  reportState: TaskeroAppState;
  excludePrivateThreads: boolean;
  silentError: boolean;
  setBannerError: (msg: string | null) => void;
  markQuickFlagged: (actionId: string) => void;
}): Promise<boolean> {
  if (!params.accountToken) {
    if (!params.silentError) {
      params.setBannerError(
        "Log ind med din Taskero-konto for at sende feedback.",
      );
    }
    return false;
  }
  if (params.quickFlaggedIds.includes(params.action.id)) return true;
  const res = await submitQuickActionFlag({
    bridge: params.bridge,
    token: params.accountToken,
    state: params.reportState,
    action: params.action,
    reasonCode: params.reasonCode,
    anonymize: true,
    excludePrivateThreads: params.excludePrivateThreads,
  });
  if (res.ok) {
    params.markQuickFlagged(params.action.id);
    return true;
  }
  if (!params.silentError) {
    params.setBannerError(res.error ?? "Kunne ikke sende hurtig-rapport.");
  }
  return false;
}

export async function sendBetaBundleReport(params: {
  bridge: TaskeroBetaPromptBridge;
  state: TaskeroAppState;
  todayIso: string;
  accountToken: string | null;
  anonymize: boolean;
  reasonCode: "benchmark_capture" | "weekly_pioneer_feedback";
  excludePrivate: boolean;
  note?: string;
  onRefreshAccount?: () => Promise<unknown>;
}) {
  const { bridge, state, todayIso, accountToken, anonymize, reasonCode } =
    params;
  if (!accountToken) {
    const msg =
      reasonCode === "weekly_pioneer_feedback"
        ? "Log ind med din Taskero-konto for at sende beta-feedback."
        : "Log ind med din Taskero-konto for at sende benchmark-pakke.";
    return { ok: false, error: msg };
  }
  const trimmedNote = params.note?.trim().slice(0, 240) || undefined;
  const payload = await buildBenchmarkBundlePayloadAsync({
    state,
    bridge,
    todayIso,
    anonymize,
    excludePrivateThreads: params.excludePrivate,
    note: trimmedNote,
  });
  const itemData = payload.itemData as { userNote?: string } | undefined;
  const safeNote = trimmedNote ? (itemData?.userNote ?? trimmedNote) : "";
  const noteParts = [
    `anonymized=${anonymize}`,
    `excludePrivateThreads=${params.excludePrivate}`,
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
    void params.onRefreshAccount?.();
  }
  return res;
}

export function buildFeedbackTargetGetters(params: {
  state: TaskeroAppState;
  bridge: TaskeroBetaPromptBridge;
  excludePrivateThreads: boolean;
  setReportTarget: (target: BetaReportTarget | null) => void;
}) {
  const { state, bridge, excludePrivateThreads, setReportTarget } = params;
  return {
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
