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
  EMPTY_NOISE_PROFILE,
  normalizeNoiseProfile,
} from "./noise-learning.ts";

const STORAGE_KEY = "taskero_mobile_state_v1";
const DEMO_SENTINEL_RE = /MobilePay\s+1234AB|Skovvej\s+12/i;
export const CURRENT_ATTRIBUTION_SCHEMA_VERSION = 7;

let pendingSchemaResync = false;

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
  parsed.noiseProfile = parsed.noiseProfile
    ? normalizeNoiseProfile(parsed.noiseProfile)
    : EMPTY_NOISE_PROFILE;
  return parsed;
}

const STATE_ARRAY_KEYS = [
  "children",
  "presence",
  "lessons",
  "ugeplaner",
  "threads",
  "posts",
  "meetings",
  "birthdays",
  "lunchMenus",
] as const;
const STATE_STRING_ARRAY_KEYS = [
  "checkedActionIds",
  "seenItemKeys",
  "notifiedActionKeys",
] as const;
const STATE_RECORD_KEYS = [
  "chunkActionCache",
  "attachmentTextCache",
  "birthdayCache",
] as const;

const isPlainObject = (val: unknown): val is Record<string, unknown> =>
  Boolean(val && typeof val === "object" && !Array.isArray(val));
const asArray = <T>(val: unknown): T[] =>
  Array.isArray(val) ? (val as T[]) : [];
const asStringArray = (val: unknown): string[] =>
  Array.isArray(val)
    ? val.filter((x): x is string => typeof x === "string")
    : [];
const finiteNum = (val: unknown, fallback: number): number =>
  typeof val === "number" && Number.isFinite(val) ? val : fallback;

function ensureHydratedDefaults(raw: Record<string, unknown>): TaskeroAppState {
  const s = isPlainObject(raw.session) ? raw.session : {};
  const d = isPlainObject(raw.diagnostics) ? raw.diagnostics : {};
  const n = isPlainObject(raw.noiseProfile) ? raw.noiseProfile : null;
  const authMode =
    s.authMode === "oauth" || s.authMode === "cookie" || s.authMode === "none"
      ? s.authMode
      : "none";
  const isAct = (a: unknown): a is ExtractedAction =>
    isPlainObject(a) && typeof a.id === "string";
  const out: Record<string, unknown> = {
    mode: raw.mode === "live" ? "live" : "demo",
    session: {
      connected: Boolean(s.connected),
      authMode,
      expiresAt:
        typeof s.expiresAt === "number" && Number.isFinite(s.expiresAt)
          ? s.expiresAt
          : null,
      lastApiVersion: finiteNum(s.lastApiVersion, 25),
    },
    actions: asArray(raw.actions).filter(isAct),
    manualActions: asArray(raw.manualActions).filter(isAct),
    selectedCalendarId:
      typeof raw.selectedCalendarId === "string"
        ? raw.selectedCalendarId
        : null,
    autoCalendarSync: Boolean(raw.autoCalendarSync),
    eveningWindowEnabled:
      typeof raw.eveningWindowEnabled === "boolean"
        ? raw.eveningWindowEnabled
        : true,
    backgroundSyncEnabled:
      typeof raw.backgroundSyncEnabled === "boolean"
        ? raw.backgroundSyncEnabled
        : true,
    lastCalendarSyncResult:
      typeof raw.lastCalendarSyncResult === "string"
        ? raw.lastCalendarSyncResult
        : null,
    ...(typeof raw.attributionSchemaVersion === "number" &&
    Number.isFinite(raw.attributionSchemaVersion)
      ? { attributionSchemaVersion: raw.attributionSchemaVersion }
      : {}),
    ...(isPlainObject(raw.actionSourceMap)
      ? { actionSourceMap: raw.actionSourceMap }
      : {}),
    ...(isPlainObject(raw.sfoHistory) ? { sfoHistory: raw.sfoHistory } : {}),
    noiseProfile: n
      ? normalizeNoiseProfile({
          dismissedIds: asStringArray(n.dismissedIds),
          restoredIds: asStringArray(n.restoredIds),
          flagEvents: asArray(n.flagEvents),
          learnedRules: asArray(n.learnedRules),
        })
      : EMPTY_NOISE_PROFILE,
    diagnostics: {
      lastSyncAt: typeof d.lastSyncAt === "string" ? d.lastSyncAt : null,
      apiVersion: finiteNum(d.apiVersion, 25),
      channels: asStringArray(d.channels),
      providers: asStringArray(d.providers),
      cacheHits: finiteNum(d.cacheHits, 0),
      cacheMisses: finiteNum(d.cacheMisses, 0),
      aiEngine:
        typeof d.aiEngine === "string" ? d.aiEngine : "Dansk Hybrid-motor",
      lastError: typeof d.lastError === "string" ? d.lastError : null,
      logLines: asStringArray(d.logLines),
    },
  };
  for (const k of STATE_ARRAY_KEYS) out[k] = asArray(raw[k]);
  for (const k of STATE_STRING_ARRAY_KEYS) out[k] = asStringArray(raw[k]);
  for (const k of STATE_RECORD_KEYS)
    out[k] = isPlainObject(raw[k]) ? raw[k] : {};
  return out as unknown as TaskeroAppState;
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
  const todayIso = todayInCopenhagen();
  if (typeof localStorage !== "undefined") {
    const raw = localStorage.getItem(STORAGE_KEY);
    const hydrated = raw ? parseHydratedState(raw) : null;
    if (hydrated) return hydrated;
  }
  return buildDemoState(todayIso);
}

export function saveLocalStateOnly(state: TaskeroAppState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(prepareStateForPersistence(state)),
    );
  } catch {
    // Best effort persistence
  }
}

export function savePersistedState(state: TaskeroAppState): void {
  const serialized = JSON.stringify(prepareStateForPersistence(state));
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Best effort persistence
    }
  }
  if (isNativeBridge(nativeBridge)) {
    void nativeBridge.writeNativeAppState?.(serialized).catch(() => undefined);
  }
}

export async function savePersistedStateAsync(
  state: TaskeroAppState,
  bridge?: TaskeroBridge,
): Promise<void> {
  const serialized = JSON.stringify(prepareStateForPersistence(state));
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(STORAGE_KEY, serialized);
    } catch {
      // Best effort persistence
    }
  }
  const target = bridge ?? nativeBridge;
  if (target.writeNativeAppState) {
    try {
      await target.writeNativeAppState(serialized);
    } catch {
      // Best effort native persistence
    }
  }
}
