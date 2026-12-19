import { addDaysIso } from "skole-parser";
import {
  type DeviceLlmRuntimeInfo,
  type ExtendedSyncDiagnostics,
  getDeviceAndLlmInfoSafe,
  inferActionProvenance,
  readExtendedDiagnostics,
} from "../aula/telemetry-types.ts";
import {
  getBridgePlatform,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import {
  isManualReminderAction,
  isManualReminderActionId,
} from "../manual/manual-reminders-types.ts";
import type { TaskeroAppState, TaskeroPlatform } from "../types.ts";
import { scrubNoiseRuleStems } from "./beta-report-scrub.ts";
import {
  type AnonContext,
  classToken,
  createAnonContext,
  groupToken,
  institutionCodeToken,
  institutionToken,
  personToken,
  scrubSourceId,
  scrubText,
} from "./bundle-anonymizer.ts";
import {
  anonEntityId,
  buildScrubbedDeviceInfo,
  scrubDiagnosticLogLine,
  scrubProviderDiagnostics,
  tokenizeSourceKey,
  tokenizeUgeplanId,
} from "./bundle-id-tokens.ts";
import {
  type BundleTier,
  DEFAULT_BUNDLE_TIERS,
  filterOmittedThreadAttachments,
  isPrivateSnapshotThread,
  sanitizeSyncSnapshotItemData,
  scrubDebugMeta,
  summarizeSfoHistory,
  trimUgeplanPreservingActionLines,
} from "./bundle-privacy.ts";

export {
  isPrivateSnapshotThread,
  sanitizeSyncSnapshotItemData,
  trimUgeplanPreservingActionLines,
};

const MAX_BUNDLE_BYTES = 108_000;

export interface BenchmarkBundleOptions {
  excludePrivateThreads?: boolean;
  deviceInfo?: DeviceLlmRuntimeInfo | null;
  platform?: TaskeroPlatform;
  modelFormat?: DeviceLlmRuntimeInfo["modelFormat"];
  note?: string | null;
}

const APPLE_MODEL_RE = /(?:iphone|ipad|ipod|\bios\b)/i;
const APPLE_ENGINE_RE = /apple\s*intelligence|foundation\s*-?\s*models/i;

/** Resolves bundle platform from explicit options, device info, or extended diagnostics. */
export function resolveBundlePlatform(
  opts: BenchmarkBundleOptions,
  extOrDev?: DeviceLlmRuntimeInfo | ExtendedSyncDiagnostics | null,
  extAiEngine?: string | null,
): TaskeroPlatform {
  if (opts.platform === "ios" || opts.platform === "android") {
    return opts.platform;
  }
  const extDiag =
    extOrDev && typeof extOrDev === "object" && "aiEngine" in extOrDev
      ? extOrDev
      : null;
  const dev =
    opts.deviceInfo ??
    (extDiag ? extDiag.deviceInfo : (extOrDev as DeviceLlmRuntimeInfo | null));
  const isWeb = opts.platform === "web";
  const targetDev = isWeb ? opts.deviceInfo : dev;
  const ai =
    extAiEngine ?? (opts.deviceInfo || isWeb ? null : extDiag?.aiEngine);
  if (
    opts.modelFormat === "foundation-models" ||
    targetDev?.modelFormat === "foundation-models" ||
    targetDev?.backend === "ANE" ||
    targetDev?.activeModelKey === "apple-foundation-models" ||
    /apple/i.test(targetDev?.manufacturer ?? "") ||
    APPLE_MODEL_RE.test(targetDev?.model ?? "") ||
    APPLE_ENGINE_RE.test(ai ?? "")
  ) {
    return "ios";
  }
  if (opts.platform) return opts.platform;
  return dev && dev.sdkInt > 0 ? "android" : "web";
}

function utf8Bytes(val: unknown): number {
  return new TextEncoder().encode(JSON.stringify(val)).byteLength;
}

const optScrub = (ctx: AnonContext, val: string | null | undefined) =>
  val ? scrubText(ctx, val) : null;

function assembleBundle(
  state: TaskeroAppState,
  todayIso: string,
  ctx: AnonContext,
  tier: BundleTier,
  opts: BenchmarkBundleOptions,
): Record<string, unknown> {
  const extDiag = readExtendedDiagnostics(state);
  const schemaMap = new Map<string, string>();
  const excludePrivate = opts.excludePrivateThreads !== false;

  const omittedThreadIds = new Set<string>();
  const visibleThreads = excludePrivate
    ? state.threads.filter((th) => {
        if (!isPrivateSnapshotThread(th)) return true;
        omittedThreadIds.add(th.threadId);
        return false;
      })
    : state.threads;
  const nonManualActions = state.actions.filter(
    (a) =>
      !isManualReminderAction(a) &&
      state.actionSourceMap?.[a.id] !== "manual_reminder",
  );
  const selectedActions = (
    excludePrivate
      ? nonManualActions.filter((a) => {
          const src = state.actionSourceMap?.[a.id];
          return !src?.startsWith("th:") || !omittedThreadIds.has(src.slice(3));
        })
      : nonManualActions
  ).slice(0, tier.actionCap);
  const actionSourceMap: Record<string, string> = {};
  const actionProducedBy: Record<string, string> = {};
  for (const a of selectedActions) {
    const srcKey = state.actionSourceMap?.[a.id];
    if (srcKey) actionSourceMap[a.id] = tokenizeSourceKey(ctx, srcKey);
    actionProducedBy[a.id] = inferActionProvenance(a, extDiag.actionProducedBy);
  }

  const weekEndIso = addDaysIso(todayIso, 6);
  const lessons = state.lessons
    .filter((l) => l.date >= todayIso && l.date <= weekEndIso)
    .slice(0, tier.lessonCap)
    .map((l) => ({
      child: optScrub(ctx, l.child),
      date: l.date,
      subject: scrubText(ctx, l.subject),
      ...(l.note ? { note: scrubText(ctx, l.note) } : {}),
    }));

  const attCache = Object.fromEntries(
    filterOmittedThreadAttachments(
      state.attachmentTextCache,
      state.threads,
      state.actionSourceMap,
      omittedThreadIds,
    )
      .slice(0, tier.attCap)
      .map(([k, v]) => [
        anonEntityId(ctx, "ATT", k),
        scrubText(ctx, v).slice(0, tier.attCharCap),
      ]),
  );

  const threads = visibleThreads.slice(0, tier.threadCap).map((th) => ({
    threadId: anonEntityId(ctx, "TH", th.threadId),
    subject: scrubText(ctx, th.subject),
    publishedAt: th.publishedAt,
    sender: personToken(ctx, th.sender),
    childName: optScrub(ctx, th.childName),
    bodyText: scrubText(ctx, th.bodyText).slice(0, tier.bodyCap),
    attachments: (th.attachments ?? []).map((a) => ({
      id: anonEntityId(ctx, "ATT", a.id),
      kind: a.kind,
    })),
    debugMeta: scrubDebugMeta(ctx, th.debugMeta, schemaMap),
  }));

  const posts = state.posts.slice(0, tier.postCap).map((p) => ({
    postId: anonEntityId(ctx, "POST", p.postId),
    title: scrubText(ctx, p.title),
    publishedAt: p.publishedAt,
    institution: institutionToken(ctx, p.institution),
    groups: p.groups.map((g) => groupToken(ctx, g)),
    childName: optScrub(ctx, p.childName),
    bodyText: scrubText(ctx, p.bodyText).slice(0, tier.bodyCap),
    debugMeta: scrubDebugMeta(ctx, p.debugMeta, schemaMap),
  }));

  const rawKeySchemas = Object.fromEntries(
    [...schemaMap.entries()].map(([sig, id]) => [
      id,
      sig ? sig.split(",") : [],
    ]),
  );

  const bookedMeetings = state.meetings.filter((m) => m.booked).length;
  const userNote = optScrub(ctx, opts.note?.trim())?.slice(0, 240) ?? null;

  return {
    itemData: {
      todayIso,
      anonymized: ctx.anonymize,
      excludePrivateThreads: excludePrivate,
      omittedPrivateThreadsCount: omittedThreadIds.size,
      platform: resolveBundlePlatform(opts, extDiag),
      ...(userNote ? { userNote } : {}),
      mode: state.mode,
      apiVersion: state.diagnostics.apiVersion,
      providers: state.diagnostics.providers,
      deviceInfo: buildScrubbedDeviceInfo(
        opts.deviceInfo ?? extDiag.deviceInfo,
        ctx,
      ),
      children: state.children.map((c) => ({
        firstName: scrubText(ctx, c.firstName),
        institutionName: institutionToken(ctx, c.institutionName),
        institutionCode: ctx.anonymize
          ? institutionCodeToken(ctx, c.institutionCode)
          : c.institutionCode,
        className: c.className ? classToken(ctx, c.className) : null,
        groupNames: (c.groupNames ?? []).map((g) => groupToken(ctx, g)),
        groupCount: c.groupIds?.length ?? 0,
      })),
      rawKeySchemas,
      threads,
      posts,
      ugeplaner: state.ugeplaner.slice(0, 8).map((u) => ({
        id: tokenizeUgeplanId(ctx, u.id),
        provider: u.provider,
        childName: scrubText(ctx, u.childName),
        isoWeek: u.isoWeek,
        plainText: trimUgeplanPreservingActionLines(
          scrubText(ctx, u.plainText),
          tier.ugeCap,
        ),
      })),
      actions: selectedActions.map((a) => ({
        id: a.id,
        title: scrubText(ctx, a.title),
        type: a.type,
        child: optScrub(ctx, a.child),
        date: a.date,
        deadline: a.deadline,
        timePlace: optScrub(ctx, a.timePlace),
        source: a.source,
        producedBy: actionProducedBy[a.id],
        sourceKey: actionSourceMap[a.id] ?? null,
        quote: scrubText(ctx, a.quote).slice(0, 240),
      })),
      actionSourceMap,
      actionProducedBy,
      lessons,
      attachmentTextCache: attCache,
      presence: state.presence.map((p) => ({
        childName: scrubText(ctx, p.childName),
        statusCode: p.statusCode,
        statusLabel: p.statusLabel,
        location: optScrub(ctx, p.location),
        checkInTime: p.checkInTime,
        checkOutTime: p.checkOutTime,
        isPickedUp: p.isPickedUp,
      })),
      sfoHistory: tier.includeSfo ? summarizeSfoHistory(state, ctx) : null,
      meetings: {
        totalCount: state.meetings.length,
        bookedCount: bookedMeetings,
        unbookedCount: state.meetings.length - bookedMeetings,
      },
      birthdays: {
        totalCount: state.birthdays.length,
        upcomingCount: state.birthdays.filter(
          (b) => b.daysUntil >= 0 && b.daysUntil <= 30,
        ).length,
      },
      noiseProfile: {
        dismissedCount: state.noiseProfile?.dismissedIds.length ?? 0,
        flagEvents: (state.noiseProfile?.flagEvents ?? [])
          .filter((ev) => !isManualReminderActionId(ev.id))
          .slice(0, tier.noiseCap)
          .map((ev) => ({
            id: ev.id,
            title: scrubText(ctx, ev.title),
            source: ev.source,
            type: ev.type,
            child: optScrub(ctx, ev.child),
            flaggedAt: ev.flaggedAt,
          })),
        learnedRules: (state.noiseProfile?.learnedRules ?? [])
          .slice(0, tier.noiseCap)
          .map((r) => ({
            id: r.id,
            label: scrubText(ctx, r.label),
            stems: scrubNoiseRuleStems(r.stems, state, ctx),
            source: r.source,
            matchCount: r.matchCount,
          })),
      },
      llmRunStats: extDiag.llmRunStats ?? null,
      chunks: tier.includeExtras
        ? (extDiag.chunks ?? []).slice(0, tier.chunkCap).map((ch) => ({
            ...ch,
            sourceId: tokenizeSourceKey(ctx, scrubSourceId(ctx, ch.sourceId)),
          }))
        : [],
      providerDiagnostics: tier.includeExtras
        ? scrubProviderDiagnostics(ctx, extDiag.providerDiagnostics)
        : null,
      diagnostics: {
        aiEngine: state.diagnostics.aiEngine,
        cacheHits: state.diagnostics.cacheHits,
        cacheMisses: state.diagnostics.cacheMisses,
        lastError: optScrub(ctx, state.diagnostics.lastError),
        logLines: state.diagnostics.logLines
          .slice(0, tier.logCap)
          .map((l) => scrubDiagnosticLogLine(ctx, state.mode, l)),
      },
    },
  };
}

/**
 * Builds a single compact benchmark payload (< 108 KB UTF-8 JSON) containing
 * threads, posts, ugeplaner (up to 4500 chars preserving action lines), actions
 * with provenance, runtime device/LLM telemetry, and GDPR scrubbing.
 */
export function buildBenchmarkBundlePayload(
  state: TaskeroAppState,
  todayIso: string,
  anonymize = true,
  options: BenchmarkBundleOptions = {},
): Record<string, unknown> {
  const ctx = createAnonContext(state, anonymize);
  const fallbackBase = DEFAULT_BUNDLE_TIERS.at(-1);
  if (!fallbackBase) throw new Error("Missing DEFAULT_BUNDLE_TIERS");
  const minTier = (ugeCap: number, zero = false): BundleTier => ({
    ...fallbackBase,
    bodyCap: zero ? 0 : 60,
    ugeCap,
    actionCap: zero ? 5 : 15,
    threadCap: zero ? 0 : 2,
    postCap: zero ? 0 : 2,
    lessonCap: 0,
    logCap: zero ? 0 : 2,
  });
  const tiers = [
    ...DEFAULT_BUNDLE_TIERS,
    ...[1000, 500, 200, 80, 0].map((u) => minTier(u)),
  ];
  for (const tier of tiers) {
    const candidate = assembleBundle(state, todayIso, ctx, tier, options);
    if (utf8Bytes(candidate) < MAX_BUNDLE_BYTES) return candidate;
  }
  return assembleBundle(state, todayIso, ctx, minTier(0, true), options);
}

/** Collects native DeviceLlmRuntimeInfo safely and builds the <108 KB bundle. */
export async function buildBenchmarkBundlePayloadAsync(params: {
  state: TaskeroAppState;
  bridge: TaskeroBridge;
  todayIso: string;
  anonymize?: boolean;
  excludePrivateThreads?: boolean;
  note?: string | null;
}): Promise<Record<string, unknown>> {
  const rawDeviceInfo = await getDeviceAndLlmInfoSafe(params.bridge);
  const extDeviceInfo = readExtendedDiagnostics(params.state).deviceInfo;
  const deviceInfo =
    rawDeviceInfo?.modelFormat === "foundation-models" &&
    params.state.appleIntelligenceSyncEnabled !== true &&
    (extDeviceInfo?.modelFormat === "onnx-gate" ||
      extDeviceInfo?.modelFormat === "none")
      ? extDeviceInfo
      : rawDeviceInfo;
  const optMap = {
    excludePrivateThreads: params.excludePrivateThreads !== false,
    deviceInfo,
    platform: getBridgePlatform(params.bridge),
    note: params.note,
  };
  return buildBenchmarkBundlePayload(
    params.state,
    params.todayIso,
    params.anonymize !== false,
    optMap,
  );
}
