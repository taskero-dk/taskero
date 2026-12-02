import type { ExtractedAction } from "skole-parser";
import {
  type ActionTelemetryMeta,
  type AnonymizedNoiseRuleSummary,
  type AnonymizedNoiseSummary,
  classifyAiEngineKind,
  collectActiveProviders,
  inferActionProvenance,
  inferActionSourceChannel,
  type LearningTelemetryContext,
  readExtendedDiagnostics,
} from "../aula/telemetry-types.ts";
import {
  getBridgePlatform,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type {
  AulaChild,
  BetaReportTarget,
  TaskeroAppState,
  TaskeroPlatform,
} from "../types.ts";
import {
  buildAnonContextFromChildren,
  sanitizeDebugMetaForReport,
  scrubNoiseRuleStems,
  scrubReportDataValue,
  stripRawTextFields,
} from "./beta-report-scrub.ts";
import { createAnonContext, scrubText } from "./bundle-anonymizer.ts";
import {
  isPrivateSnapshotThread,
  sanitizeSyncSnapshotItemData,
} from "./bundle-privacy.ts";

export {
  buildAnonContextFromChildren,
  sanitizeDebugMetaForReport,
  scrubNoiseRuleStems,
  scrubReportDataValue,
  stripRawTextFields,
};

/** Builds base modal payload with recipient stripping and private thread redaction. */
export function buildModalBasePayload(
  target: BetaReportTarget,
  excludePrivateThreads: boolean,
): Record<string, unknown> {
  const cleanDebugMeta = sanitizeDebugMetaForReport(
    target.debugMeta,
    createAnonContext({ children: [] } as unknown as TaskeroAppState, false),
    false,
  );

  if (target.itemKind === "sync_snapshot") {
    return {
      itemData: sanitizeSyncSnapshotItemData(
        target.itemData,
        excludePrivateThreads,
      ),
      ...(cleanDebugMeta ? { debugMeta: cleanDebugMeta } : {}),
    };
  }

  if (
    target.itemKind === "thread" &&
    excludePrivateThreads &&
    isPrivateSnapshotThread({
      ...target.itemData,
      debugMeta: cleanDebugMeta ?? target.debugMeta,
    })
  ) {
    return {
      itemData: {
        ...target.itemData,
        subject: "[udeladt: privat 1:1-besked / kontaktbog]",
        bodyText: "[udeladt: privat 1:1-besked / kontaktbog]",
        excludedPrivateThread: true,
      },
      ...(cleanDebugMeta ? { debugMeta: cleanDebugMeta } : {}),
    };
  }

  return {
    itemData: target.itemData,
    ...(cleanDebugMeta ? { debugMeta: cleanDebugMeta } : {}),
  };
}

export interface TargetAnonymizedSnapshot {
  title: string;
  assignedChild: string | null;
  itemData: Record<string, unknown>;
  debugMeta: Record<string, unknown> | null;
}

export interface BetaReportTargetWithMeta extends BetaReportTarget {
  initialReasonCode?: string;
  isPrivateThreadSource?: boolean;
  learningContext?: LearningTelemetryContext;
  anonymizedSnapshot?: TargetAnonymizedSnapshot;
}

/** Builds a compact, zero-PII summary of the user's local noise-learning profile. */
export function buildAnonymizedNoiseSummary(
  state: TaskeroAppState,
  ctx = createAnonContext(state, true),
): AnonymizedNoiseSummary {
  const rules: AnonymizedNoiseRuleSummary[] = (
    state.noiseProfile?.learnedRules ?? []
  )
    .slice(0, 25)
    .map((r) => ({
      id: r.id,
      stems: scrubNoiseRuleStems(r.stems, state, ctx),
      source: r.source,
      matchCount: r.matchCount,
    }));
  return {
    dismissedCount: state.noiseProfile?.dismissedIds.length ?? 0,
    flagEventsCount: state.noiseProfile?.flagEvents.length ?? 0,
    learnedRules: rules,
  };
}

/** Builds non-PII learning telemetry context attached to every beta feedback payload. */
export function buildLearningTelemetryContext(params: {
  state: TaskeroAppState;
  bridge?: TaskeroBridge;
  platform?: TaskeroPlatform;
  action?: ExtractedAction;
  actionSourceKey?: string;
  missedChannel?: string;
  sourceProvider?: string;
  anonymize?: boolean;
}): LearningTelemetryContext {
  const { state, bridge, action } = params;
  const anonymize = params.anonymize !== false;
  const ctx = createAnonContext(state, anonymize);
  const extDiag = readExtendedDiagnostics(state);
  const platform =
    params.platform ?? (bridge ? getBridgePlatform(bridge) : "web");
  const rawEngine = state.diagnostics.aiEngine || "Dansk Hybrid-motor";
  const aiEngine = anonymize ? scrubText(ctx, rawEngine) : rawEngine;
  const modelFormat = extDiag.deviceInfo?.modelFormat ?? null;
  const backend = extDiag.deviceInfo?.backend ?? null;
  const providers = collectActiveProviders(state);
  if (params.sourceProvider && !providers.includes(params.sourceProvider)) {
    providers.push(params.sourceProvider);
  }

  let actionMeta: ActionTelemetryMeta | undefined;
  if (action) {
    const srcKey = params.actionSourceKey ?? state.actionSourceMap?.[action.id];
    actionMeta = {
      source: action.source,
      type: action.type,
      producedBy: inferActionProvenance(action, extDiag.actionProducedBy),
      sourceChannel: inferActionSourceChannel(srcKey, action.source),
    };
  }

  return {
    schemaVersion: 1,
    platform,
    aiEngine,
    aiEngineKind: classifyAiEngineKind(rawEngine, modelFormat),
    providers,
    modelFormat,
    backend,
    ...(actionMeta ? { actionMeta } : {}),
    ...(params.missedChannel ? { missedChannel: params.missedChannel } : {}),
    ...(params.sourceProvider ? { sourceProvider: params.sourceProvider } : {}),
    noiseProfile: buildAnonymizedNoiseSummary(state, ctx),
  };
}

/** Precomputes a state-scoped anonymized snapshot so modal submissions scrub all siblings & senders. */
export function buildAnonymizedTargetSnapshot(
  state: TaskeroAppState,
  target: BetaReportTarget,
): TargetAnonymizedSnapshot {
  const ctx = createAnonContext(state, true);
  return {
    title: scrubText(ctx, target.title),
    assignedChild: target.assignedChild
      ? scrubText(ctx, target.assignedChild)
      : null,
    itemData: scrubReportDataValue(target.itemData, ctx) as Record<
      string,
      unknown
    >,
    debugMeta: sanitizeDebugMetaForReport(target.debugMeta, ctx, true),
  };
}

/** Builds final privacy-scrubbed payload + metadata for BetaReportModal and quick-flag paths. */
export function buildBetaReportSubmissionFields(params: {
  target: BetaReportTarget;
  childrenList: AulaChild[];
  excludePrivateThreads: boolean;
  includeRawDetails: boolean;
  anonymize: boolean;
  expectedChild: string | null;
  note: string | null;
  platform: TaskeroPlatform;
}): {
  assignedChild: string | null;
  expectedChild: string | null;
  note: string | null;
  payload: Record<string, unknown>;
} {
  const { target, excludePrivateThreads, includeRawDetails, anonymize } =
    params;
  const metaTarget = target as BetaReportTargetWithMeta;
  const fallbackCtx = buildAnonContextFromChildren(
    params.childrenList,
    target,
    anonymize,
  );
  const snap = anonymize ? metaTarget.anonymizedSnapshot : undefined;

  let itemData: Record<string, unknown> = snap
    ? { ...snap.itemData }
    : ({ ...target.itemData } as Record<string, unknown>);
  let cleanDebugMeta = snap
    ? snap.debugMeta
    : sanitizeDebugMetaForReport(target.debugMeta, fallbackCtx, anonymize);

  if (target.itemKind === "sync_snapshot") {
    itemData = sanitizeSyncSnapshotItemData(itemData, excludePrivateThreads);
  } else if (
    target.itemKind === "thread" &&
    excludePrivateThreads &&
    isPrivateSnapshotThread({
      ...target.itemData,
      debugMeta: cleanDebugMeta ?? target.debugMeta,
    })
  ) {
    itemData = {
      ...itemData,
      subject: "[udeladt: privat 1:1-besked / kontaktbog]",
      bodyText: "[udeladt: privat 1:1-besked / kontaktbog]",
      excludedPrivateThread: true,
    };
  } else if (
    target.itemKind === "action" &&
    excludePrivateThreads &&
    (metaTarget.isPrivateThreadSource ||
      target.itemData.isPrivateThreadSource === true ||
      isPrivateSnapshotThread({
        subject: target.title,
        bodyText:
          typeof target.itemData.quote === "string"
            ? target.itemData.quote
            : "",
        debugMeta: cleanDebugMeta ?? target.debugMeta,
      }))
  ) {
    itemData = {
      ...itemData,
      quote: "[udeladt: privat 1:1-besked / kontaktbog]",
      excludedPrivateThread: true,
    };
    cleanDebugMeta = cleanDebugMeta
      ? { ...cleanDebugMeta, excludedPrivateThread: true }
      : null;
  }

  if (anonymize) {
    itemData = scrubReportDataValue(itemData, fallbackCtx) as Record<
      string,
      unknown
    >;
    if (cleanDebugMeta) {
      cleanDebugMeta = sanitizeDebugMetaForReport(
        cleanDebugMeta,
        fallbackCtx,
        true,
      );
    }
  }

  const basePayload: Record<string, unknown> = {
    itemData,
    ...(cleanDebugMeta ? { debugMeta: cleanDebugMeta } : {}),
  };
  const finalPayload = includeRawDetails
    ? basePayload
    : stripRawTextFields(basePayload);

  const rawProvider =
    typeof target.itemData.provider === "string"
      ? target.itemData.provider
      : undefined;
  const learningContext: LearningTelemetryContext = metaTarget.learningContext
    ? {
        ...metaTarget.learningContext,
        platform: metaTarget.learningContext.platform || params.platform,
      }
    : {
        schemaVersion: 1,
        platform: params.platform,
        aiEngine: "Dansk Hybrid-motor",
        aiEngineKind: "hybrid",
        providers: rawProvider ? [rawProvider] : [],
        modelFormat: null,
        backend: null,
        noiseProfile: {
          dismissedCount: 0,
          flagEventsCount: 0,
          learnedRules: [],
        },
      };

  finalPayload.anonymized = anonymize;
  finalPayload.learningContext = learningContext;

  const rawAssigned = snap ? snap.assignedChild : target.assignedChild;
  const assignedChild =
    anonymize && rawAssigned
      ? scrubText(fallbackCtx, rawAssigned)
      : rawAssigned;
  const expectedChild =
    anonymize && params.expectedChild
      ? scrubText(fallbackCtx, params.expectedChild)
      : params.expectedChild;
  const note =
    anonymize && params.note
      ? scrubText(fallbackCtx, params.note)
      : params.note;

  return {
    assignedChild,
    expectedChild,
    note,
    payload: finalPayload,
  };
}

export const NOISE_AUTO_SHARE_STORAGE_KEY = "taskero_auto_share_noise_v1";

export function enrichMissedActionPayload(
  payload: Record<string, unknown>,
  state: TaskeroAppState,
  platform: TaskeroPlatform,
): Record<string, unknown> {
  const ctx = payload.learningContext as LearningTelemetryContext | undefined;
  const missed = payload.missedItem as { channel?: string } | undefined;
  return {
    ...payload,
    learningContext: buildLearningTelemetryContext({
      state,
      platform,
      missedChannel: ctx?.missedChannel ?? missed?.channel,
      sourceProvider: ctx?.sourceProvider,
      anonymize: payload.anonymized !== false,
    }),
  };
}

export function readAutoShareNoisePref(
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    return (store?.getItem(NOISE_AUTO_SHARE_STORAGE_KEY) ?? "") === "1";
  } catch {
    return false;
  }
}

export function writeAutoShareNoisePref(
  enabled: boolean,
  storage?: Pick<Storage, "setItem" | "removeItem"> | null,
): void {
  try {
    const store =
      storage ?? (typeof localStorage !== "undefined" ? localStorage : null);
    if (!store) return;
    if (enabled) {
      store.setItem(NOISE_AUTO_SHARE_STORAGE_KEY, "1");
    } else if (typeof store.removeItem === "function") {
      store.removeItem(NOISE_AUTO_SHARE_STORAGE_KEY);
    } else {
      store.setItem(NOISE_AUTO_SHARE_STORAGE_KEY, "0");
    }
  } catch {
    // Ignore storage unavailability in sandboxed WebViews.
  }
}
