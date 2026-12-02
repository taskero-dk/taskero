import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  AulaAttachment,
  AulaChild,
  AulaPostItem,
  AulaThreadItem,
  TaskeroAppState,
  UgeplanDocument,
} from "../types.ts";
import {
  extractGoogleDocLinks,
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "./aula-text-utils.ts";
import { fetchThreadMessagesDetail } from "./aula-thread-detail.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";

export type SourceMessageKind = "thread" | "post" | "ugeplan" | "menu_note";

export interface AulaJumpTarget {
  subTab: "ugeplaner" | "indbakke";
  focusKey: string;
  weekKey?: "denne_uge" | "naeste_uge";
  includeAllInInbox: boolean;
  includeSharedInInbox: boolean;
  nextSelectedChild?: string;
  highlightQuery?: string;
}

export interface AulaFocusRequest extends AulaJumpTarget {
  seq: number;
}

export interface SourceMessageView {
  kind: SourceMessageKind;
  sourceKey: string;
  title: string;
  senderOrAuthor: string;
  institution?: string;
  childName?: string;
  cohortBadges: string[];
  publishedAt: string | null;
  bodyText: string;
  actionable?: boolean;
  weekKey?: "denne_uge" | "naeste_uge";
  isSensitive403?: boolean;
  focusQuote?: string;
  focusTitle?: string;
  focusDate?: string | null;
  attachments: AulaAttachment[];
  googleDocLinks: string[];
  threadItem?: AulaThreadItem;
  aulaTarget: AulaJumpTarget | null;
  matchedBy:
    | "source_map"
    | "id"
    | "quote_match"
    | "menu_match"
    | "menu_fallback";
}

export type SourceLookupState = Pick<
  TaskeroAppState,
  | "children"
  | "threads"
  | "posts"
  | "ugeplaner"
  | "actionSourceMap"
  | "chunkActionCache"
  | "attachmentTextCache"
>;

/** Normalizes NBSP, zero-width chars, tabs, and stretched spacing while keeping paragraphs. */
export function normalizeSourceBodyText(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, " ")
    .replace(/[\u200b-\u200d\ufeff\u00ad]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \u00a0\u1680\u2000-\u200a\u202f\u205f\u3000\t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Cleans stretched whitespace and encoded spaces in attachment labels. */
export function formatAttachmentLabel(
  name: string,
  fallback = "Vedhæftet fil",
): string {
  return normalizeSourceBodyText(name.replace(/%20/gi, " ")) || fallback;
}

export function normSourceText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[\s.…,!?:;\-–—'"]+/g, " ")
    .trim();
}

export function dedupeSourceAttachments(
  list: AulaAttachment[],
  ocrCache?: Record<string, string>,
): AulaAttachment[] {
  const seen = new Set<string>();
  const out: AulaAttachment[] = [];
  for (const att of list) {
    const key = `${att.id}|${att.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const rawOcr = att.ocrText ?? ocrCache?.[att.id];
    const ocrText = rawOcr ? normalizeSourceBodyText(rawOcr) : undefined;
    out.push(ocrText ? { ...att, ocrText } : att);
  }
  return out;
}

/** Formats an ISO date/timestamp cleanly in Danish Copenhagen time. */
export function formatDanishTimestamp(
  isoInput: string | null | undefined,
): string | null {
  if (!isoInput?.trim()) return null;
  const trimmed = isoInput.trim();
  const dateIso = toCopenhagenDateIso(trimmed);
  if (!dateIso) return trimmed;
  const parts = dateIso.split("-");
  const dateLabel =
    parts.length === 3
      ? `${Number(parts[2])}/${Number(parts[1])}-${parts[0]}`
      : dateIso;
  const hasTime = /[T ]\d{2}:\d{2}/.test(trimmed);
  if (!hasTime) return dateLabel;
  const timeStr = toCopenhagenTime(trimmed);
  return timeStr ? `${dateLabel} kl. ${timeStr}` : dateLabel;
}

function extractThreadCohorts(
  thread: AulaThreadItem,
  children: AulaChild[],
): string[] {
  const badges = new Set<string>();
  const rawGroups = thread.debugMeta?.sharedWithGroupsRaw;
  if (Array.isArray(rawGroups)) {
    for (const entry of rawGroups) {
      if (!entry || typeof entry !== "object") continue;
      const rec = entry as Record<string, unknown>;
      for (const k of ["name", "groupName", "shortName"]) {
        const val = rec[k];
        if (typeof val === "string" && val.trim()) {
          badges.add(val.trim());
          break;
        }
      }
    }
  }
  if (badges.size === 0 && thread.childName) {
    const matched = children.find((c) =>
      doesChildFilterMatch(thread.childName, c.firstName, false),
    );
    if (matched?.className) badges.add(matched.className);
  }
  return [...badges];
}

/** Computes Aula-tab jump parameters for a resolved source message/opslag/ugeplan. */
export function buildAulaJumpTarget(params: {
  kind: SourceMessageKind;
  sourceKey: string;
  childName?: string;
  actionable?: boolean;
  weekKey?: "denne_uge" | "naeste_uge";
  currentSelectedChild?: string;
  highlightQuery?: string;
}): AulaJumpTarget | null {
  if (params.kind === "menu_note") return null;
  const cur = (params.currentSelectedChild ?? "ALL").trim();
  const child = params.childName?.trim() || undefined;
  const hq = params.highlightQuery?.trim() || undefined;
  const isPlan = params.kind === "ugeplan";
  const needsAll =
    Boolean(cur && cur !== "ALL") &&
    (isPlan || Boolean(child)) &&
    !doesChildFilterMatch(child, cur, false);
  return {
    subTab: isPlan ? "ugeplaner" : "indbakke",
    focusKey: params.sourceKey,
    ...(isPlan ? { weekKey: params.weekKey ?? "denne_uge" } : {}),
    includeAllInInbox: !isPlan && params.actionable === false,
    includeSharedInInbox: !isPlan && !child,
    ...(needsAll ? { nextSelectedChild: "ALL" } : {}),
    ...(hq ? { highlightQuery: hq } : {}),
  };
}

/** Recomputes jump target against the currently selected child filter. */
export function resolveJumpTargetForSelection(
  source: SourceMessageView,
  currentSelectedChild: string,
): AulaJumpTarget | null {
  if (!source.aulaTarget) return null;
  return buildAulaJumpTarget({
    kind: source.kind,
    sourceKey: source.sourceKey,
    childName: source.childName,
    actionable: source.actionable,
    weekKey: source.weekKey,
    highlightQuery:
      source.aulaTarget.highlightQuery ??
      source.focusQuote ??
      source.focusTitle,
    currentSelectedChild,
  });
}

export function buildThreadView(
  thread: AulaThreadItem,
  children: AulaChild[],
  matchedBy: SourceMessageView["matchedBy"],
  currentSelectedChild: string,
  fallbackBody?: string,
  ocrCache?: Record<string, string>,
): SourceMessageView {
  const sourceKey = `th:${thread.threadId}`;
  const rawBody = thread.bodyText.trim()
    ? thread.bodyText
    : (fallbackBody ?? "");
  return {
    kind: "thread",
    sourceKey,
    title: normalizeSourceBodyText(thread.subject) || thread.subject,
    senderOrAuthor: thread.sender,
    childName: thread.childName,
    cohortBadges: extractThreadCohorts(thread, children),
    publishedAt: thread.publishedAt || null,
    bodyText: normalizeSourceBodyText(rawBody),
    actionable: thread.actionable,
    isSensitive403: thread.isSensitive403,
    attachments: dedupeSourceAttachments(thread.attachments, ocrCache),
    googleDocLinks: extractGoogleDocLinks(rawBody),
    threadItem: thread,
    aulaTarget: buildAulaJumpTarget({
      kind: "thread",
      sourceKey,
      childName: thread.childName,
      actionable: thread.actionable,
      currentSelectedChild,
    }),
    matchedBy,
  };
}

export function buildPostView(
  post: AulaPostItem,
  children: AulaChild[],
  matchedBy: SourceMessageView["matchedBy"],
  currentSelectedChild: string,
  ocrCache?: Record<string, string>,
): SourceMessageView {
  const sourceKey = `post:${post.postId}`;
  const groups = [...new Set(post.groups.map((g) => g.trim()).filter(Boolean))];
  if (groups.length === 0 && post.childName) {
    const matched = children.find((c) =>
      doesChildFilterMatch(post.childName, c.firstName, false),
    );
    if (matched?.className) groups.push(matched.className);
  }
  return {
    kind: "post",
    sourceKey,
    title: normalizeSourceBodyText(post.title) || post.title,
    senderOrAuthor: post.author,
    institution: post.institution || undefined,
    childName: post.childName,
    cohortBadges: groups,
    publishedAt: post.publishedAt || null,
    bodyText: normalizeSourceBodyText(post.bodyText),
    actionable: post.actionable,
    attachments: dedupeSourceAttachments(post.attachments, ocrCache),
    googleDocLinks: post.googleDocLinks,
    aulaTarget: buildAulaJumpTarget({
      kind: "post",
      sourceKey,
      childName: post.childName,
      actionable: post.actionable,
      currentSelectedChild,
    }),
    matchedBy,
  };
}

export function buildUgeplanView(
  doc: UgeplanDocument,
  children: AulaChild[],
  matchedBy: SourceMessageView["matchedBy"],
  currentSelectedChild: string,
): SourceMessageView {
  const sourceKey = `uge:${doc.id}`;
  const childMatch = children.find((c) => c.id === doc.childId);
  const badges = [
    ...(childMatch?.className ? [childMatch.className] : []),
    doc.isoWeek,
    doc.provider,
  ];
  const formattedSections = doc.sections
    .map((s) => (s.heading ? `${s.heading}\n${s.body}` : s.body))
    .filter(Boolean)
    .join("\n\n");
  return {
    kind: "ugeplan",
    sourceKey,
    title: `Ugeplan ${doc.isoWeek} (${doc.provider})`,
    senderOrAuthor: doc.provider,
    childName: doc.childName,
    cohortBadges: [...new Set(badges)],
    publishedAt: null,
    bodyText: normalizeSourceBodyText(formattedSections || doc.plainText),
    weekKey: doc.weekKey,
    attachments: [],
    googleDocLinks: [],
    aulaTarget: buildAulaJumpTarget({
      kind: "ugeplan",
      sourceKey,
      childName: doc.childName,
      weekKey: doc.weekKey,
      currentSelectedChild,
    }),
    matchedBy,
  };
}

/** Fetches live thread detail via aula-thread-detail.ts and falls back cleanly to cache on error. */
export async function fetchLiveThreadExpansion(params: {
  bridge: TaskeroBridge;
  source: SourceMessageView;
  apiVersion: number;
}): Promise<{
  bodyText: string;
  attachments: AulaAttachment[];
  isSensitive403: boolean;
  fetchedLive: boolean;
  error?: string;
}> {
  const { source } = params;
  if (source.kind !== "thread" || !source.threadItem || source.isSensitive403) {
    return {
      bodyText: source.bodyText,
      attachments: source.attachments,
      isSensitive403: Boolean(source.isSensitive403),
      fetchedLive: false,
    };
  }
  const thread = source.threadItem;
  const apiUrl = `https://www.aula.dk/api/v${Math.max(22, params.apiVersion || 25)}`;
  try {
    const detail = await fetchThreadMessagesDetail({
      bridge: params.bridge,
      apiUrl,
      threadId: thread.threadId,
      rawThread: { id: thread.threadId },
      latestMessage: {
        id: thread.latestMessageId,
        sendDateTime: thread.publishedAt,
      },
      publishedAt: thread.publishedAt,
      initialBodyText: source.bodyText,
      initialAttachments: source.attachments,
    });
    return {
      bodyText: normalizeSourceBodyText(
        detail.bodyText.trim() ? detail.bodyText : source.bodyText,
      ),
      attachments: dedupeSourceAttachments(detail.attachments),
      isSensitive403: detail.isSensitive403,
      fetchedLive: true,
    };
  } catch (err) {
    return {
      bodyText: source.bodyText,
      attachments: source.attachments,
      isSensitive403: Boolean(source.isSensitive403),
      fetchedLive: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
