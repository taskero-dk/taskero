import {
  dedupeActions,
  type ExtractedAction,
  isActionableCalendarEntry,
} from "skole-parser";
import {
  isNativeBridge,
  nativeBridge,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { AulaChild, TaskeroAppState } from "../types.ts";
import { toCopenhagenDateIso } from "./aula-text-utils.ts";
import { buildDemoState } from "./demo-fixtures.ts";
import {
  ensureHydratedDefaults,
  isPlainObject,
} from "./sync-state-hydration.ts";

const STORAGE_KEY = "taskero_mobile_state_v1";
const DEMO_SENTINEL_RE = /MobilePay\s+1234AB|Skovvej\s+12/i;
export const CURRENT_ATTRIBUTION_SCHEMA_VERSION = 7;

let pendingSchemaResync = false;
let inMemoryNativeState: TaskeroAppState | null = null;

/** Clears in-memory native state cache on full wipe or isolated unit tests. */
export function clearInMemoryNativeState(): void {
  inMemoryNativeState = null;
}

/** Alias retained for isolated unit tests. */
export const clearInMemoryNativeStateForTest = clearInMemoryNativeState;

function clearLegacyPlaintextState(): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (typeof localStorage.removeItem === "function") {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Best effort cleanup
  }
}

/** Returns true once when persisted live state was upgraded from an older schema. */
export function consumePendingSchemaResync(): boolean {
  const pending = pendingSchemaResync;
  pendingSchemaResync = false;
  return pending;
}

/** Removes synthetic demo-family manual actions when operating against a live Aula session. */
export function stripDemoManualActions(
  actions: ExtractedAction[],
  liveChildren?: AulaChild[],
): ExtractedAction[] {
  const liveNames = new Set(
    (liveChildren ?? [])
      .map((c) => c.firstName.trim().toLowerCase())
      .filter(Boolean),
  );
  return actions.filter((action) => {
    if (
      DEMO_SENTINEL_RE.test(action.quote) ||
      DEMO_SENTINEL_RE.test(action.mobilePayBox ?? "")
    ) {
      return false;
    }
    if (action.source === "photo" && liveNames.size > 0 && action.child) {
      const chLow = action.child.trim().toLowerCase();
      if (!liveNames.has(chLow) && (chLow === "emil" || chLow === "freja")) {
        return false;
      }
    }
    return true;
  });
}

export function todayInCopenhagen(): string {
  return toCopenhagenDateIso(new Date().toISOString()) ?? "2026-11-26";
}

function latestActionDate(a: ExtractedAction): string | null {
  if (a.date && a.deadline) {
    return a.date.localeCompare(a.deadline) >= 0 ? a.date : a.deadline;
  }
  return a.date ?? a.deadline;
}

function manualActionRichnessScore(a: ExtractedAction): number {
  let score = 0;
  if (a.child?.trim()) score += 16;
  if (/\s[–—-]\s+\S/.test(a.title)) score += 8;
  if (a.timePlace?.trim()) score += 4;
  if (a.rsvpPhone?.trim()) score += 2;
  if (a.mobilePayBox?.trim()) score += 2;
  if (a.amountDkk !== null) score += 1;
  if (a.url?.trim()) score += 1;
  return score;
}

function areCompatibleManualPhotoDupes(
  a: ExtractedAction,
  b: ExtractedAction,
): boolean {
  if (a.source !== "photo" || b.source !== "photo") return false;
  if (a.type !== b.type) return false;
  if (!a.date || !b.date || a.date !== b.date) return false;
  if (!a.deadline || !b.deadline || a.deadline !== b.deadline) return false;
  const ac = a.child?.trim().toLowerCase() ?? "";
  const bc = b.child?.trim().toLowerCase() ?? "";
  return !ac || !bc || ac === bc;
}

function mergeManualActionFields(
  primary: ExtractedAction,
  secondary: ExtractedAction,
): ExtractedAction {
  const child = primary.child?.trim()
    ? primary.child
    : secondary.child?.trim()
      ? secondary.child
      : undefined;
  return {
    ...primary,
    ...(child ? { child } : {}),
    timePlace: primary.timePlace?.trim()
      ? primary.timePlace
      : secondary.timePlace,
    rsvpPhone: primary.rsvpPhone?.trim()
      ? primary.rsvpPhone
      : secondary.rsvpPhone,
    mobilePayBox: primary.mobilePayBox?.trim()
      ? primary.mobilePayBox
      : secondary.mobilePayBox,
    amountDkk: primary.amountDkk ?? secondary.amountDkk,
    url: primary.url?.trim() ? primary.url : secondary.url,
    smsRsvpHref: primary.smsRsvpHref?.trim()
      ? primary.smsRsvpHref
      : secondary.smsRsvpHref,
  };
}

