import { dedupeActions, type ExtractedAction } from "skole-parser";
import type { TaskeroAppState } from "../types.ts";

const USER_KEYS = [
  "noiseProfile",
  "selectedCalendarId",
  "autoCalendarSync",
  "eveningWindowEnabled",
  "backgroundSyncEnabled",
  "forceShowSfoTab",
  "appleIntelligenceSyncEnabled",
  "childWeekSchedules",
] as const;

function mergeDelta(
  base: string[],
  latest: string[],
  start: string[],
  unionWithLatest: boolean,
): string[] {
  const startSet = new Set(start);
  const latestSet = new Set(latest);
  const added = latest.filter((k) => !startSet.has(k));
  const removed = new Set(start.filter((k) => !latestSet.has(k)));
  const combined = unionWithLatest ? [...base, ...latest] : [...base, ...added];
  return [...new Set(combined)].filter((k) => !removed.has(k));
}

function mergeManual<T extends TaskeroAppState>(
  latest: TaskeroAppState,
  synced: T,
  start: TaskeroAppState,
) {
  const startIds = new Set(start.manualActions.map((a) => a.id));
  const latestById = new Map(latest.manualActions.map((a) => [a.id, a]));
  const added = latest.manualActions.filter((a) => !startIds.has(a.id));
  const removed = new Set(
    start.manualActions.filter((a) => !latestById.has(a.id)).map((a) => a.id),
  );
  const kept = synced.manualActions
    .filter((a) => !removed.has(a.id))
    .map((a) => latestById.get(a.id) ?? a);
  const manualActions: ExtractedAction[] = dedupeActions([...added, ...kept]);
  if (added.length === 0 && removed.size === 0) {
    return {
      manualActions,
      actions: synced.actions,
      actionSourceMap: synced.actionSourceMap,
    };
  }
  const map = { ...(synced.actionSourceMap ?? {}) };
  for (const a of added) if (!map[a.id]) map[a.id] = "manual";
  const rest = synced.actions.filter(
    (a) => !(removed.has(a.id) && synced.actionSourceMap?.[a.id] === "manual"),
  );
  return {
    manualActions,
    actions: dedupeActions([...added, ...rest]),
    actionSourceMap: map,
  };
}

function mergeStates<T extends TaskeroAppState>(
  latest: TaskeroAppState,
  synced: T,
  start: TaskeroAppState,
  unionWithLatest: boolean,
): T {
  const { manualActions, actions, actionSourceMap } = mergeManual(
    latest,
    synced,
    start,
  );
  const next: T = {
    ...synced,
    actions,
    manualActions,
    checkedActionIds: mergeDelta(
      synced.checkedActionIds,
      latest.checkedActionIds,
      start.checkedActionIds,
      unionWithLatest,
    ),
    seenItemKeys: mergeDelta(
      synced.seenItemKeys,
      latest.seenItemKeys,
      start.seenItemKeys,
      unionWithLatest,
    ),
    notifiedActionKeys: [
      ...new Set([...latest.notifiedActionKeys, ...synced.notifiedActionKeys]),
    ].slice(-80),
    ...(actionSourceMap ? { actionSourceMap } : {}),
  };
  for (const k of USER_KEYS) {
    if (latest[k] !== start[k])
      (next as Record<string, unknown>)[k] = latest[k];
  }
  return next;
}

/** Merges completed live sync output with any user mutations made while sync was in flight. */
export const mergeSyncedStatePreservingUserMutations = <
  T extends TaskeroAppState,
>(
  latestPrev: TaskeroAppState,
  syncedNext: T,
  syncStartSnapshot: TaskeroAppState,
): T => mergeStates(latestPrev, syncedNext, syncStartSnapshot, false);

/** Merges newer native background-synced state with foreground state without dropping check-offs. */
export const mergeNativeHydratedState = <T extends TaskeroAppState>(
  latestPrev: TaskeroAppState,
  hydratedNext: T,
  hydrateStartSnapshot: TaskeroAppState,
): T => mergeStates(latestPrev, hydratedNext, hydrateStartSnapshot, true);
