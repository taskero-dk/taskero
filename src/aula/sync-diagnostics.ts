import type { ExtractedAction } from "skole-parser";
import { isExternalFlyerGroups } from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaAttachment, AulaPostItem } from "../types.ts";
import { getIsoWeekString, parseJsonObject } from "./aula-text-utils.ts";
import type {
  ActionProvenance,
  LlmAbortReason,
  LlmChunkOutcome,
  LlmChunkTrace,
  LlmRunStats,
} from "./telemetry-types.ts";

export class AulaAuthExpiredError extends Error {
  constructor(message = "Aula-sessionen er udløbet — log ind med MitID igen.") {
    super(message);
    this.name = "AulaAuthExpiredError";
  }
}

export function isAulaAuthExpiredError(err: unknown): boolean {
  if (err instanceof AulaAuthExpiredError) return true;
  return (
    err instanceof Error && /sessionen er udløbet|401|403/i.test(err.message)
  );
}

export function inspectAulaHttpResponse(
  res: { status: number; body: string },
  channelLabel: string,
): {
  ok: boolean;
  json: Record<string, unknown> | null;
  warning: string | null;
} {
  const fail = (
    warning: string,
    json: Record<string, unknown> | null = null,
  ) => ({ ok: false, json, warning });
  if (res.status === 401 || res.status === 403)
    throw new AulaAuthExpiredError();
  if (res.status !== 200)
    return fail(`${channelLabel}: Aula HTTP ${res.status}`);
  const json = parseJsonObject(res.body);
  if (!json) return fail(`${channelLabel}: ugyldigt svar fra Aula`);
  const st =
    json.status && typeof json.status === "object"
      ? (json.status as Record<string, unknown>)
      : null;
  const code = typeof st?.code === "number" ? st.code : null;
  if (code === 401 || code === 403) throw new AulaAuthExpiredError();
  if (code !== null && code !== 0)
    return fail(`${channelLabel}: Aula fejl (kode ${code})`, json);
  return { ok: true, json, warning: null };
}

export interface SyncChunkTelemetry {
  cacheHits: number;
  cacheMisses: number;
  activeEngine: string;
  llmUsed: number;
  llmSalvagedParseErr: number;
  llmEmpty: number;
  llmParseErr: number;
  llmNativeErr: number;
  llmAbortedCount: number;
  llmTotalMs: number;
  firstLlmError: string | null;
  firstNativeError: string | null;
  llmAborted: boolean;
  abortReason: LlmAbortReason | null;
  chunks: LlmChunkTrace[];
}

export interface RecordedChunkTelemetryInput {
  cacheHit: boolean;
  engine: string;
  llmOutcome?: LlmChunkOutcome;
  abortReason?: LlmAbortReason;
  llmError?: string;
  llmMs?: number;
  trace?: LlmChunkTrace;
}

export function createSyncChunkTelemetry(): SyncChunkTelemetry {
  return {
    cacheHits: 0,
    cacheMisses: 0,
    activeEngine: "Dansk Hybrid-motor",
    llmUsed: 0,
    llmSalvagedParseErr: 0,
    llmEmpty: 0,
    llmParseErr: 0,
    llmNativeErr: 0,
    llmAbortedCount: 0,
    llmTotalMs: 0,
    firstLlmError: null,
    firstNativeError: null,
    llmAborted: false,
    abortReason: null,
    chunks: [],
  };
}

const OUTCOME_KEY = {
  used: "llmUsed",
  salvaged_parse_error: "llmSalvagedParseErr",
  empty: "llmEmpty",
  parse_error: "llmParseErr",
  native_error: "llmNativeErr",
  aborted: "llmAbortedCount",
} as const;

export function recordChunkTelemetry(
  telemetry: SyncChunkTelemetry,
  res: RecordedChunkTelemetryInput,
): void {
  telemetry.cacheHits += res.cacheHit ? 1 : 0;
  telemetry.cacheMisses += res.cacheHit ? 0 : 1;
  if (
    res.engine.startsWith("Lokal") ||
    (/(?:ONNX|Core ML)/.test(res.engine) &&
      !telemetry.activeEngine.startsWith("Lokal"))
  )
    telemetry.activeEngine = res.engine;
  if (res.llmMs) telemetry.llmTotalMs += res.llmMs;
  if (res.llmOutcome) telemetry[OUTCOME_KEY[res.llmOutcome]] += 1;
  if (res.llmOutcome === "aborted") telemetry.llmAborted = true;
  if (res.abortReason && !telemetry.abortReason)
    telemetry.abortReason = res.abortReason;
  if (res.llmError && !telemetry.firstLlmError)
    telemetry.firstLlmError = res.llmError;
  if (
    res.llmOutcome === "native_error" &&
    res.llmError &&
    !telemetry.firstNativeError
  )
    telemetry.firstNativeError = res.llmError;
  if (res.trace && telemetry.chunks.length < 60)
    telemetry.chunks.push(res.trace);
}

