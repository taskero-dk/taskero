import type { ExtractedAction } from "skole-parser";
import {
  type BetaReportReasonCode,
  inferActionProvenance,
  inferActionSourceChannel,
  readExtendedDiagnostics,
} from "../aula/telemetry-types.ts";
import {
  getBridgePlatform,
  isNativeBridge,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import { isManualReminderAction } from "../manual/manual-reminders-types.ts";
import type {
  AulaPostItem,
  AulaThreadItem,
  BetaReportTarget,
  TaskeroAppState,
  UgeplanDocument,
} from "../types.ts";
import { getOrCreateAnonDeviceHash } from "./anon-device-id.ts";
import {
  buildBenchmarkBundlePayload,
  isPrivateSnapshotThread,
} from "./benchmark-bundle.ts";
import { buildRedactedManualReportTarget } from "./beta-report-scrub.ts";
import {
  type BetaReportTargetWithMeta,
  buildAnonymizedTargetSnapshot,
  buildBetaReportSubmissionFields,
  buildLearningTelemetryContext,
} from "./beta-report-telemetry.ts";
import { TASKERO_API_BASE } from "./taskero-account-api.ts";

export const APP_VERSION = "0.3.23-beta";
export const APP_VERSION_CODE = 63;

export interface BetaFeedbackPayload {
  appVersion: string;
  itemKind: BetaReportTarget["itemKind"];
  reasonCode: string;
  expectedChild: string | null;
  assignedChild: string | null;
  note: string | null;
  payload: Record<string, unknown>;
  deviceHash?: string;
}

async function postFeedbackOnce(
  bridge: TaskeroBridge,
  baseUrl: string,
  token: string | null,
  body: BetaFeedbackPayload,
): Promise<{ status: number; bodyText: string }> {
  const url = `${baseUrl}/api/beta-feedback`;
  const cleanToken = token?.trim() || null;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  let requestBody: BetaFeedbackPayload = body;
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  } else {
    const deviceHash =
      body.deviceHash?.trim() || (await getOrCreateAnonDeviceHash());
    headers["X-Taskero-Device-Hash"] = deviceHash;
    requestBody = { ...body, deviceHash };
  }
  const jsonBody = JSON.stringify(requestBody);

  if (isNativeBridge(bridge)) {
    const res = await bridge.aulaHttpRequest({
      url,
      method: "POST",
      headers,
      body: jsonBody,
      attachAulaToken: false,
    });
    return { status: res.status, bodyText: res.body };
  }

  try {
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: jsonBody,
    });
    return { status: res.status, bodyText: await res.text() };
  } catch {
    return { status: 0, bodyText: "" };
  }
}

export async function submitBetaFeedback(
  bridge: TaskeroBridge,
  token: string | null,
  report: BetaFeedbackPayload,
  baseUrl = TASKERO_API_BASE,
): Promise<{
  ok: boolean;
  reportId?: string;
  error?: string;
}> {
  const targetBase = baseUrl.trim().replace(/\/+$/, "") || TASKERO_API_BASE;
  const res = await postFeedbackOnce(bridge, targetBase, token, report);

  let parsed: {
    ok?: boolean;
    reportId?: string;
    error?: string;
  } = {};
  try {
    parsed = JSON.parse(res.bodyText) as typeof parsed;
  } catch {
    // Ignore non-JSON error body
  }

  if (res.status >= 200 && res.status < 300 && parsed.ok) {
    return {
      ok: true,
      reportId: parsed.reportId,
    };
  }
  return {
    ok: false,
    error:
      parsed.error ?? `Kunne ikke sende feedback (HTTP ${res.status || 0}).`,
  };
}

export interface ReportTargetBuildOptions {
  state?: TaskeroAppState;
  bridge?: TaskeroBridge;
  initialReasonCode?: BetaReportReasonCode;
}

