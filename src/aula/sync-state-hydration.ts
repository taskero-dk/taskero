import type { ExtractedAction } from "skole-parser";
import type { TaskeroAppState } from "../types.ts";
import {
  EMPTY_NOISE_PROFILE,
  normalizeNoiseProfile,
} from "./noise-learning.ts";
import { normalizeChildWeekSchedules } from "./samvaer-schedule.ts";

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

export const isPlainObject = (val: unknown): val is Record<string, unknown> =>
  Boolean(val && typeof val === "object" && !Array.isArray(val));

const asArray = <T>(val: unknown): T[] =>
  Array.isArray(val) ? (val as T[]) : [];

const asStringArray = (val: unknown): string[] =>
  Array.isArray(val)
    ? val.filter((x): x is string => typeof x === "string")
    : [];

const finiteNum = (val: unknown, fallback: number): number =>
  typeof val === "number" && Number.isFinite(val) ? val : fallback;

/** Hydrates raw parsed JSON into a structurally complete `TaskeroAppState` with safe defaults. */
export function ensureHydratedDefaults(
  raw: Record<string, unknown>,
): TaskeroAppState {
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
    ...(typeof raw.forceShowSfoTab === "boolean"
      ? { forceShowSfoTab: raw.forceShowSfoTab }
      : {}),
    ...(typeof raw.appleIntelligenceSyncEnabled === "boolean"
      ? { appleIntelligenceSyncEnabled: raw.appleIntelligenceSyncEnabled }
      : {}),
    ...(isPlainObject(raw.childWeekSchedules)
      ? {
          childWeekSchedules: normalizeChildWeekSchedules(
            raw.childWeekSchedules,
          ),
        }
      : {}),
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