export function buildLlmRunStats(telemetry: SyncChunkTelemetry): LlmRunStats {
  return {
    used: telemetry.llmUsed,
    salvagedParseErr: telemetry.llmSalvagedParseErr,
    empty: telemetry.llmEmpty,
    parseErr: telemetry.llmParseErr,
    nativeErr: telemetry.llmNativeErr,
    aborted: telemetry.llmAbortedCount,
    abortReason: telemetry.abortReason,
    totalMs: telemetry.llmTotalMs,
  };
}

const MENU_CHANGE_CUE_RE = /(?<![\p{L}\d])(?:aflys|lukket|ændr|ingen\s+mad)/iu;
const MENU_TITLE_RE =
  /(?<![\p{L}\d])(?:menu|menuplan|ugemenu|madplan|ugens\s+(?:menu|mad)|frokostmenu|skolemad\s+uge|madordning\w*\s+uge)(?![\p{L}\d])/iu;
const MENU_FILENAME_RE = /(?:menu|madplan|ugemenu)/iu;
const MENU_WEEK_RE =
  /(?:(?<![\p{L}\d])uge\s*(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?|(?:menu|madplan|ugemenu)[_-]?(?:uge[_-]?)?(\d{1,2}))(?!\d)/giu;

function isPastMenuWeek(text: string, thisWeek?: string, todayIso?: string) {
  const iso =
    thisWeek ??
    (todayIso ? getIsoWeekString(new Date(`${todayIso}T12:00:00Z`)) : "");
  const cur = Number(/-W(\d{2})$/.exec(iso)?.[1] ?? 0);
  if (!cur) return false;
  let saw = false;
  for (const m of text.matchAll(MENU_WEEK_RE)) {
    for (const w of [m[1], m[2], m[3]].map(Number)) {
      if (w < 1 || w > 53) continue;
      saw = true;
      if (!(cur <= 8 && w >= 45) && ((cur >= 45 && w <= 8) || w >= cur))
        return false;
    }
  }
  return saw;
}

/** Skips menu attachment OCR unless title/body announces a change in a non-past week. */
export function shouldSkipMenuAttachmentOcr(post: {
  isMenu: boolean;
  title: string;
  bodyText: string;
  attachments?: Array<{ name: string; kind?: string }>;
  thisWeek?: string;
  todayIso?: string;
}): boolean {
  const media = (post.attachments ?? []).filter((a) => a.kind !== "other");
  const allMenu =
    media.length > 0 && media.every((a) => MENU_FILENAME_RE.test(a.name));
  if (!post.isMenu && !MENU_TITLE_RE.test(post.title) && !allMenu) return false;
  if (
    isPastMenuWeek(
      `${post.title} ${media.map((a) => a.name).join(" ")}`,
      post.thisWeek,
      post.todayIso,
    )
  )
    return true;
  return !MENU_CHANGE_CUE_RE.test(`${post.title}\n${post.bodyText}`);
}

export type AttachmentOcrRunChunk = (chunkParams: {
  text: string;
  weekLabel: string;
  sourceLabel: string;
  sourceId?: string;
  child?: string;
  source: "photo" | "prose";
  normalizeOcr?: boolean;
  subjectHint?: string;
  publishedDateIso?: string;
  useGemma?: boolean;
  modelKey?: string;
}) => Promise<{
  actions: ExtractedAction[];
  actionProducedBy?: Record<string, ActionProvenance>;
}>;

export interface AttachmentOcrParams {
  attachments: AulaAttachment[];
  sourceKey: string;
  childName?: string;
  subjectHint?: string;
  parentText?: string;
  pubIso?: string;
  isRecent: boolean;
  dropUndated?: boolean;
  maxUncachedImages?: number;
  skip?: boolean;
  bridge: TaskeroBridge;
  attCache: Record<string, string>;
  attBudget: number;
  thisWeek: string;
  todayIso?: string;
  runChunk: AttachmentOcrRunChunk;
  actionSourceMap: Record<string, string>;
  actionProducedBy?: Record<string, ActionProvenance>;
  extracted: ExtractedAction[];
}

/** Runs bounded attachment OCR for a thread or post, caching text and stamping provenance. */
export async function processAttachmentOcr(
  params: AttachmentOcrParams,
): Promise<number> {
  const { attachments, bridge, attCache, sourceKey } = params;
  let budget = params.attBudget;
  if (params.skip || attachments.length === 0) return budget;
  const imgCount = attachments.filter((a) => a.kind === "image").length;
  const imgCap =
    params.maxUncachedImages ?? (imgCount >= 5 ? 2 : Number.POSITIVE_INFINITY);
  const parentChange = MENU_CHANGE_CUE_RE.test(
    params.parentText ?? params.subjectHint ?? "",
  );
  let uncachedImgs = 0;

  for (const att of attachments) {
    if (att.kind === "other") continue;
    if (
      MENU_FILENAME_RE.test(att.name) &&
      (!parentChange ||
        isPastMenuWeek(att.name, params.thisWeek, params.todayIso))
    )
      continue;
    let ocr = attCache[att.id];
    if (!ocr && budget > 0) {
      if (att.kind === "image" && uncachedImgs >= imgCap) continue;
      budget -= 1;
      if (att.kind === "image") uncachedImgs += 1;
      const res = await bridge.extractImageOrPdfText({
        remoteUrl: att.url,
        mimeType: att.kind === "pdf" ? "application/pdf" : "image/jpeg",
        fileName: att.name,
      });
      if (res.ok && res.text.trim()) attCache[att.id] = ocr = res.text.trim();
    }
    if (!ocr) continue;
    att.ocrText = ocr;
    const isPdf = att.kind === "pdf";
    const r = await params.runChunk({
      text: ocr,
      weekLabel: params.thisWeek,
      sourceLabel: att.name,
      sourceId: `${sourceKey}#att:${att.id}`,
      child: params.childName,
      source: isPdf ? "prose" : "photo",
      ...(isPdf ? { normalizeOcr: true } : {}),
      ...(params.subjectHint ? { subjectHint: params.subjectHint } : {}),
      publishedDateIso: params.pubIso,
      ...(params.isRecent ? {} : { useGemma: false, modelKey: "heuristic" }),
    });
    const out = params.dropUndated
      ? r.actions.filter((a) => Boolean(a.date || a.deadline))
      : r.actions;
    for (const a of out) {
      params.actionSourceMap[a.id] = sourceKey;
      if (params.actionProducedBy)
        params.actionProducedBy[a.id] = r.actionProducedBy?.[a.id] ?? "ocr";
    }
    params.extracted.push(...out);
  }
  return budget;
}

export async function processPostAttachmentOcr(
  params: Omit<
    AttachmentOcrParams,
    "attachments" | "sourceKey" | "pubIso" | "isRecent" | "skip"
  > & {
    post: AulaPostItem;
    postPubIso: string | undefined;
    postRecent: boolean;
  },
): Promise<number> {
  const { post, postPubIso, postRecent, ...rest } = params;
  const imgCount = post.attachments.filter((a) => a.kind === "image").length;
  return processAttachmentOcr({
    ...rest,
    attachments: post.attachments,
    sourceKey: `post:${post.postId}`,
    childName: post.childName,
    subjectHint: post.title,
    parentText: `${post.title}\n${post.bodyText}`,
    pubIso: postPubIso,
    isRecent: postRecent,
    maxUncachedImages: imgCount >= 4 ? 2 : undefined,
    skip:
      isExternalFlyerGroups(post.groups) ||
      shouldSkipMenuAttachmentOcr({
        ...post,
        thisWeek: rest.thisWeek,
        todayIso: rest.todayIso,
      }),
  });
}

export type SyncChannelStatus = "ok" | "partial";

export type SyncChannelStatuses = Partial<
  Record<"presence" | "calendar" | "inbox" | "weekplans", SyncChannelStatus>
>;

export function buildSyncChannels(
  providers: string[],
  s?: SyncChannelStatuses,
): string[] {
  const f = (l: string, st?: SyncChannelStatus) =>
    st === "partial" ? `${l} (partial)` : l;
  return [
    f("Tilstedeværelse", s?.presence),
    f("Skema, Samtaler & Fødselsdage", s?.calendar),
    f("Stille Indbakke & Opslag", s?.inbox),
    ...(providers.length > 0
      ? [f(`Ugeplaner (${providers.join(", ")})`, s?.weekplans)]
      : []),
  ];
}

export function appendLlmSummaryLogs(params: {
  log: (msg: string) => void;
  telemetry: SyncChunkTelemetry;
  useGemma: boolean;
  lowRamBackground: boolean;
  modelKey: string;
}): void {
  const { log, telemetry: t, useGemma, lowRamBackground, modelKey } = params;
  if (t.cacheMisses === 0) log("Ingen nye tekster — 0 AI-kald");
  else if (lowRamBackground)
    log("Baggrund: lav RAM — brugte hurtig dansk hybrid-motor på nyt");
  else if (useGemma && t.llmUsed > 0)
    log(`Nyt indhold: lokal AI kørt kun på ${t.llmUsed} nye dele`);
  const llmAttempts =
    t.llmUsed +
    t.llmSalvagedParseErr +
    t.llmEmpty +
    t.llmParseErr +
    t.llmNativeErr +
    t.llmAbortedCount;
  if (!useGemma || llmAttempts === 0) return;
  const llmSec = (Math.round(t.llmTotalMs / 100) / 10).toFixed(1);
  const totalParseErr = t.llmParseErr + t.llmSalvagedParseErr;
  const salvageNote =
    t.llmSalvagedParseErr > 0
      ? ` (${t.llmSalvagedParseErr} delvist reddet)`
      : "";
  const abortNote =
    t.llmAbortedCount > 0 || t.abortReason
      ? `, ${t.llmAbortedCount} afbrudt${t.abortReason ? ` (${t.abortReason})` : ""}`
      : "";
  log(
    `Lokal AI (${modelKey}): ${t.llmUsed} brugt, ${t.llmEmpty} tom->hybrid, ${totalParseErr} parsefejl${salvageNote}, ${t.llmNativeErr} motorfejl${abortNote} (${llmSec}s)`,
  );
  if (t.firstLlmError) log(`Lokal AI fejl: ${t.firstLlmError}`);
}
