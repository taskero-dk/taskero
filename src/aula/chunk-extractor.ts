import {
  buildCompactExtractionPrompt,
  buildTextExtractionPrompt,
  calendarEntryToAction,
  dedupeActions,
  type ExtractedAction,
  extractHeuristicActions,
  isActionableCalendarEntry,
  isLlmNoiseAction,
  isUsablePhotoOcrText,
  normalizeLlmOutput,
  normalizeOcrText,
  prepareTextChunks,
  selectActionDenseInput,
} from "skole-parser";
import { APP_VERSION_CODE } from "../auth/beta-feedback-api.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import {
  assignActionProvenance,
  buildChunkCacheHitPayload,
  buildChunkCacheKey,
  buildUnusablePhotoPayload,
  classifyNativeErrorReason,
  pruneExpiredActionsForToday,
} from "./chunk-cache-helpers.ts";
import { applyOnnxGateToChunk } from "./onnx-gate.ts";
import type { SyncChunkTelemetry } from "./sync-diagnostics.ts";
import type {
  ActionProvenance,
  LlmAbortReason,
  LlmChunkOutcome,
  LlmChunkTrace,
} from "./telemetry-types.ts";

export {
  boundChunkCache,
  isRecentForLocalLlm,
  pruneExpiredActionsForToday,
} from "./chunk-cache-helpers.ts";
export {
  buildLlmRunStats,
  createSyncChunkTelemetry,
  recordChunkTelemetry,
  type SyncChunkTelemetry,
} from "./sync-diagnostics.ts";
export type {
  ActionProvenance,
  LlmAbortReason,
  LlmChunkOutcome,
  LlmChunkTrace,
  LlmRunStats,
} from "./telemetry-types.ts";

export interface ChunkExtractionResult {
  actions: ExtractedAction[];
  cacheHit: boolean;
  cacheKey: string;
  engine: string;
  producedBy: ActionProvenance;
  actionProducedBy: Record<string, ActionProvenance>;
  llmOutcome?: LlmChunkOutcome;
  abortReason?: LlmAbortReason;
  llmError?: string;
  llmMs?: number;
  trace: LlmChunkTrace;
}

