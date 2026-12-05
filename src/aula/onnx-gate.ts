import {
  applyOnnxGateToActions,
  type ExtractedAction,
  extractOnnxRescueCandidates,
  type HeuristicOptions,
  isHardAnchoredOnnxAction,
  type OnnxGateScore,
} from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";

const MAX_ONNX_BATCH = 32;

export interface OnnxChunkGateResult {
  actions: ExtractedAction[];
  used: boolean;
  backend?: "CPU" | "CoreML";
  latencyMs?: number;
  suppressedCount: number;
  rescuedCount: number;
}

/**
 * Runs a single batched CPU ONNX classification call for one prose/post chunk
 * and fuses precision shielding + recall rescue with deterministic `skole-parser`.
 */
export async function applyOnnxGateToChunk(params: {
  bridge: TaskeroBridge;
  text: string;
  heuristicActions: ExtractedAction[];
  options: HeuristicOptions;
}): Promise<OnnxChunkGateResult> {
  const classify = params.bridge.classifySentencesOnnx;
  if (typeof classify !== "function") {
    return {
      actions: params.heuristicActions,
      used: false,
      suppressedCount: 0,
      rescuedCount: 0,
    };
  }

  const unanchoredIndices: number[] = [];
  const texts: string[] = [];
  for (let i = 0; i < params.heuristicActions.length; i += 1) {
    const a = params.heuristicActions[i];
    if (!a || (a.source !== "prose" && a.source !== "post")) continue;
    if (isHardAnchoredOnnxAction(a)) continue;
    if (texts.length >= MAX_ONNX_BATCH) break;
    unanchoredIndices.push(i);
    texts.push((a.quote || a.title).trim());
  }

  const remainingBudget = Math.max(0, MAX_ONNX_BATCH - texts.length);
  const rescueCandidates =
    remainingBudget > 0
      ? extractOnnxRescueCandidates(
          params.text,
          params.options,
          params.heuristicActions,
        ).slice(0, remainingBudget)
      : [];
  for (const cand of rescueCandidates) {
    texts.push(cand.segment);
  }

  if (texts.length === 0) {
    return {
      actions: params.heuristicActions,
      used: false,
      suppressedCount: 0,
      rescuedCount: 0,
    };
  }

  let res: Awaited<ReturnType<typeof classify>>;
  try {
    res = await classify.call(params.bridge, texts);
  } catch {
    return {
      actions: params.heuristicActions,
      used: false,
      suppressedCount: 0,
      rescuedCount: 0,
    };
  }

  if (
    !res?.available ||
    !Array.isArray(res.results) ||
    res.results.length === 0
  ) {
    return {
      actions: params.heuristicActions,
      used: false,
      suppressedCount: 0,
      rescuedCount: 0,
    };
  }

  const heuristicGateScores: Array<OnnxGateScore | null> = new Array(
    params.heuristicActions.length,
  ).fill(null);
  for (let bi = 0; bi < unanchoredIndices.length; bi += 1) {
    const actIdx = unanchoredIndices[bi];
    const score = res.results[bi];
    if (actIdx !== undefined && score) {
      heuristicGateScores[actIdx] = score;
    }
  }

  const rescueOffset = unanchoredIndices.length;
  const rescueGateScores: Array<OnnxGateScore | null> = rescueCandidates.map(
    (_, ci) => res.results[rescueOffset + ci] ?? null,
  );

  const fused = applyOnnxGateToActions({
    heuristicActions: params.heuristicActions,
    heuristicGateScores,
    rescueCandidates,
    rescueGateScores,
    options: params.options,
    thresholds: {
      ...(typeof res.noiseThreshold === "number"
        ? { noiseThreshold: res.noiseThreshold }
        : {}),
      ...(typeof res.rescueThreshold === "number"
        ? { rescueThreshold: res.rescueThreshold }
        : {}),
    },
  });

  return {
    actions: fused.actions,
    used: true,
    ...(res.backend ? { backend: res.backend } : {}),
    ...(typeof res.latencyMs === "number" ? { latencyMs: res.latencyMs } : {}),
    suppressedCount: fused.suppressedCount,
    rescuedCount: fused.rescuedCount,
  };
}
