import { diffDaysIso, hashContent } from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaAttachment } from "../types.ts";
import {
  parseJsonObject,
  stripHtmlToText,
  toCopenhagenDateIso,
} from "./aula-text-utils.ts";

const AULA_MEDIA_HOST_RE =
  /^(?:media|multimedia|files|cdn|uploads|attachments|img|images)(?:[.-]|$)/i;
const AULA_MEDIA_PATH_RE =
  /^\/(?:[^/]+\/){0,2}(?:media|multimedia|files|uploads|attachments?|images?)(?:\/|$)/i;
const NON_MEDIA_EXT_RE = /\.(?:svg|ico|html?|css|js|json|xml)$/i;
const ATTACHMENT_OCR_CUE_RE =
  /(?<![\p{L}\d])(?:invitation\w*|fødselsdag\w*|foedselsdag\w*|tilmelding\w*|seddel|flyer|program|arrangement\w*|klassefest|forældrefest)(?![\p{L}\d])/iu;
const RECURRING_DIGEST_THREAD_RE =
  /^(?:ugebrev\w*|ugeplan\w*|nyhedsbrev\w*|madplan\w*|menuplan\w*)/iu;

/** Returns true for recurring multi-week digest threads where older messages carry stale bulletins. */
export function isRecurringDigestThread(subject: string): boolean {
  return RECURRING_DIGEST_THREAD_RE.test(subject.trim());
}

/** Returns true when a thread subject or body cues an invitation/flyer/program attachment worth OCR scanning. */
export function hasAttachmentOcrCue(
  subject: string,
  bodyText: string,
): boolean {
  return ATTACHMENT_OCR_CUE_RE.test(`${subject} ${bodyText}`);
}

/** Returns true when a cached thread needs an attachment refresh (stale URL or legacy pre-th2 zero-attachment check). */
export function needsThreadAttachmentRefresh(params: {
  reusePrev: boolean;
  prevThread?: {
    bodyText: string;
    actionable: boolean;
    attachments: AulaAttachment[];
    contentHash: string;
  };
  subject: string;
  attCache?: Record<string, string>;
  freshLmAttachments: AulaAttachment[];
  isExcluded: boolean;
  isEventThread: boolean;
}): boolean {
  const { prevThread } = params;
  if (!params.reusePrev || !prevThread || params.isExcluded) return false;
  const cue =
    params.isEventThread ||
    prevThread.actionable ||
    hasAttachmentOcrCue(params.subject, prevThread.bodyText);
  if (!cue) return false;
  if (
    prevThread.attachments.length === 0 &&
    !isRecurringDigestThread(params.subject) &&
    !prevThread.contentHash.startsWith("th2:")
  ) {
    return true;
  }
  if (!params.attCache) return false;
  return prevThread.attachments.some(
    (att) =>
      att.kind !== "other" &&
      !params.attCache?.[att.id] &&
      !params.freshLmAttachments.some(
        (fresh) => fresh.id === att.id && fresh.url.trim().length > 0,
      ),
  );
}

/** Returns true strictly for HTTPS media URLs hosted on aula.dk or *.aula.dk. */
export function isAllowedAulaInlineImageUrl(rawUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (host !== "aula.dk" && !host.endsWith(".aula.dk")) return false;
  if (host === "login.aula.dk") return false;
  if (NON_MEDIA_EXT_RE.test(u.pathname)) return false;
  if (
    /\/(?:assets|static|icons?|avatars?|favicons?|simplesaml)\//i.test(
      u.pathname,
    )
  ) {
    return false;
  }
  if (AULA_MEDIA_HOST_RE.test(host)) return true;
  if (AULA_MEDIA_PATH_RE.test(u.pathname)) return true;
  return (
    /\/api\/v\d+\/?$/i.test(u.pathname) &&
    /media|file|attachment/i.test(u.search)
  );
}

function inferInlineImageName(url: URL, tag: string, index: number): string {
  const seg = decodeURIComponent(
    url.pathname.split("/").filter(Boolean).pop() ?? "",
  ).trim();
  if (/\.(?:jpg|jpeg|png|webp|gif)$/i.test(seg)) {
    return seg.slice(0, 60);
  }
  const altMatch = /\balt\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag);
  const alt = (altMatch?.[1] ?? altMatch?.[2] ?? "").trim();
  if (alt && alt.length >= 2 && alt.length <= 40) {
    const cleanAlt = alt
      .replace(/\s+/g, "-")
      .replace(/[^a-zA-Z0-9æøåÆØÅ._-]/g, "");
    if (cleanAlt) return `${cleanAlt}.jpg`;
  }
  return `inline-billede-${index + 1}.jpg`;
}