/** Softly collapses duplicate photo scans sharing type, date, deadline, and compatible child into the richest entry. */
export function dedupeSoftManualActions(
  actions: ExtractedAction[],
): ExtractedAction[] {
  const out: ExtractedAction[] = [];
  for (const item of dedupeActions(actions)) {
    const matchIdx = out.findIndex((kept) =>
      areCompatibleManualPhotoDupes(kept, item),
    );
    if (matchIdx < 0) {
      out.push(item);
      continue;
    }
    const kept = out[matchIdx];
    if (!kept) continue;
    const itemRicher =
      manualActionRichnessScore(item) > manualActionRichnessScore(kept);
    out[matchIdx] = itemRicher
      ? mergeManualActionFields(item, kept)
      : mergeManualActionFields(kept, item);
  }
  return out;
}

function prepareStateForPersistence(state: TaskeroAppState): TaskeroAppState {
  const dedupedManual = dedupeSoftManualActions(state.manualActions ?? []);
  if (dedupedManual.length === (state.manualActions ?? []).length) {
    return state;
  }
  return { ...state, manualActions: dedupedManual };
}

function normalizeLoadedState(
  parsed: TaskeroAppState,
  todayIso: string,
): TaskeroAppState {
  const rawManual = parsed.manualActions ?? [];
  const dedupedManual = dedupeSoftManualActions(rawManual);
  const keptManualIds = new Set(dedupedManual.map((m) => m.id));
  const droppedManualIds = new Set(
    rawManual.map((m) => m.id).filter((id) => !keptManualIds.has(id)),
  );
  parsed.manualActions = dedupedManual;
  if (droppedManualIds.size > 0) {
    parsed.actions = dedupeActions([
      ...dedupedManual,
      ...(parsed.actions ?? []).filter((a) => !droppedManualIds.has(a.id)),
    ]);
  }
  if (
    (parsed.attributionSchemaVersion ?? 0) < CURRENT_ATTRIBUTION_SCHEMA_VERSION
  ) {
    parsed.chunkActionCache = {};
    parsed.attributionSchemaVersion = CURRENT_ATTRIBUTION_SCHEMA_VERSION;
    if (parsed.mode === "live") {
      pendingSchemaResync = true;
      parsed.manualActions = dedupeSoftManualActions(
        stripDemoManualActions(parsed.manualActions ?? [], parsed.children),
      );
      const filtered = stripDemoManualActions(
        parsed.actions ?? [],
        parsed.children,
      ).filter((a) => {
        if (
          a.source === "calendar" &&
          /^(?:Klasse)?kammerat .+ har fødselsdag$/i.test(a.title)
        ) {
          return false;
        }
        if (
          a.source === "calendar" &&
          a.type !== "svarfrist" &&
          !isActionableCalendarEntry(a.title)
        ) {
          return false;
        }
        const latest = latestActionDate(a);
        if (latest && latest < todayIso) {
          return false;
        }
        return true;
      });
      parsed.actions = dedupeActions(filtered);
    }
  }
  return parsed;
}

export function parseHydratedState(rawJson: string): TaskeroAppState | null {
  if (!rawJson.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!isPlainObject(parsed) || !Array.isArray(parsed.actions)) return null;
    return normalizeLoadedState(
      ensureHydratedDefaults(parsed),
      todayInCopenhagen(),
    );
  } catch {
    return null;
  }
}

export function loadPersistedState(): TaskeroAppState {
  if (isNativeBridge(nativeBridge) && inMemoryNativeState)
    return inMemoryNativeState;
  const todayIso = todayInCopenhagen();
  if (typeof localStorage !== "undefined") {
    const raw = localStorage.getItem(STORAGE_KEY);
    const hydrated = raw ? parseHydratedState(raw) : null;
    if (hydrated) return hydrated;
  }
  return buildDemoState(todayIso);
}

function writeBrowserStorage(serialized: string): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch {}
}

export function saveLocalStateOnly(
  state: TaskeroAppState,
  bridge?: TaskeroBridge,
): void {
  const next = prepareStateForPersistence(state);
  if (isNativeBridge(bridge ?? nativeBridge)) {
    inMemoryNativeState = next;
    clearLegacyPlaintextState();
    return;
  }
  writeBrowserStorage(JSON.stringify(next));
}

export function savePersistedState(
  state: TaskeroAppState,
  bridge?: TaskeroBridge,
): void {
  const next = prepareStateForPersistence(state);
  const serialized = JSON.stringify(next);
  const target = bridge ?? nativeBridge;
  if (isNativeBridge(target)) {
    inMemoryNativeState = next;
    clearLegacyPlaintextState();
    void target.writeNativeAppState?.(serialized).catch(() => undefined);
    return;
  }
  writeBrowserStorage(serialized);
}

export async function savePersistedStateAsync(
  state: TaskeroAppState,
  bridge?: TaskeroBridge,
): Promise<void> {
  const next = prepareStateForPersistence(state);
  const serialized = JSON.stringify(next);
  const target = bridge ?? nativeBridge;
  if (isNativeBridge(target)) {
    inMemoryNativeState = next;
    clearLegacyPlaintextState();
    try {
      await target.writeNativeAppState?.(serialized);
    } catch {}
    return;
  }
  writeBrowserStorage(serialized);
  if (target.writeNativeAppState) {
    try {
      await target.writeNativeAppState(serialized);
    } catch {}
  }
}
