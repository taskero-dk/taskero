import type { ActionSource, ItemType } from "skole-parser";
import {
  APP_VERSION,
  type BetaFeedbackPayload,
  submitBetaFeedback,
} from "../auth/beta-feedback-api.ts";
import {
  buildLearningTelemetryContext,
  enrichMissedActionPayload,
  sanitizeDebugMetaForReport,
} from "../auth/beta-report-telemetry.ts";
import { createAnonContext, scrubText } from "../auth/bundle-anonymizer.ts";
import { anonEntityId, tokenizeUgeplanId } from "../auth/bundle-id-tokens.ts";
import { isPrivateSnapshotThread } from "../auth/bundle-privacy.ts";
import {
  getBridgePlatform,
  recordBetaFeedbackSubmittedSafe,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { TaskeroAppState, TaskeroPlatform } from "../types.ts";
import {
  commitConfirmedSlipActions,
  type SlipDraftItem,
} from "./slip-draft.ts";

export type MissedSourceChannel =
  | "ugeplan"
  | "thread"
  | "post"
  | "skema"
  | "photo"
  | "other";

export interface CandidateAulaSource {
  key: string;
  label: string;
  childName: string | null;
  itemKind: "ugeplan" | "thread" | "post";
}

export interface BuildMissedActionParams {
  state: TaskeroAppState;
  title: string;
  child: string;
  dateIso: string;
  itemType: ItemType;
  channel: MissedSourceChannel;
  sourceKey: string;
  extraNote: string;
  anonymize: boolean;
  excludePrivate?: boolean;
  addToChecklist: boolean;
  sendToBeta?: boolean;
  platform?: TaskeroPlatform;
  bridge?: TaskeroBridge;
}

export function listCandidateSources(
  state: TaskeroAppState,
  channel: MissedSourceChannel,
  excludePrivate = true,
): CandidateAulaSource[] {
  if (channel === "ugeplan") {
    return state.ugeplaner.slice(0, 12).map((u) => ({
      key: `uge:${u.id}`,
      label: `${u.childName} · ${u.isoWeek} (${u.provider})`,
      childName: u.childName ?? null,
      itemKind: "ugeplan",
    }));
  }
  if (channel === "thread") {
    return state.threads
      .filter((th) => !excludePrivate || !isPrivateSnapshotThread(th))
      .slice(0, 12)
      .map((th) => ({
        key: `th:${th.threadId}`,
        label: `${th.childName ?? "Fælles"}: ${th.subject}`,
        childName: th.childName ?? null,
        itemKind: "thread",
      }));
  }
  if (channel === "post") {
    return state.posts.slice(0, 12).map((p) => ({
      key: `post:${p.postId}`,
      label: `${p.childName ?? "Fælles"}: ${p.title}`,
      childName: p.childName ?? null,
      itemKind: "post",
    }));
  }
  return [];
}

function resolveLinkedSource(
  state: TaskeroAppState,
  sourceKey: string,
  excludePrivate: boolean,
  anonymize: boolean,
  ctx: ReturnType<typeof createAnonContext>,
): {
  itemKind: BetaFeedbackPayload["itemKind"];
  assignedChild: string | null;
  sourceProvider?: string;
  snippet: Record<string, unknown> | null;
} {
  const maybeScrub = (raw: string | null | undefined) =>
    raw ? (anonymize ? scrubText(ctx, raw) : raw) : "";

  if (sourceKey.startsWith("uge:")) {
    const u = state.ugeplaner.find((x) => `uge:${x.id}` === sourceKey);
    if (u) {
      return {
        itemKind: "ugeplan",
        assignedChild: u.childName ? maybeScrub(u.childName) : null,
        sourceProvider: u.provider,
        snippet: {
          id: tokenizeUgeplanId(ctx, u.id),
          provider: u.provider,
          isoWeek: u.isoWeek,
          plainText: maybeScrub(u.plainText).slice(0, 1800),
        },
      };
    }
  }

  if (sourceKey.startsWith("th:")) {
    const th = state.threads.find((x) => `th:${x.threadId}` === sourceKey);
    if (th) {
      const blocked = excludePrivate && isPrivateSnapshotThread(th);
      return {
        itemKind: "thread",
        assignedChild: th.childName ? maybeScrub(th.childName) : null,
        snippet: {
          threadId: anonEntityId(ctx, "TH", th.threadId),
          subject: blocked
            ? "[udeladt: privat 1:1-besked / kontaktbog]"
            : maybeScrub(th.subject),
          bodyText: blocked
            ? "[udeladt: privat 1:1-besked / kontaktbog]"
            : maybeScrub(th.bodyText).slice(0, 1200),
          debugMeta: sanitizeDebugMetaForReport(th.debugMeta, ctx, anonymize),
        },
      };
    }
  }

  if (sourceKey.startsWith("post:")) {
    const p = state.posts.find((x) => `post:${x.postId}` === sourceKey);
    if (p) {
      return {
        itemKind: "post",
        assignedChild: p.childName ? maybeScrub(p.childName) : null,
        snippet: {
          postId: anonEntityId(ctx, "POST", p.postId),
          title: maybeScrub(p.title),
          institution: maybeScrub(p.institution),
          bodyText: maybeScrub(p.bodyText).slice(0, 1200),
          debugMeta: sanitizeDebugMetaForReport(p.debugMeta, ctx, anonymize),
        },
      };
    }
  }

  return { itemKind: "sync_snapshot", assignedChild: null, snippet: null };
}

export function buildMissedActionSubmission(params: BuildMissedActionParams): {
  draft: SlipDraftItem | null;
  report: BetaFeedbackPayload;
  sendToBeta: boolean;
} {
  const cleanTitle = params.title.trim();
  const cleanNote = params.extraNote.trim();
  const dateVal = params.dateIso.trim() || null;
  const source: ActionSource =
    params.channel === "post"
      ? "post"
      : params.channel === "photo"
        ? "photo"
        : params.channel === "skema"
          ? "timetable"
          : "prose";

  const draft: SlipDraftItem | null = params.addToChecklist
    ? {
        draftId: `missed-${Date.now()}`,
        type: params.itemType,
        title: cleanTitle,
        date: params.itemType === "svarfrist" ? null : dateVal,
        deadline: params.itemType === "svarfrist" ? dateVal : null,
        timeText: "",
        address: "",
        child: params.child === "Fælles" ? "" : params.child,
        rsvpPhone: "",
        mobilePayBox: "",
        amountDkk: "",
        url: "",
        quote: cleanNote || "Tilføjet manuelt (overset af Taskero)",
        source,
      }
    : null;

  const ctx = createAnonContext(params.state, params.anonymize);
  const linked = resolveLinkedSource(
    params.state,
    params.sourceKey,
    params.excludePrivate !== false,
    params.anonymize,
    ctx,
  );
  const expectedChild =
    params.child === "Fælles"
      ? "Fælles (alle børn)"
      : params.anonymize
        ? scrubText(ctx, params.child)
        : params.child;
  const rawSummary = `[Overset fra ${params.channel}] ${cleanTitle}${
    dateVal ? ` (${dateVal})` : ""
  }${cleanNote ? ` - ${cleanNote}` : ""}`;

  const platform: TaskeroPlatform =
    params.platform ??
    (params.bridge ? getBridgePlatform(params.bridge) : "web");
  const learningContext = buildLearningTelemetryContext({
    state: params.state,
    platform,
    missedChannel: params.channel,
    sourceProvider: linked.sourceProvider,
    anonymize: params.anonymize,
  });

  const report: BetaFeedbackPayload = {
    appVersion: APP_VERSION,
    itemKind: linked.itemKind,
    reasonCode: "missing_action",
    expectedChild: expectedChild || null,
    assignedChild: linked.assignedChild,
    note: params.anonymize ? scrubText(ctx, rawSummary) : rawSummary,
    payload: {
      anonymized: params.anonymize,
      learningContext,
      missedItem: {
        title: params.anonymize ? scrubText(ctx, cleanTitle) : cleanTitle,
        type: params.itemType,
        dateIso: dateVal,
        channel: params.channel,
        anonymized: params.anonymize,
      },
      ...(linked.snippet ? { sourceItem: linked.snippet } : {}),
    },
  };

  return { draft, report, sendToBeta: params.sendToBeta !== false };
}

export async function dispatchMissedActionSubmission(params: {
  bridge: TaskeroBridge;
  state: TaskeroAppState;
  todayIso: string;
  accountToken: string | null;
  demoPreview: boolean;
  applyState?: (next: TaskeroAppState) => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
  submission: {
    draft: SlipDraftItem | null;
    report: BetaFeedbackPayload;
    sendToBeta?: boolean;
  };
}): Promise<{
  ok: boolean;
  addedLocal: boolean;
  error?: string;
  reportId?: string;
}> {
  const {
    bridge,
    state,
    todayIso,
    accountToken,
    demoPreview,
    applyState,
    updateState,
    submission,
  } = params;
  let addedLocal = false;
  if (submission.draft) {
    const demoOnly = Boolean(demoPreview && !accountToken);
    const { nextState, added } = await commitConfirmedSlipActions({
      state,
      bridge,
      drafts: [submission.draft],
      todayIso,
      demoOnly,
    });
    if (added.length > 0) {
      addedLocal = true;
      if (applyState) applyState(nextState);
      else updateState(() => nextState);
    }
  }
  if (submission.sendToBeta === false) {
    return { ok: addedLocal, addedLocal };
  }
  if (!accountToken) {
    return {
      ok: addedLocal,
      addedLocal,
      error: addedLocal
        ? undefined
        : "Log ind med din Taskero-konto for at sende feedback.",
    };
  }
  const enrichedReport = {
    ...submission.report,
    payload: enrichMissedActionPayload(
      submission.report.payload,
      state,
      getBridgePlatform(bridge),
    ),
  };
  const res = await submitBetaFeedback(bridge, accountToken, enrichedReport);
  if (res.ok) {
    await recordBetaFeedbackSubmittedSafe(bridge);
  }
  return {
    ok: res.ok,
    addedLocal,
    reportId: res.reportId,
    error: res.error,
  };
}
