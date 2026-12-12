import { parseIsoParts } from "skole-parser";
import { getIsoWeekday } from "./manual-reminders-recurrence.ts";
import {
  type IsoWeekday,
  MANUAL_CATEGORY_MAP,
  type ManualChildScope,
  type ManualRecurrenceConfig,
  type ManualReminderCategory,
  type ManualReminderDraft,
  type ManualReminderKind,
  type ManualReminderRule,
  type RecurrenceCadence,
} from "./manual-reminders-types.ts";

export const MANUAL_REMINDERS_STORAGE_KEY = "taskero_manual_reminders_v1";

const VALID_CADENCES = new Set<RecurrenceCadence>([
  "daily",
  "weekdays",
  "weekly",
  "biweekly_even",
  "biweekly_odd",
]);

type RemindersListener = (rules: ManualReminderRule[]) => void;
const listeners = new Set<RemindersListener>();

function notifyListeners(rules: ManualReminderRule[]): void {
  for (const fn of listeners) {
    try {
      fn(rules);
    } catch {
      // Ignore subscriber errors
    }
  }
}

/** Subscribes to local manual-reminder updates (returns unsubscribe fn). */
export function subscribeManualReminders(fn: RemindersListener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Sanitizes a rule ID so it never contains colons or whitespace. */
export function sanitizeManualRuleId(raw: string): string {
  const clean = raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "")
    .slice(0, 48);
  return clean;
}

