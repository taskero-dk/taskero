import {
  diffDaysIso,
  type ExtractedAction,
  isExternalFlyerGroups,
  type TimetableLesson,
} from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  AulaPostItem,
  AulaThreadItem,
  ChildPresence,
  LunchMenuNote,
  UgeplanDocument,
} from "../types.ts";
import { getMondayOfIsoWeek, toCopenhagenDateIso } from "./aula-text-utils.ts";
import { hasAttachmentOcrCue } from "./aula-thread-detail.ts";
import {
  type ChunkExtractionResult,
  isRecentForLocalLlm,
} from "./chunk-extractor.ts";
import { reconcileSkemaAndUgeplan } from "./skema-ugeplan-reconciler.ts";
import {
  processAttachmentOcr,
  processPostAttachmentOcr,
  shouldSkipMenuAttachmentOcr,
} from "./sync-diagnostics.ts";
import {
  type ActionProvenance,
  inferActionProvenance,
} from "./telemetry-types.ts";

export type SyncRunChunkFn = (chunkParams: {
  text: string;
  weekLabel: string;
  sourceLabel: string;
  sourceId?: string;
  child?: string;
  source: "prose" | "post" | "photo";
  normalizeOcr?: boolean;
  weekStartIso?: string;
  subjectHint?: string;
  publishedDateIso?: string;
  useGemma?: boolean;
  modelKey?: string;
}) => Promise<ChunkExtractionResult>;

function isOlderThanDays(
  pubIso: string | undefined,
  todayIso: string,
  maxDays: number,
): boolean {
  if (!pubIso) return false;
  try {
    return diffDaysIso(todayIso, pubIso) > maxDays;
  } catch {
    return false;
  }
}

function filterStaleUndatedActions(
  actions: ExtractedAction[],
  dropUndated: boolean,
): ExtractedAction[] {
  return dropUndated
    ? actions.filter((a) => Boolean(a.date || a.deadline))
    : actions;
}

function promoteOnnxRescuedItem(
  item: { actionable: boolean; takeaway: string },
  actions: ExtractedAction[],
): void {
  if (item.actionable || actions.length === 0) return;
  item.actionable = true;
  if (!item.takeaway || item.takeaway === "Ingen handling") {
    item.takeaway = actions
      .slice(0, 2)
      .map((a) => a.title)
      .join(" · ");
  }
}