function attachTargetTelemetry(
  base: BetaReportTarget,
  options?: ReportTargetBuildOptions & {
    action?: ExtractedAction;
    actionSourceKey?: string;
    sourceProvider?: string;
    isPrivateThreadSource?: boolean;
  },
): BetaReportTargetWithMeta {
  const state = options?.state;
  const out: BetaReportTargetWithMeta = {
    ...base,
    ...(options?.initialReasonCode
      ? { initialReasonCode: options.initialReasonCode }
      : {}),
    ...(options?.isPrivateThreadSource ? { isPrivateThreadSource: true } : {}),
  };
  if (state) {
    out.learningContext = buildLearningTelemetryContext({
      state,
      bridge: options?.bridge,
      action: options?.action,
      actionSourceKey: options?.actionSourceKey,
      sourceProvider: options?.sourceProvider,
      anonymize: true,
    });
    out.anonymizedSnapshot = buildAnonymizedTargetSnapshot(state, out);
  }
  return out;
}

export function buildSyncSnapshotTarget(
  state: TaskeroAppState,
  options?: Omit<ReportTargetBuildOptions, "state">,
): BetaReportTargetWithMeta {
  const base: BetaReportTarget = {
    itemKind: "sync_snapshot",
    title: `Aula-struktur (${state.children.length} børn · API v${state.diagnostics.apiVersion})`,
    assignedChild: null,
    itemData: {
      mode: state.mode,
      apiVersion: state.diagnostics.apiVersion,
      providers: state.diagnostics.providers,
      children: state.children.map((c) => ({
        firstName: c.firstName,
        institutionCode: c.institutionCode,
        className: c.className,
        groupCount: c.groupIds?.length ?? 0,
      })),
      threads: state.threads.slice(0, 12).map((th) => ({
        threadId: th.threadId,
        subject: th.subject,
        childName: th.childName ?? null,
        debugMeta: th.debugMeta ?? null,
      })),
      posts: state.posts.slice(0, 10).map((p) => ({
        postId: p.postId,
        title: p.title,
        institution: p.institution,
        childName: p.childName ?? null,
        debugMeta: p.debugMeta ?? null,
      })),
    },
    debugMeta: null,
  };
  return attachTargetTelemetry(base, { ...options, state });
}

export function buildActionReportTarget(
  state: TaskeroAppState,
  action: ExtractedAction,
  options?: Omit<ReportTargetBuildOptions, "state">,
): BetaReportTargetWithMeta {
  if (isManualReminderAction(action)) {
    return buildRedactedManualReportTarget(action);
  }
  const srcKey = state.actionSourceMap?.[action.id];
  const backingThread = srcKey?.startsWith("th:")
    ? state.threads.find((t) => t.threadId === srcKey.slice(3))
    : undefined;
  const backingPost = srcKey?.startsWith("post:")
    ? state.posts.find((p) => p.postId === srcKey.slice(5))
    : undefined;
  const debugMeta = backingThread?.debugMeta ?? backingPost?.debugMeta ?? null;
  const isPrivateThreadSource = backingThread
    ? isPrivateSnapshotThread(backingThread)
    : false;
  const extDiag = readExtendedDiagnostics(state);
  const producedBy = inferActionProvenance(action, extDiag.actionProducedBy);
  const sourceChannel = inferActionSourceChannel(srcKey, action.source);

  const base: BetaReportTarget = {
    itemKind: "action",
    title: action.title,
    assignedChild: action.child ?? null,
    itemData: {
      id: action.id,
      title: action.title,
      source: action.source,
      producedBy,
      sourceChannel,
      type: action.type,
      date: action.date,
      deadline: action.deadline,
      timePlace: action.timePlace ?? null,
      quote: action.quote,
      ...(isPrivateThreadSource ? { isPrivateThreadSource: true } : {}),
    },
    debugMeta,
  };
  return attachTargetTelemetry(base, {
    ...options,
    state,
    action,
    actionSourceKey: srcKey,
    isPrivateThreadSource,
  });
}

