import {
  addDaysIso,
  diffDaysIso,
  type ExtractedAction,
  hashContent,
  resolveRecurringMonthlyWeekday,
} from "skole-parser";
import type {
  ActionProvenance,
  LlmAbortReason,
  LlmChunkTrace,
} from "./telemetry-types.ts";

/** Builds the chunk extraction cache key, including the next occurrence of any recurring monthly rule so it rolls over next month. */
export function buildChunkCacheKey(params: {
  versionCode: number;
  modelKey: string;
  anchorDateIso: string;
  todayIso: string;
  subjectHint?: string | undefined;
  child?: string | undefined;
  source: "prose" | "post" | "photo";
  normalizeOcr?: boolean | undefined;
  text: string;
}): string {
  const monthlyOccurrence = resolveRecurringMonthlyWeekday(
    params.text,
    params.todayIso,
  );
  const monthlyTag = monthlyOccurrence ? `|m:${monthlyOccurrence}` : "";
  const ocrTag = params.normalizeOcr ? "|ocr" : "";
  return hashContent(
    `v4-b${params.versionCode}|${params.modelKey}|${params.anchorDateIso}${monthlyTag}${ocrTag}|${params.subjectHint ?? ""}|${params.child ?? ""}|${params.source}|${params.text}`,
  );
}

export function isRecentForLocalLlm(
  publishedDateIso: string | undefined,
  todayIso: string,
  maxAgeDays = 10,
): boolean {
  if (!publishedDateIso) return true;
  try {
    return diffDaysIso(todayIso, publishedDateIso) <= maxAgeDays;
  } catch {
    return true;
  }
}

export function boundChunkCache(
  cache: Record<string, ExtractedAction[]>,
  touchedKeys: Set<string>,
  maxEntries = 160,
): Record<string, ExtractedAction[]> {
  const bounded: Record<string, ExtractedAction[]> = {};
  let count = 0;
  for (const k of touchedKeys) {
    const val = cache[k];
    if (val) {
      bounded[k] = val;
      count += 1;
    }
  }
  const allKeys = Object.keys(cache);
  for (let i = allKeys.length - 1; i >= 0 && count < maxEntries; i -= 1) {
    const k = allKeys[i];
    if (k && !bounded[k] && cache[k]) {
      bounded[k] = cache[k];
      count += 1;
    }
  }
  return bounded;
}

function maxIsoDate(a: string | null, b: string | null): string | null {
  if (a && b) return a >= b ? a : b;
  return a ?? b;
}

export function pruneExpiredActionsForToday(
  actions: ExtractedAction[],
  todayIso: string,
  publishedDateIso?: string,
): ExtractedAction[] {
  let isStalePublished = false;
  if (publishedDateIso) {
    try {
      isStalePublished = diffDaysIso(todayIso, publishedDateIso) >= 3;
    } catch {
      isStalePublished = false;
    }
  }
  return actions.filter((action) => {
    const latest = maxIsoDate(action.date, action.deadline);
    if (latest !== null) return latest >= todayIso;
    if (isStalePublished && action.type === "aendring") return false;
    return true;
  });
}

export function findLegacyCachedActions(
  cache: Record<string, ExtractedAction[]>,
  params: {
    modelKey: string;
    todayIso: string;
    publishedDateIso?: string;
    subjectHint?: string;
    child?: string;
    source: "prose" | "post" | "photo";
    text: string;
  },
): { legacyKey: string; actions: ExtractedAction[] } | null {
  const days = [params.todayIso];
  try {
    days.push(addDaysIso(params.todayIso, -1));
  } catch {
    // Ignore non-ISO dates in fixtures
  }
  for (const day of days) {
    const legacyKey = hashContent(
      `${params.modelKey}|${day}|${params.publishedDateIso ?? ""}|${params.subjectHint ?? ""}|${params.child ?? ""}|${params.source}|${params.text}`,
    );
    const cached = cache[legacyKey];
    if (cached) return { legacyKey, actions: cached };
  }
  return null;
}

export function classifyNativeErrorReason(
  msg: string,
  llmMs: number,
): LlmAbortReason {
  if (/arbejder stadig|still running|busy|optaget/i.test(msg)) return "busy";
  if (llmMs >= 35_000 || /tidsgrænse|timeout|timed out/i.test(msg)) {
    return "slow_timeout";
  }
  return "native_error";
}

export function assignActionProvenance(
  actions: ExtractedAction[],
  defaultProvenance: ActionProvenance,
  calendarIds: Set<string>,
  llmIds: Set<string>,
): Record<string, ActionProvenance> {
  const out: Record<string, ActionProvenance> = {};
  for (const a of actions) {
    if (calendarIds.has(a.id) && !llmIds.has(a.id)) {
      out[a.id] = "calendar";
    } else if (a.source === "calendar") {
      out[a.id] = "calendar";
    } else {
      out[a.id] = defaultProvenance;
    }
  }
  return out;
}

export function buildChunkCacheHitPayload(params: {
  cached: ExtractedAction[];
  key: string;
  todayIso: string;
  publishedDateIso?: string;
  sourceId: string;
  source: "prose" | "post" | "photo";
  normalizeOcr?: boolean;
  charsIn: number;
  prevActionProducedBy?: Record<string, ActionProvenance>;
  useGemma?: boolean;
}): {
  actions: ExtractedAction[];
  cacheHit: true;
  cacheKey: string;
  engine: string;
  producedBy: ActionProvenance;
  actionProducedBy: Record<string, ActionProvenance>;
  trace: LlmChunkTrace;
} {
  const pruned = pruneExpiredActionsForToday(
    params.cached,
    params.todayIso,
    params.publishedDateIso,
  );
  const fallbackProv: ActionProvenance =
    params.source === "photo" || params.normalizeOcr ? "ocr" : "heuristic";
  const actionProducedBy: Record<string, ActionProvenance> = {};
  for (const a of pruned) {
    const prev = params.prevActionProducedBy?.[a.id];
    actionProducedBy[a.id] =
      params.useGemma === false && (prev === "llm" || prev === "llm+hybrid")
        ? fallbackProv
        : (prev ?? fallbackProv);
  }
  const firstId = pruned[0]?.id;
  const firstProv: ActionProvenance =
    (firstId ? actionProducedBy[firstId] : undefined) ?? fallbackProv;
  return {
    actions: pruned,
    cacheHit: true,
    cacheKey: params.key,
    engine: "Hash-cache",
    producedBy: firstProv,
    actionProducedBy,
    trace: {
      sourceId: params.sourceId,
      source: params.source,
      charsIn: params.charsIn,
      truncated: false,
      cacheHit: true,
      ms: 0,
      outcome: "cache_hit",
      actionCount: pruned.length,
    },
  };
}

/** Builds the deterministic empty OCR payload for unusable/short scanned text. */
export function buildUnusablePhotoPayload(
  key: string,
  sourceId: string,
  charsIn: number,
  source: "prose" | "post" | "photo" = "photo",
): {
  actions: ExtractedAction[];
  cacheHit: false;
  cacheKey: string;
  engine: string;
  producedBy: ActionProvenance;
  actionProducedBy: Record<string, ActionProvenance>;
  trace: LlmChunkTrace;
} {
  return {
    actions: [],
    cacheHit: false,
    cacheKey: key,
    engine: "Dansk Hybrid-motor",
    producedBy: "ocr",
    actionProducedBy: {},
    trace: {
      sourceId,
      source,
      charsIn,
      truncated: false,
      cacheHit: false,
      ms: 0,
      outcome: "ocr",
      actionCount: 0,
    },
  };
}
