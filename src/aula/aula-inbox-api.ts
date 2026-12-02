import {
  hashContent,
  isExternalFlyerGroups,
  triageMessageOrPost,
} from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  AulaAttributionDebug,
  AulaChild,
  AulaPostItem,
  AulaThreadItem,
} from "../types.ts";
import {
  extractGoogleDocLinks,
  stripHtmlToText,
  toCopenhagenDateIso,
} from "./aula-text-utils.ts";
import {
  extractInlineAulaImageAttachments,
  fetchThreadMessagesDetail,
  hasAttachmentOcrCue,
  mergeAulaAttachments,
  parseAulaAttachments,
} from "./aula-thread-detail.ts";
import { resolveChildAttribution } from "./child-attribution.ts";
import {
  dedupeRecipientsList,
  narrowMultiChildThreadsByCohort,
} from "./cohort-attribution.ts";
import { inspectAulaHttpResponse } from "./sync-diagnostics.ts";

const EXCLUDED_POST_RE =
  /kommende\s+skolebørn|kommende\s+skolebarn|kommende\s+0\.?\s*klasse|kommende\s+børnehaveklasse|skolestart\s+(?:i\s+)?(?:august\s+)?20\d{2}|skoleindskrivning/i;
const THREAD_EVENT_RE =
  /årshjul|kryds|lejrtur|forældrefest|invitation|arrangement|fødselsdag|jule|fest|oversigt|samtale|betaling|mobilepay|ferie/i;

const asObj = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};

function buildAulaPostItem(
  p: Record<string, unknown>,
  children: AulaChild[],
  todayIso: string,
): AulaPostItem | null {
  const postId = String(p.id ?? "");
  const title = String(p.title ?? "(uden titel)").trim();
  const contentObj = asObj(p.content);
  const rawHtml =
    typeof contentObj.html === "string"
      ? contentObj.html
      : String(p.content ?? "");
  const bodyText = stripHtmlToText(rawHtml);
  if (EXCLUDED_POST_RE.test(`${title} ${bodyText}`)) return null;
  const owner = asObj(p.ownerProfile);
  const instObj = asObj(owner.institution);
  const inst = String(instObj.institutionName ?? "");
  const postInstCode =
    typeof instObj.institutionCode === "string"
      ? instObj.institutionCode
      : typeof p.institutionCode === "string"
        ? p.institutionCode
        : null;
  const groups = Array.isArray(p.sharedWithGroups)
    ? (p.sharedWithGroups as Array<Record<string, unknown>>)
        .map((g) => String(g.name ?? ""))
        .filter(Boolean)
    : [];
  const postAttr = resolveChildAttribution({
    children,
    sharedWithGroups: p.sharedWithGroups,
    belongsToProfiles: p.belongsToProfiles,
    institutionCode: postInstCode,
    institutionName: inst,
    subjectOrTitle: title,
    bodyText,
    rawObj: p,
  });
  const childName = postAttr.childName;
  const publishedAt = String(p.publishAt ?? p.timestamp ?? "");
  const triage = isExternalFlyerGroups(groups)
    ? {
        actionable: false,
        takeaway: "Information udefra (til orientering)",
        isMenu: false,
      }
    : triageMessageOrPost({
        title,
        bodyText,
        today: todayIso,
        child: childName,
        source: "post",
        publishedDateIso: toCopenhagenDateIso(publishedAt) ?? undefined,
      });
  return {
    postId,
    title,
    author: String(owner.fullName ?? "Ukendt"),
    institution: inst,
    groups,
    publishedAt,
    ...(childName ? { childName } : {}),
    debugMeta: postAttr.debugMeta,
    bodyText,
    isImportant: p.isImportant === true,
    actionable: triage.actionable,
    takeaway: triage.takeaway,
    isMenu: triage.isMenu,
    attachments: mergeAulaAttachments(
      parseAulaAttachments(p.attachments),
      extractInlineAulaImageAttachments(rawHtml),
    ),
    googleDocLinks: extractGoogleDocLinks(`${rawHtml} ${bodyText}`),
    contentHash: hashContent(`post|${postId}|${bodyText}`),
  };
}

/**
 * Reads inbox threads and posts strictly via GET (zero read receipts triggered in Aula).
 */