/** Extracts allowlisted Aula inline <img src> tags as synthetic image attachments before HTML stripping. */
export function extractInlineAulaImageAttachments(
  html: unknown,
): AulaAttachment[] {
  if (typeof html !== "string" || !/<img\b/i.test(html)) return [];
  const out: AulaAttachment[] = [];
  const seenUrls = new Set<string>();
  const imgTagRe = /<img\b[^>]*>/gi;
  for (const tagMatch of html.matchAll(imgTagRe)) {
    const tag = tagMatch[0];
    const isTinyPixel =
      /\bwidth\s*=\s*["']?1["']?(?=[\s/>])/i.test(tag) &&
      /\bheight\s*=\s*["']?1["']?(?=[\s/>])/i.test(tag);
    if (isTinyPixel) continue;
    const srcMatch =
      /(?<![a-z0-9_-])src\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/i.exec(
        tag,
      );
    const rawSrc = (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? "")
      .replace(/&amp;/gi, "&")
      .trim();
    if (!rawSrc || !isAllowedAulaInlineImageUrl(rawSrc)) continue;
    if (seenUrls.has(rawSrc)) continue;
    seenUrls.add(rawSrc);
    const parsedUrl = new URL(rawSrc);
    out.push({
      id: `inline-${hashContent(rawSrc)}`,
      name: inferInlineImageName(parsedUrl, tag, out.length),
      kind: "image",
      url: rawSrc,
    });
  }
  return out;
}

/** Deduplicates Aula attachments by id and URL while preferring fresher non-empty URLs, formal metadata, and preserving cached ocrText. */
export function mergeAulaAttachments(
  existing: AulaAttachment[],
  incoming: AulaAttachment[],
): AulaAttachment[] {
  const byUrlIdx = new Map<string, number>();
  const byIdIdx = new Map<string, number>();
  const out: AulaAttachment[] = [];
  for (const att of [...existing, ...incoming]) {
    const urlKey = att.url.trim();
    const prevUrlIdx = urlKey ? byUrlIdx.get(urlKey) : undefined;
    if (prevUrlIdx !== undefined) {
      const prev = out[prevUrlIdx];
      if (prev) {
        const mergedOcr = prev.ocrText ?? att.ocrText;
        if (prev.id.startsWith("inline-") && !att.id.startsWith("inline-")) {
          byIdIdx.delete(prev.id);
          byIdIdx.set(att.id, prevUrlIdx);
          out[prevUrlIdx] = mergedOcr ? { ...att, ocrText: mergedOcr } : att;
        } else if (mergedOcr && !prev.ocrText) {
          out[prevUrlIdx] = { ...prev, ocrText: mergedOcr };
        }
      }
      continue;
    }
    const prevIdIdx = byIdIdx.get(att.id);
    if (prevIdIdx !== undefined) {
      const existingAtt = out[prevIdIdx];
      if (existingAtt) {
        const nextUrl = existingAtt.url.trim() ? existingAtt.url : att.url;
        const mergedOcr = existingAtt.ocrText ?? att.ocrText;
        out[prevIdIdx] = {
          ...existingAtt,
          url: nextUrl,
          ...(mergedOcr ? { ocrText: mergedOcr } : {}),
        };
        if (!existingAtt.url.trim() && urlKey) {
          byUrlIdx.set(urlKey, prevIdIdx);
        }
      }
      continue;
    }
    const idx = out.length;
    byIdIdx.set(att.id, idx);
    if (urlKey) byUrlIdx.set(urlKey, idx);
    out.push(att);
  }
  return out;
}

export function parseAulaAttachments(rawList: unknown): AulaAttachment[] {
  if (!Array.isArray(rawList)) return [];
  const out: AulaAttachment[] = [];
  for (const a of rawList) {
    if (!a || typeof a !== "object") continue;
    const rec = a as Record<string, unknown>;
    const fileObj =
      rec.file && typeof rec.file === "object"
        ? (rec.file as Record<string, unknown>)
        : rec.media &&
            typeof rec.media === "object" &&
            (rec.media as Record<string, unknown>).file &&
            typeof (rec.media as Record<string, unknown>).file === "object"
          ? ((rec.media as Record<string, unknown>).file as Record<
              string,
              unknown
            >)
          : {};
    const name = String(rec.name ?? fileObj.name ?? "bilag");
    const url = String(fileObj.url ?? "");
    if (!url) continue;
    const ext = name.toLowerCase().split(".").pop() ?? "";
    const kind: AulaAttachment["kind"] =
      ext === "pdf"
        ? "pdf"
        : ["jpg", "jpeg", "png", "webp", "gif"].includes(ext)
          ? "image"
          : "other";
    out.push({
      id: String(rec.id ?? fileObj.id ?? hashContent(`${name}|${url}`)),
      name,
      kind,
      url,
    });
  }
  return out;
}

export interface ThreadMessagesDetailResult {
  bodyText: string;
  attachments: AulaAttachment[];
  isSensitive403: boolean;
  extraRegarding: unknown[];
  extraRecipients: unknown[];
  rawMergedKeys: Record<string, unknown>;
}

function extractMessageContent(msg: Record<string, unknown>): {
  html: string;
  attachments: AulaAttachment[];
} {
  const html =
    msg.text && typeof msg.text === "object"
      ? String(
          (msg.text as Record<string, unknown>).html ??
            (msg.text as Record<string, unknown>).text ??
            "",
        )
      : String(msg.text ?? "");
  return {
    html,
    attachments: mergeAulaAttachments(
      parseAulaAttachments(msg.attachments),
      extractInlineAulaImageAttachments(html),
    ),
  };
}

export async function fetchThreadMessagesDetail(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  threadId: string;
  subject?: string;
  rawThread: Record<string, unknown>;
  latestMessage: Record<string, unknown>;
  publishedAt: string;
  initialBodyText: string;
  initialAttachments: AulaAttachment[];
}): Promise<ThreadMessagesDetailResult> {
  let bodyText = params.initialBodyText;
  let attachments = params.initialAttachments;
  let isSensitive403 = false;
  let extraRegarding: unknown[] = [];
  let extraRecipients: unknown[] = [];
  let rawMergedKeys: Record<string, unknown> = params.rawThread;

  const msgRes = await params.bridge.aulaHttpRequest({
    url: `${params.apiUrl}/?method=messaging.getMessagesForThread&threadId=${encodeURIComponent(params.threadId)}&page=0`,
    method: "GET",
    attachAulaToken: true,
  });
  const msgJson = parseJsonObject(msgRes.body);
  const statusObj =
    msgJson?.status && typeof msgJson.status === "object"
      ? (msgJson.status as Record<string, unknown>)
      : null;
  if (statusObj?.code === 403 || msgRes.status === 403) {
    isSensitive403 = true;
    bodyText = bodyText || "Følsom besked — åbn i Aula for at læse med MitID.";
    return {
      bodyText,
      attachments,
      isSensitive403,
      extraRegarding,
      extraRecipients,
      rawMergedKeys,
    };
  }

  const msgData =
    msgJson?.data && typeof msgJson.data === "object"
      ? (msgJson.data as Record<string, unknown>)
      : {};
  if (Array.isArray(msgData.regardingChildren)) {
    extraRegarding = msgData.regardingChildren;
  }
  if (Array.isArray(msgData.recipients)) {
    extraRecipients = [...extraRecipients, ...msgData.recipients];
  }
  rawMergedKeys = { ...params.rawThread, ...msgData };
  const msgs = Array.isArray(msgData.messages)
    ? (msgData.messages as Array<Record<string, unknown>>)
    : [];
  const latestDateIso =
    toCopenhagenDateIso(String(params.latestMessage.sendDateTime ?? "")) ??
    toCopenhagenDateIso(params.publishedAt);
  const threadSubject =
    params.subject ?? String(params.rawThread.subject ?? "");
  const recurringDigest = isRecurringDigestThread(threadSubject);
  const scanLimit = recurringDigest
    ? Math.min(msgs.length, 5)
    : Math.min(msgs.length, 25);
  let detailAttachments: AulaAttachment[] = [];
  const texts: string[] = [];
  for (let idx = 0; idx < scanLimit; idx += 1) {
    const m = msgs[idx];
    if (!m) continue;
    if (idx < 5) {
      if (Array.isArray(m.regardingChildren)) {
        extraRegarding = [...extraRegarding, ...m.regardingChildren];
      }
      if (Array.isArray(m.recipients)) {
        extraRecipients = [...extraRecipients, ...m.recipients];
      }
    }
    const mDateIso = toCopenhagenDateIso(String(m.sendDateTime ?? ""));
    const ageDiffDays =
      latestDateIso && mDateIso
        ? Math.abs(diffDaysIso(latestDateIso, mDateIso))
        : 0;
    const staleText = Boolean(latestDateIso && mDateIso) && ageDiffDays > 4;
    const keepAttachments = recurringDigest
      ? !staleText
      : !latestDateIso || !mDateIso || ageDiffDays <= 60;
    const { html: mHtml, attachments: msgAtts } = extractMessageContent(m);
    if (idx < 5 && !(staleText && texts.length > 0)) {
      const clean = stripHtmlToText(mHtml);
      if (clean && !staleText) texts.push(clean);
    }
    if (keepAttachments && msgAtts.length > 0) {
      detailAttachments = mergeAulaAttachments(detailAttachments, msgAtts);
    }
  }
  if (
    !recurringDigest &&
    params.rawThread.firstMessage &&
    typeof params.rawThread.firstMessage === "object"
  ) {
    const firstMsg = params.rawThread.firstMessage as Record<string, unknown>;
    const fmDateIso = toCopenhagenDateIso(String(firstMsg.sendDateTime ?? ""));
    const fmRecent =
      !latestDateIso ||
      !fmDateIso ||
      Math.abs(diffDaysIso(latestDateIso, fmDateIso)) <= 60;
    if (fmRecent) {
      const { attachments: fmAtts } = extractMessageContent(firstMsg);
      if (fmAtts.length > 0) {
        detailAttachments = mergeAulaAttachments(detailAttachments, fmAtts);
      }
    }
  }
  if (detailAttachments.length > 0) {
    attachments = mergeAulaAttachments(detailAttachments, attachments);
  }
  if (texts.length > 0) bodyText = texts.join("\n\n");

  return {
    bodyText,
    attachments,
    isSensitive403,
    extraRegarding,
    extraRecipients,
    rawMergedKeys,
  };
}