/** Generates a compact collision-free local rule ID. */
export function generateManualRuleId(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return `r_${globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  }
  const rand = Math.random().toString(36).slice(2, 8);
  return `r_${Date.now().toString(36)}_${rand}`;
}

function normalizeTimeHHMM(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (!m?.[1] || !m[2]) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

function normalizeIsoDate(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return parseIsoParts(trimmed) ? trimmed : null;
}

function normalizeScope(raw: unknown): ManualChildScope {
  if (!raw || typeof raw !== "object") return { mode: "all" };
  const rec = raw as Record<string, unknown>;
  if (rec.mode !== "children" || !Array.isArray(rec.childNames)) {
    return { mode: "all" };
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of rec.childNames) {
    if (typeof item !== "string") continue;
    const clean = item.trim();
    const low = clean.toLowerCase();
    if (!clean || seen.has(low)) continue;
    seen.add(low);
    unique.push(clean);
  }
  return unique.length > 0
    ? { mode: "children", childNames: unique }
    : { mode: "all" };
}

function normalizeWeekdays(raw: unknown): IsoWeekday[] {
  if (!Array.isArray(raw)) return [];
  const set = new Set<IsoWeekday>();
  for (const v of raw) {
    const n = Number(v);
    if (Number.isInteger(n) && n >= 1 && n <= 7) {
      set.add(n as IsoWeekday);
    }
  }
  return [...set].sort((a, b) => a - b);
}

function normalizeRecurrence(raw: unknown): ManualRecurrenceConfig | null {
  if (!raw || typeof raw !== "object") return null;
  const rec = raw as Record<string, unknown>;
  const cadence = VALID_CADENCES.has(rec.cadence as RecurrenceCadence)
    ? (rec.cadence as RecurrenceCadence)
    : null;
  const startDateIso = normalizeIsoDate(rec.startDateIso);
  if (!cadence || !startDateIso) return null;
  const endDateIso = normalizeIsoDate(rec.endDateIso);
  let weekdays = normalizeWeekdays(rec.weekdays);
  if (
    (cadence === "weekly" ||
      cadence === "biweekly_even" ||
      cadence === "biweekly_odd") &&
    weekdays.length === 0
  ) {
    weekdays = [getIsoWeekday(startDateIso) ?? 1];
  }
  if (cadence === "weekdays") weekdays = [1, 2, 3, 4, 5];
  return {
    cadence,
    weekdays,
    startDateIso,
    endDateIso: endDateIso && endDateIso >= startDateIso ? endDateIso : null,
  };
}

/** Validates and normalizes an untrusted reminder rule object (from storage or backup). */
export function normalizeManualReminderRule(
  raw: unknown,
  fallbackNowIso = new Date().toISOString(),
): ManualReminderRule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim().slice(0, 120) : "";
  if (!title) return null;

  const kind: ManualReminderKind =
    r.kind === "recurring" ? "recurring" : "one_off";
  const id =
    typeof r.id === "string" && sanitizeManualRuleId(r.id)
      ? sanitizeManualRuleId(r.id)
      : generateManualRuleId();
  const category: ManualReminderCategory =
    typeof r.category === "string" && r.category in MANUAL_CATEGORY_MAP
      ? (r.category as ManualReminderCategory)
      : "huskeliste";
  const scope = normalizeScope(r.scope);
  const noteRaw = typeof r.note === "string" ? r.note.trim().slice(0, 280) : "";
  const timeHHMM = normalizeTimeHHMM(r.timeHHMM);
  const paused = Boolean(r.paused);
  const respectSamvaer = r.respectSamvaer !== false;
  const createdAt =
    typeof r.createdAt === "string" && r.createdAt.trim()
      ? r.createdAt.trim()
      : fallbackNowIso;
  const updatedAt =
    typeof r.updatedAt === "string" && r.updatedAt.trim()
      ? r.updatedAt.trim()
      : createdAt;

  if (kind === "one_off") {
    const dueDateIso = normalizeIsoDate(r.dueDateIso);
    if (!dueDateIso) return null;
    return {
      id,
      kind,
      title,
      note: noteRaw || null,
      category,
      scope,
      dueDateIso,
      timeHHMM,
      recurrence: null,
      paused,
      respectSamvaer,
      createdAt,
      updatedAt,
    };
  }

  const recurrence = normalizeRecurrence(r.recurrence);
  if (!recurrence) return null;
  return {
    id,
    kind,
    title,
    note: noteRaw || null,
    category,
    scope,
    dueDateIso: null,
    timeHHMM,
    recurrence,
    paused,
    respectSamvaer,
    createdAt,
    updatedAt,
  };
}

/** Filters and deduplicates a list of raw manual reminder rules by `id`. */
export function sanitizeManualRemindersList(
  raw: unknown,
  fallbackNowIso = new Date().toISOString(),
): ManualReminderRule[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map<string, ManualReminderRule>();
  for (const entry of raw) {
    const norm = normalizeManualReminderRule(entry, fallbackNowIso);
    if (norm) byId.set(norm.id, norm);
  }
  return [...byId.values()];
}

/** Loads all local manual & recurring reminder rules from `localStorage`. */
export function loadManualReminders(): ManualReminderRule[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(MANUAL_REMINDERS_STORAGE_KEY);
    if (!raw) return [];
    return sanitizeManualRemindersList(JSON.parse(raw));
  } catch {
    return [];
  }
}

/** Persists sanitized manual & recurring reminder rules to `localStorage` and notifies subscribers. */
export function saveManualReminders(
  rules: readonly ManualReminderRule[],
): ManualReminderRule[] {
  const clean = sanitizeManualRemindersList(rules);
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.setItem(MANUAL_REMINDERS_STORAGE_KEY, JSON.stringify(clean));
    } catch {
      // Ignore storage quota errors
    }
  }
  notifyListeners(clean);
  return clean;
}

/** Creates or updates a manual reminder rule in local storage. */
export function upsertManualReminder(
  draft: ManualReminderDraft,
  nowIso = new Date().toISOString(),
): ManualReminderRule[] {
  const existing = loadManualReminders();
  const existingRule = draft.id
    ? existing.find((r) => r.id === draft.id)
    : undefined;
  const candidate = normalizeManualReminderRule(
    {
      ...draft,
      id: existingRule?.id ?? draft.id ?? generateManualRuleId(),
      createdAt: existingRule?.createdAt ?? nowIso,
      updatedAt: nowIso,
    },
    nowIso,
  );
  if (!candidate) return existing;
  const next = existingRule
    ? existing.map((r) => (r.id === candidate.id ? candidate : r))
    : [candidate, ...existing];
  return saveManualReminders(next);
}

/** Removes a manual reminder rule by ID from local storage. */
export function deleteManualReminder(ruleId: string): ManualReminderRule[] {
  const existing = loadManualReminders();
  const next = existing.filter((r) => r.id !== ruleId);
  return saveManualReminders(next);
}

/** Toggles pause state on a manual reminder rule without deleting it. */
export function togglePauseManualReminder(
  ruleId: string,
  nowIso = new Date().toISOString(),
): ManualReminderRule[] {
  const existing = loadManualReminders();
  const next = existing.map((r) =>
    r.id === ruleId ? { ...r, paused: !r.paused, updatedAt: nowIso } : r,
  );
  return saveManualReminders(next);
}

/** Completely wipes local manual reminders storage (GDPR Art. 17 erasure). */
export function clearManualRemindersStorage(): void {
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(MANUAL_REMINDERS_STORAGE_KEY);
    } catch {
      // Best-effort cleanup
    }
  }
  notifyListeners([]);
}

/** Merges imported backup reminders with existing local rules, keeping newer `updatedAt` on ID collision. */
export function mergeManualRemindersFromBackup(
  existing: readonly ManualReminderRule[],
  incoming: readonly ManualReminderRule[],
): ManualReminderRule[] {
  const byId = new Map<string, ManualReminderRule>();
  for (const r of sanitizeManualRemindersList(existing)) {
    byId.set(r.id, r);
  }
  for (const r of sanitizeManualRemindersList(incoming)) {
    const prev = byId.get(r.id);
    if (!prev || r.updatedAt.localeCompare(prev.updatedAt) >= 0) {
      byId.set(r.id, r);
    }
  }
  return [...byId.values()];
}