export async function fetchSilentInboxAndPosts(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  children: AulaChild[];
  institutionProfileIds: string[];
  todayIso: string;
  prevThreads?: AulaThreadItem[];
  attCache?: Record<string, string>;
}): Promise<{
  threads: AulaThreadItem[];
  posts: AulaPostItem[];
  degraded: boolean;
  threadsDegraded: boolean;
  postsDegraded: boolean;
  warnings: string[];
}> {
  const threads: AulaThreadItem[] = [];
  const posts: AulaPostItem[] = [];
  const warnings: string[] = [];
  let threadsDegraded = false;
  let postsDegraded = false;
  const prevThreadById = new Map(
    (params.prevThreads ?? []).map((t) => [t.threadId, t]),
  );

  const thRes = await params.bridge.aulaHttpRequest({
    url: `${params.apiUrl}/?method=messaging.getThreads&sortOn=date&orderDirection=desc&page=0`,
    method: "GET",
    attachAulaToken: true,
  });
  const thCheck = inspectAulaHttpResponse(thRes, "Indbakke");
  if (!thCheck.ok) {
    threadsDegraded = true;
    if (thCheck.warning) warnings.push(thCheck.warning);
  }
  const thData =
    thCheck.ok && thCheck.json?.data && typeof thCheck.json.data === "object"
      ? (thCheck.json.data as Record<string, unknown>)
      : {};
  const rawThreads = Array.isArray(thData.threads)
    ? (thData.threads as Array<Record<string, unknown>>).slice(0, 12)
    : [];

  let detailBudget = 10;
  const threadEntries: Array<{
    thread: AulaThreadItem;
    recipients: unknown[];
  }> = [];
  for (const th of rawThreads) {
    const tid = String(th.id ?? "");
    const subject = String(th.subject ?? "(uden emne)");
    const lm = asObj(th.latestMessage);
    const mid = String(lm.id ?? "");
    const publishedAt = String(lm.sendDateTime ?? th.startedTime ?? "");
    const creatorObj = asObj(th.creator);
    const sender = String(creatorObj.fullName ?? "Ukendt");
    const lmText = asObj(lm.text);
    const lmHtml =
      lm.text && typeof lm.text === "object"
        ? String(lmText.html ?? lmText.text ?? "")
        : String(lm.text ?? "");
    let bodyText = stripHtmlToText(lmHtml);
    const freshLmAttachments = mergeAulaAttachments(
      parseAulaAttachments(lm.attachments),
      extractInlineAulaImageAttachments(lmHtml),
    );
    let attachments = freshLmAttachments;
    let isSensitive403 = false;
    let extraRegarding: unknown[] = [];
    let extraRecipients: unknown[] = [];
    let rawMergedKeys: Record<string, unknown> = th;

    const prevThread = tid ? prevThreadById.get(tid) : undefined;
    const reusePrev = Boolean(
      mid &&
        prevThread &&
        prevThread.latestMessageId === mid &&
        !prevThread.isSensitive403 &&
        prevThread.bodyText.trim().length > 0 &&
        prevThread.debugMeta,
    );
    const needsAttachmentRefresh = Boolean(
      reusePrev &&
        prevThread &&
        params.attCache &&
        !EXCLUDED_POST_RE.test(subject) &&
        (THREAD_EVENT_RE.test(`${subject} ${prevThread.bodyText}`) ||
          prevThread.actionable ||
          hasAttachmentOcrCue(subject, prevThread.bodyText)) &&
        prevThread.attachments.some(
          (att) =>
            att.kind !== "other" &&
            !params.attCache?.[att.id] &&
            !freshLmAttachments.some(
              (fresh) => fresh.id === att.id && fresh.url.trim().length > 0,
            ),
        ),
    );

    if (
      detailBudget > 0 &&
      tid &&
      !EXCLUDED_POST_RE.test(subject) &&
      (needsAttachmentRefresh ||
        (!reusePrev &&
          (!th.read ||
            THREAD_EVENT_RE.test(`${subject} ${bodyText}`) ||
            hasAttachmentOcrCue(subject, bodyText))))
    ) {
      detailBudget -= 1;
      const detail = await fetchThreadMessagesDetail({
        bridge: params.bridge,
        apiUrl: params.apiUrl,
        threadId: tid,
        rawThread: th,
        latestMessage: lm,
        publishedAt,
        initialBodyText:
          reusePrev && prevThread ? prevThread.bodyText : bodyText,
        initialAttachments: attachments,
      });
      bodyText = detail.bodyText;
      attachments = detail.attachments;
      isSensitive403 = detail.isSensitive403;
      extraRegarding = detail.extraRegarding;
      extraRecipients = detail.extraRecipients;
      rawMergedKeys = detail.rawMergedKeys;
    }

    const threadInstCode =
      typeof creatorObj.institutionCode === "string"
        ? creatorObj.institutionCode
        : typeof th.institutionCode === "string"
          ? th.institutionCode
          : null;

    let mergedRecipients: Array<Record<string, unknown>>;
    let childName: string | undefined;
    let debugMeta: AulaAttributionDebug | undefined;

    if (reusePrev && prevThread) {
      if (!needsAttachmentRefresh || !bodyText.trim()) {
        bodyText = prevThread.bodyText;
      }
      attachments = mergeAulaAttachments(attachments, prevThread.attachments);
      childName = prevThread.childName;
      debugMeta = prevThread.debugMeta;
      mergedRecipients = dedupeRecipientsList([
        ...(Array.isArray(th.recipients) ? th.recipients : []),
        ...(Array.isArray(prevThread.debugMeta?.recipientsRaw)
          ? prevThread.debugMeta.recipientsRaw
          : []),
      ]);
    } else {
      mergedRecipients = dedupeRecipientsList([
        ...(Array.isArray(th.recipients) ? th.recipients : []),
        ...extraRecipients,
      ]);
      const attribution = resolveChildAttribution({
        children: params.children,
        regardingChildren: [
          ...(Array.isArray(th.regardingChildren) ? th.regardingChildren : []),
          ...extraRegarding,
        ],
        recipients: mergedRecipients,
        sharedWithGroups: th.sharedWithGroups,
        belongsToProfiles: th.belongsToProfiles,
        institutionCode: threadInstCode,
        subjectOrTitle: subject,
        bodyText,
        rawObj: rawMergedKeys,
      });
      childName = attribution.childName;
      debugMeta = attribution.debugMeta;
    }

    const pubDateIso = toCopenhagenDateIso(publishedAt) ?? undefined;
    const triage = EXCLUDED_POST_RE.test(`${subject} ${bodyText}`)
      ? { actionable: false, takeaway: "Ingen handling", isMenu: false }
      : triageMessageOrPost({
          title: subject,
          bodyText,
          today: params.todayIso,
          child: childName,
          source: "prose",
          publishedDateIso: pubDateIso,
        });

    threadEntries.push({
      thread: {
        threadId: tid,
        latestMessageId: mid,
        subject,
        sender,
        publishedAt,
        ...(childName ? { childName } : {}),
        debugMeta,
        bodyText,
        isSensitive403,
        unreadInAula: th.read === false,
        actionable: triage.actionable,
        takeaway: triage.takeaway,
        isMenu: triage.isMenu,
        attachments,
        contentHash: hashContent(`th|${tid}|${mid}|${bodyText}`),
      },
      recipients: mergedRecipients,
    });
  }

  const narrowedIds = narrowMultiChildThreadsByCohort(
    threadEntries,
    params.children,
  );
  for (const entry of threadEntries) {
    if (
      narrowedIds.has(entry.thread.threadId) &&
      !EXCLUDED_POST_RE.test(`${entry.thread.subject} ${entry.thread.bodyText}`)
    ) {
      const retried = triageMessageOrPost({
        title: entry.thread.subject,
        bodyText: entry.thread.bodyText,
        today: params.todayIso,
        child: entry.thread.childName,
        source: "prose",
        publishedDateIso:
          toCopenhagenDateIso(entry.thread.publishedAt) ?? undefined,
      });
      entry.thread.actionable = retried.actionable;
      entry.thread.takeaway = retried.takeaway;
      entry.thread.isMenu = retried.isMenu;
    }
    threads.push(entry.thread);
  }

  if (params.institutionProfileIds.length > 0) {
    const idParams = params.institutionProfileIds
      .map((id) => `institutionProfileIds[]=${encodeURIComponent(id)}`)
      .join("&");
    const postRes = await params.bridge.aulaHttpRequest({
      url: `${params.apiUrl}/?method=posts.getAllPosts&parent=profile&index=0&limit=15&${idParams}`,
      method: "GET",
      attachAulaToken: true,
    });
    const postCheck = inspectAulaHttpResponse(postRes, "Opslag");
    if (!postCheck.ok) {
      postsDegraded = true;
      if (postCheck.warning) warnings.push(postCheck.warning);
    }
    const postData =
      postCheck.ok &&
      postCheck.json?.data &&
      typeof postCheck.json.data === "object"
        ? (postCheck.json.data as Record<string, unknown>)
        : {};
    const rawPosts = Array.isArray(postData.posts)
      ? (postData.posts as Array<Record<string, unknown>>)
      : [];

    for (const p of rawPosts) {
      const item = buildAulaPostItem(p, params.children, params.todayIso);
      if (item) posts.push(item);
    }
  }

  return {
    threads,
    posts,
    degraded: threadsDegraded || postsDegraded,
    threadsDegraded,
    postsDegraded,
    warnings,
  };
}