export async function extractChunkWithCache(params: {
  bridge: TaskeroBridge;
  text: string;
  todayIso: string;
  weekLabel: string;
  sourceLabel: string;
  sourceId?: string;
  child?: string;
  source: "prose" | "post" | "photo";
  normalizeOcr?: boolean;
  weekStartIso?: string;
  subjectHint?: string;
  publishedDateIso?: string;
  cache: Record<string, ExtractedAction[]>;
  useGemma: boolean;
  modelKey: string;
  telemetry?: SyncChunkTelemetry;
  allowLlm?: boolean;
  disallowReason?: LlmAbortReason;
  prevActionProducedBy?: Record<string, ActionProvenance>;
}): Promise<ChunkExtractionResult> {
  const sourceId = params.sourceId ?? params.sourceLabel;
  const anchorDateIso =
    params.weekStartIso ?? params.publishedDateIso ?? params.todayIso;
  const key = buildChunkCacheKey({
    ...params,
    anchorDateIso,
    versionCode: APP_VERSION_CODE,
  });
  const cached = params.cache[key];
  if (cached) {
    return buildChunkCacheHitPayload({
      cached,
      key,
      todayIso: params.todayIso,
      publishedDateIso: params.publishedDateIso,
      sourceId,
      source: params.source,
      normalizeOcr: params.normalizeOcr,
      charsIn: params.text.length,
      prevActionProducedBy: params.prevActionProducedBy,
      useGemma: params.useGemma,
    });
  }
  if (
    (params.source === "photo" || params.normalizeOcr) &&
    !isUsablePhotoOcrText(params.text)
  ) {
    params.cache[key] = [];
    return buildUnusablePhotoPayload(
      key,
      sourceId,
      params.text.length,
      params.source,
    );
  }
  const chunkText = params.normalizeOcr
    ? normalizeOcrText(params.text)
    : params.text;

  let actions: ExtractedAction[] = [];
  let engine = "Dansk Hybrid-motor";
  let llmOutcome: LlmChunkOutcome | undefined;
  let abortReason: LlmAbortReason | undefined;
  let llmError: string | undefined;
  let llmMs: number | undefined;
  let traceMs: number | undefined;
  let skipCacheWrite = false;
  let wasInputTruncated = false;
  let usedCalendarOnly = false;
  let usedOnnxGate = false;
  const calendarIds = new Set<string>();
  const llmIds = new Set<string>();
  const fallbackProv: ActionProvenance =
    params.source === "photo" || params.normalizeOcr ? "ocr" : "heuristic";
  let producedBy: ActionProvenance = fallbackProv;

  const canInvokeLlm =
    params.useGemma &&
    params.allowLlm !== false &&
    !params.telemetry?.llmAborted;

  if (params.useGemma && !canInvokeLlm) {
    skipCacheWrite = true;
    if (params.telemetry?.llmAborted) {
      llmOutcome = "aborted";
      abortReason = params.telemetry.abortReason ?? "native_error";
    } else if (params.disallowReason === "max_calls") {
      llmOutcome = "aborted";
      abortReason = "max_calls";
      if (params.telemetry) {
        params.telemetry.llmAborted = true;
        params.telemetry.abortReason ??= "max_calls";
      }
    }
  }

  const runHeuristicFallback = () =>
    extractHeuristicActions(chunkText, {
      today: params.todayIso,
      child: params.child,
      source: params.source,
      weekStartIso: params.weekStartIso,
      subjectHint: params.subjectHint,
      publishedDateIso: params.publishedDateIso,
    });

  if (canInvokeLlm) {
    const isGguf = params.modelKey.endsWith(".gguf");
    const isLitert = params.modelKey.endsWith(".litertlm");
    const chunkCap = isGguf
      ? 1100
      : params.modelKey === "apple-foundation-models"
        ? 2200
        : 2000;
    const isPhoto = params.source === "photo";
    const prep = isPhoto
      ? null
      : prepareTextChunks(chunkText, {
          today: anchorDateIso,
          child: params.child,
          kind: params.source === "post" ? "post" : "prose",
          maxChunkChars: chunkCap,
        });
    const calendarActions = (prep?.calendarEntries ?? [])
      .filter((e) => isActionableCalendarEntry(e.text))
      .map(calendarEntryToAction);
    for (const ca of calendarActions) calendarIds.add(ca.id);
    const fullJoined = prep?.chunks.map((c) => c.text).join("\n\n") ?? "";
    wasInputTruncated = isPhoto
      ? params.text.length > chunkCap
      : fullJoined.length > chunkCap;
    const llmInput = isPhoto
      ? params.text.slice(0, chunkCap)
      : selectActionDenseInput(prep?.chunks ?? [], chunkCap);

    if (llmInput.trim()) {
      const promptToday = params.publishedDateIso ?? params.todayIso;
      const promptArgs = {
        today: promptToday,
        weekLabel: params.weekLabel,
        sourceLabel: params.sourceLabel,
        chunkText: llmInput,
      };
      const prompt =
        isGguf || isLitert
          ? buildCompactExtractionPrompt(promptArgs)
          : buildTextExtractionPrompt(promptArgs);
      const t0 = Date.now();
      try {
        const gemma = await params.bridge.runLocalGemmaPrompt(prompt);
        llmMs = Math.max(0, Date.now() - t0);
        if (!gemma.available) {
          llmError = gemma.error ?? "Lokal AI utilgængelig";
          const reason = classifyNativeErrorReason(llmError, llmMs);
          llmOutcome = reason === "busy" ? "aborted" : "native_error";
          abortReason = reason;
          skipCacheWrite = true;
          if (params.telemetry) {
            params.telemetry.llmAborted = true;
            params.telemetry.abortReason ??= reason;
          }
        } else if (gemma.output) {
          const norm = normalizeLlmOutput(gemma.output, {
            today: promptToday,
            child: params.child,
            source: params.source,
            sourceText: llmInput,
            weekStartIso: params.weekStartIso,
            subjectHint: params.subjectHint,
            publishedDateIso: params.publishedDateIso,
            includePast: true,
          });
          const guarded = norm.actions.filter((a) => !isLlmNoiseAction(a));
          for (const g of guarded) llmIds.add(g.id);
          const merged = dedupeActions([...calendarActions, ...guarded]);
          if (norm.parseError) {
            const isSlowAbort = llmMs >= 35_000;
            if (params.telemetry && isSlowAbort) {
              params.telemetry.llmAborted = true;
              params.telemetry.abortReason ??= "slow_timeout";
            }
            if (merged.length > 0) {
              // Cache slow (>= 35s) salvaged results so next sync doesn't re-stall on the same chunk
              skipCacheWrite = !isSlowAbort;
              actions = dedupeActions([...merged, ...runHeuristicFallback()]);
              engine = `Lokal ${gemma.modelName ?? params.modelKey} + Hybrid`;
              llmOutcome = "salvaged_parse_error";
              llmError = norm.parseError;
              producedBy = "llm+hybrid";
            } else {
              // Cache slow (>= 35s) 0-salvage parse_error fallback so next sync doesn't re-stall
              skipCacheWrite = !isSlowAbort;
              llmOutcome = "parse_error";
              llmError = norm.parseError;
            }
          } else if (merged.length > 0) {
            const needsHybridSafetyNet =
              wasInputTruncated ||
              (params.source === "prose" && fullJoined.length > 900);
            if (needsHybridSafetyNet) {
              actions = dedupeActions([...merged, ...runHeuristicFallback()]);
              engine = wasInputTruncated
                ? `Lokal ${gemma.modelName ?? params.modelKey} + Hybrid`
                : `Lokal ${gemma.modelName ?? params.modelKey}`;
              producedBy = "llm+hybrid";
            } else {
              actions = merged;
              engine = `Lokal ${gemma.modelName ?? params.modelKey}`;
              producedBy = guarded.length > 0 ? "llm" : "calendar";
            }
            llmOutcome = "used";
          } else {
            llmOutcome = "empty";
          }
        } else {
          llmOutcome = "empty";
        }
      } catch (err) {
        llmMs = Math.max(0, Date.now() - t0);
        llmError = err instanceof Error ? err.message : String(err);
        const reason = classifyNativeErrorReason(llmError, llmMs);
        llmOutcome = reason === "busy" ? "aborted" : "native_error";
        abortReason = reason;
        skipCacheWrite = true;
        if (params.telemetry) {
          params.telemetry.llmAborted = true;
          params.telemetry.abortReason ??= reason;
        }
      }
    } else if (calendarActions.length > 0) {
      actions = dedupeActions(calendarActions);
      producedBy = "calendar";
      usedCalendarOnly = true;
    }
  }

  if (actions.length === 0) {
    actions = runHeuristicFallback();
    producedBy = fallbackProv;
    if (params.source !== "photo") {
      const onnxRes = await applyOnnxGateToChunk({
        bridge: params.bridge,
        text: chunkText,
        heuristicActions: actions,
        options: {
          today: params.todayIso,
          child: params.child,
          source: params.source,
          weekStartIso: params.weekStartIso,
          subjectHint: params.subjectHint,
          publishedDateIso: params.publishedDateIso,
        },
      });
      if (onnxRes.used) {
        actions = onnxRes.actions;
        usedOnnxGate = true;
        engine =
          onnxRes.backend === "CoreML"
            ? "Dansk Hybrid + Core ML"
            : "Dansk Hybrid + ONNX CPU";
        producedBy = "onnx+hybrid";
        traceMs = onnxRes.latencyMs;
      }
    }
  }

  if (!skipCacheWrite) {
    params.cache[key] = actions;
  }
  let pruned = pruneExpiredActionsForToday(
    actions,
    params.todayIso,
    params.publishedDateIso,
  );
  // Rescue expired-year LLM hallucinations (e.g. "9 DEC" -> 2025 instead of 2026) via deterministic heuristics.
  if (
    pruned.length === 0 &&
    actions.length > 0 &&
    (producedBy === "llm" || producedBy === "llm+hybrid")
  ) {
    const heur = pruneExpiredActionsForToday(
      runHeuristicFallback(),
      params.todayIso,
      params.publishedDateIso,
    );
    if (heur.length > 0) {
      pruned = heur;
      producedBy = fallbackProv;
      if (!skipCacheWrite) {
        params.cache[key] = heur;
      }
    }
  }
  const actionProducedBy = assignActionProvenance(
    pruned,
    producedBy,
    calendarIds,
    llmIds,
  );
  return {
    actions: pruned,
    cacheHit: false,
    cacheKey: key,
    engine,
    producedBy,
    actionProducedBy,
    ...(llmOutcome ? { llmOutcome } : {}),
    ...(abortReason ? { abortReason } : {}),
    ...(llmError ? { llmError } : {}),
    ...(llmMs !== undefined ? { llmMs } : {}),
    trace: {
      sourceId,
      source: params.source,
      charsIn: params.text.length,
      truncated: wasInputTruncated,
      cacheHit: false,
      ms: llmMs ?? traceMs ?? 0,
      outcome:
        llmOutcome ??
        (usedOnnxGate
          ? "onnx_gate"
          : usedCalendarOnly
            ? "calendar"
            : fallbackProv),
      actionCount: pruned.length,
    },
  };
}