export async function runSyncExtractionPipeline(params: {
  bridge: TaskeroBridge;
  todayIso: string;
  thisWeek: string;
  calendarActions: ExtractedAction[];
  calendarLessons: TimetableLesson[];
  calendarOffDates?: Array<{ child?: string; date: string }>;
  liveManualActions: ExtractedAction[];
  weekPlanDocs: UgeplanDocument[];
  threads: AulaThreadItem[];
  posts: AulaPostItem[];
  presence?: ChildPresence[];
  attCache: Record<string, string>;
  runChunk: SyncRunChunkFn;
  onnxGateActive?: boolean;
}): Promise<{
  actions: ExtractedAction[];
  lunchMenus: LunchMenuNote[];
  actionSourceMap: Record<string, string>;
  actionProducedBy: Record<string, ActionProvenance>;
}> {
  const actionSourceMap: Record<string, string> = {};
  const actionProducedBy: Record<string, ActionProvenance> = {};
  for (const a of params.calendarActions) {
    actionSourceMap[a.id] = "calendar";
    actionProducedBy[a.id] = "calendar";
  }
  for (const a of params.liveManualActions) {
    actionSourceMap[a.id] = "manual";
    actionProducedBy[a.id] = a.source === "photo" ? "ocr" : "heuristic";
  }
  const extracted: ExtractedAction[] = [
    ...params.calendarActions,
    ...params.liveManualActions,
  ];

  for (const doc of params.weekPlanDocs) {
    const srcKey = `uge:${doc.id}`;
    const r = await params.runChunk({
      text: doc.plainText,
      weekLabel: doc.isoWeek,
      sourceLabel: `${doc.provider} ugeplan`,
      sourceId: srcKey,
      child: doc.childName,
      source: "prose",
      weekStartIso: getMondayOfIsoWeek(doc.isoWeek),
    });
    for (const a of r.actions) {
      actionSourceMap[a.id] = srcKey;
      actionProducedBy[a.id] = r.actionProducedBy[a.id] ?? r.producedBy;
    }
    extracted.push(...r.actions);
  }

  let attBudget = 6;
  const staleChunkModel = params.onnxGateActive
    ? undefined
    : { modelKey: "heuristic" as const };
  for (const th of params.threads) {
    const thPubIso = toCopenhagenDateIso(th.publishedAt) ?? undefined;
    const thDropUndated = isOlderThanDays(thPubIso, params.todayIso, 21);
    const hasImgOrPdf = th.attachments.some((a) => a.kind !== "other");
    const hasCachedAttachment = th.attachments.some((a) =>
      Boolean(params.attCache[a.id]),
    );
    const shouldOcrAttachments =
      hasImgOrPdf &&
      !th.isSensitive403 &&
      !shouldSkipMenuAttachmentOcr({
        isMenu: th.isMenu,
        title: th.subject,
        bodyText: th.bodyText,
        attachments: th.attachments,
        thisWeek: params.thisWeek,
        todayIso: params.todayIso,
      }) &&
      (th.actionable ||
        hasAttachmentOcrCue(th.subject, th.bodyText) ||
        hasCachedAttachment);
    const canOnnxRescueThread = Boolean(
      params.onnxGateActive &&
        !th.actionable &&
        !th.isSensitive403 &&
        !th.isMenu &&
        !thDropUndated &&
        th.bodyText.trim().length >= 15,
    );
    if (!th.actionable && !canOnnxRescueThread && !shouldOcrAttachments) {
      continue;
    }

    const subjectHint = /^(?:ugebrev|ugeplan|nyhedsbrev)/i.test(th.subject)
      ? undefined
      : th.subject;
    const thRecent = isRecentForLocalLlm(thPubIso, params.todayIso, 10);
    const srcKey = `th:${th.threadId}`;
    if (th.actionable || canOnnxRescueThread) {
      const r = await params.runChunk({
        text: `${th.subject}\n${th.bodyText}`,
        weekLabel: params.thisWeek,
        sourceLabel: "Aula-besked",
        sourceId: srcKey,
        child: th.childName,
        source: "prose",
        subjectHint,
        publishedDateIso: thPubIso,
        ...(thRecent ? {} : { useGemma: false, ...staleChunkModel }),
      });
      const actions = filterStaleUndatedActions(r.actions, thDropUndated);
      for (const a of actions) {
        actionSourceMap[a.id] = srcKey;
        actionProducedBy[a.id] = r.actionProducedBy[a.id] ?? r.producedBy;
      }
      extracted.push(...actions);
      promoteOnnxRescuedItem(th, actions);
    }
    if (shouldOcrAttachments) {
      const beforeCount = extracted.length;
      attBudget = await processAttachmentOcr({
        attachments: th.attachments,
        sourceKey: srcKey,
        childName: th.childName,
        subjectHint,
        parentText: `${th.subject}\n${th.bodyText}`,
        pubIso: thPubIso,
        isRecent: thRecent,
        dropUndated: thDropUndated,
        bridge: params.bridge,
        attCache: params.attCache,
        attBudget,
        thisWeek: params.thisWeek,
        todayIso: params.todayIso,
        runChunk: params.runChunk,
        actionSourceMap,
        actionProducedBy,
        extracted,
      });
      if (!th.actionable && extracted.length > beforeCount) {
        th.actionable = true;
        if (!th.takeaway || th.takeaway === "Ingen handling") {
          th.takeaway = extracted
            .slice(beforeCount, beforeCount + 2)
            .map((a) => a.title)
            .join(" · ");
        }
      }
    }
  }

  const lunchMenus: LunchMenuNote[] = [];
  for (const post of params.posts) {
    const postPubIso = toCopenhagenDateIso(post.publishedAt) ?? undefined;
    const postRecent = isRecentForLocalLlm(postPubIso, params.todayIso, 10);
    const postDropUndated = isOlderThanDays(postPubIso, params.todayIso, 21);
    if (post.isMenu) {
      lunchMenus.push({
        postId: post.postId,
        ...(post.childName ? { childName: post.childName } : {}),
        title: post.title,
        institution: post.institution || "Aula",
        summary: post.bodyText.slice(0, 140),
        publishedAt: post.publishedAt,
      });
    }
    const canOnnxRescuePost = Boolean(
      params.onnxGateActive &&
        !post.actionable &&
        !post.isMenu &&
        !isExternalFlyerGroups(post.groups) &&
        !postDropUndated &&
        post.bodyText.trim().length >= 15,
    );
    if (post.actionable || canOnnxRescuePost) {
      const srcKey = `post:${post.postId}`;
      const r = await params.runChunk({
        text: `${post.title}\n${post.bodyText}`,
        weekLabel: params.thisWeek,
        sourceLabel: "Aula-opslag",
        sourceId: srcKey,
        child: post.childName,
        source: "post",
        subjectHint: post.title,
        publishedDateIso: postPubIso,
        ...(postRecent ? {} : { useGemma: false, ...staleChunkModel }),
      });
      const actions = filterStaleUndatedActions(r.actions, postDropUndated);
      for (const a of actions) {
        actionSourceMap[a.id] = srcKey;
        actionProducedBy[a.id] = r.actionProducedBy[a.id] ?? r.producedBy;
      }
      extracted.push(...actions);
      promoteOnnxRescuedItem(post, actions);
    }
    attBudget = await processPostAttachmentOcr({
      post,
      bridge: params.bridge,
      attCache: params.attCache,
      attBudget,
      thisWeek: params.thisWeek,
      todayIso: params.todayIso,
      postPubIso,
      postRecent,
      dropUndated: postDropUndated,
      runChunk: params.runChunk,
      actionSourceMap,
      actionProducedBy,
      extracted,
    });
  }

  const { actions } = reconcileSkemaAndUgeplan({
    todayIso: params.todayIso,
    calendarLessons: params.calendarLessons,
    calendarOffDates: params.calendarOffDates,
    weekPlanDocs: params.weekPlanDocs,
    extractedActions: extracted,
    threads: params.threads,
    posts: params.posts,
    presence: params.presence,
    actionSourceMap,
    actionProducedBy,
  });
  const finalSourceMap: Record<string, string> = {};
  const finalProducedBy: Record<string, ActionProvenance> = {};
  for (const a of actions) {
    const srcVal = actionSourceMap[a.id];
    if (srcVal) finalSourceMap[a.id] = srcVal;
    finalProducedBy[a.id] = inferActionProvenance(a, actionProducedBy);
  }

  return {
    actions,
    lunchMenus,
    actionSourceMap: finalSourceMap,
    actionProducedBy: finalProducedBy,
  };
}