export function buildThreadReportTarget(
  th: AulaThreadItem,
  options?: ReportTargetBuildOptions,
): BetaReportTargetWithMeta {
  return attachTargetTelemetry(
    {
      itemKind: "thread",
      title: th.subject,
      assignedChild: th.childName ?? null,
      itemData: {
        threadId: th.threadId,
        subject: th.subject,
        sender: th.sender,
        bodyText: th.bodyText,
      },
      debugMeta: th.debugMeta ?? null,
    },
    options,
  );
}

export function buildPostReportTarget(
  post: AulaPostItem,
  options?: ReportTargetBuildOptions,
): BetaReportTargetWithMeta {
  return attachTargetTelemetry(
    {
      itemKind: "post",
      title: post.title,
      assignedChild: post.childName ?? null,
      itemData: {
        postId: post.postId,
        title: post.title,
        institution: post.institution,
        groups: post.groups,
        bodyText: post.bodyText,
      },
      debugMeta: post.debugMeta ?? null,
    },
    options,
  );
}

export function buildUgeplanReportTarget(
  doc: UgeplanDocument,
  options?: ReportTargetBuildOptions,
): BetaReportTargetWithMeta {
  return attachTargetTelemetry(
    {
      itemKind: "ugeplan",
      title: `${doc.childName} · ${doc.isoWeek} (${doc.provider})`,
      assignedChild: doc.childName ?? null,
      itemData: {
        id: doc.id,
        provider: doc.provider,
        isoWeek: doc.isoWeek,
        plainText: doc.plainText,
      },
      debugMeta: null,
    },
    { ...options, sourceProvider: doc.provider },
  );
}

export async function submitQuickActionFlag(params: {
  bridge: TaskeroBridge;
  token: string | null;
  state: TaskeroAppState;
  action: ExtractedAction;
  reasonCode: "noise" | "wrong_child" | "wrong_date";
  anonymize?: boolean;
  includeRawDetails?: boolean;
  excludePrivateThreads?: boolean;
  expectedChild?: string | null;
  note?: string | null;
}) {
  const target = buildActionReportTarget(params.state, params.action, {
    bridge: params.bridge,
  });
  const fields = buildBetaReportSubmissionFields({
    target,
    childrenList: params.state.children,
    excludePrivateThreads: params.excludePrivateThreads !== false,
    includeRawDetails: params.includeRawDetails === true,
    anonymize: params.anonymize !== false,
    expectedChild: params.expectedChild ?? null,
    note: params.note ?? null,
    platform: getBridgePlatform(params.bridge),
  });
  return submitBetaFeedback(params.bridge, params.token, {
    appVersion: APP_VERSION,
    itemKind: target.itemKind,
    reasonCode: params.reasonCode,
    assignedChild: fields.assignedChild,
    expectedChild: fields.expectedChild,
    note: fields.note,
    payload: fields.payload,
  });
}

export async function submitBenchmarkBundleReport(params: {
  bridge: TaskeroBridge;
  token: string | null;
  state: TaskeroAppState;
  todayIso: string;
  anonymize?: boolean;
  excludePrivateThreads?: boolean;
  reasonCode?: "benchmark_capture";
  note?: string | null;
}) {
  const anonymize = params.anonymize !== false;
  const excludePrivateThreads = params.excludePrivateThreads !== false;
  const reasonCode = params.reasonCode ?? "benchmark_capture";
  const trimmedNote = params.note?.trim().slice(0, 240) || undefined;
  const payload = buildBenchmarkBundlePayload(
    params.state,
    params.todayIso,
    anonymize,
    {
      excludePrivateThreads,
      platform: getBridgePlatform(params.bridge),
      note: trimmedNote,
    },
  );
  const itemData = payload.itemData as { userNote?: string } | undefined;
  const safeNote = trimmedNote ? (itemData?.userNote ?? trimmedNote) : "";
  const noteParts = [anonymize ? "anonymized=true" : "anonymized=false"];
  if (safeNote) noteParts.push(safeNote);
  return submitBetaFeedback(params.bridge, params.token, {
    appVersion: APP_VERSION,
    itemKind: "sync_snapshot",
    reasonCode,
    assignedChild: null,
    expectedChild: null,
    note: noteParts.join(" | "),
    payload,
  });
}
