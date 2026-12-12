import {
  type ExtractedAction,
  getIsoWeekForDate,
} from "skole-parser";
import type { AulaChild, ChildPresence } from "../types.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";

export type ChildWeekSchedule = "all" | "even" | "odd";
export type ChildWeekScheduleMap = Record<string, ChildWeekSchedule>;

export interface PausedChildInfo {
  firstName: string;
  schedule: "even" | "odd";
}

export interface SamvaerFilterResult {
  visibleActions: ExtractedAction[];
  pausedActions: ExtractedAction[];
  pausedChildren: PausedChildInfo[];
  weekNumber: number | null;
  weekParity: "even" | "odd" | null;
}

export function normalizeSamvaerChildKey(name?: string | null): string {
  return (name ?? "").trim().toLowerCase();
}

/** Extracts the ISO-8601 week number (1-53) for an YYYY-MM-DD date string. */
export function getIsoWeekNumber(dateIso: string): number | null {
  const isoWeek = getIsoWeekForDate(dateIso);
  if (!isoWeek) return null;
  const num = Number(isoWeek.split("-W")[1] ?? "");
  return Number.isInteger(num) && num >= 1 && num <= 53 ? num : null;
}

/** Returns "even" (lige uge) or "odd" (ulige uge) for an ISO date. */
export function getIsoWeekParity(dateIso: string): "even" | "odd" | null {
  const num = getIsoWeekNumber(dateIso);
  if (num === null) return null;
  return num % 2 === 0 ? "even" : "odd";
}

/** Formats a Danish label like "Uge 48 (lige uge)" for a given ISO date. */
export function formatIsoWeekParityLabel(dateIso: string): string {
  const num = getIsoWeekNumber(dateIso);
  const parity = getIsoWeekParity(dateIso);
  if (num === null || !parity) return "Aktuel uge";
  return `Uge ${num} (${parity === "even" ? "lige uge" : "ulige uge"})`;
}

export function formatScheduleLabel(schedule: ChildWeekSchedule): string {
  if (schedule === "even") return "Lige uger";
  if (schedule === "odd") return "Ulige uger";
  return "Alle uger";
}

/** Safely validates persisted per-child week schedules from JSON state. */
export function normalizeChildWeekSchedules(
  raw: unknown,
): ChildWeekScheduleMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: ChildWeekScheduleMap = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = normalizeSamvaerChildKey(k);
    if (!key) continue;
    if (v === "even" || v === "odd" || v === "all") {
      if (v !== "all") out[key] = v;
    }
  }
  return out;
}

/** Looks up the week schedule for a child by firstName or childId (defaulting to "all"). */
export function getChildWeekSchedule(
  schedules: ChildWeekScheduleMap | undefined,
  childName?: string | null,
  childId?: string | null,
): ChildWeekSchedule {
  if (!schedules) return "all";
  const byName = normalizeSamvaerChildKey(childName);
  if (byName && schedules[byName]) return schedules[byName];
  const byId = normalizeSamvaerChildKey(childId);
  if (byId && schedules[byId]) return schedules[byId];
  return "all";
}

/** Returns true when a child is active (not on samvær pause) in the given ISO date's week. */
export function isChildActiveInIsoWeek(
  schedule: ChildWeekSchedule | undefined,
  dateIso: string,
): boolean {
  if (!schedule || schedule === "all") return true;
  const parity = getIsoWeekParity(dateIso);
  if (!parity) return true;
  return schedule === parity;
}

/** Returns true when a dated highlight/item should be visible under the current samvær schedule. */
export function isItemActiveUnderSamvaer(
  schedules: ChildWeekScheduleMap | undefined,
  childName: string | null | undefined,
  dateIso: string,
  overrideShowAll = false,
): boolean {
  if (overrideShowAll || !childName?.trim()) return true;
  return isChildActiveInIsoWeek(
    getChildWeekSchedule(schedules, childName),
    dateIso,
  );
}

function collectScopedChildren(params: {
  childrenList?: readonly AulaChild[];
  presence?: readonly ChildPresence[];
  actions: readonly ExtractedAction[];
  schedules?: ChildWeekScheduleMap;
  selectedChild: string;
}): Array<{ firstName: string; id?: string }> {
  const seen = new Map<string, { firstName: string; id?: string }>();
  for (const c of params.childrenList ?? []) {
    const key = normalizeSamvaerChildKey(c.firstName);
    if (key && !seen.has(key))
      seen.set(key, { firstName: c.firstName, id: c.id });
  }
  for (const p of params.presence ?? []) {
    const key = normalizeSamvaerChildKey(p.childName);
    if (key && !seen.has(key)) {
      seen.set(key, { firstName: p.childName, id: p.childId });
    }
  }
  for (const a of params.actions) {
    const key = normalizeSamvaerChildKey(a.child);
    if (key && a.child && !seen.has(key)) {
      seen.set(key, { firstName: a.child.trim() });
    }
  }
  for (const [key, sched] of Object.entries(params.schedules ?? {})) {
    if (sched !== "even" && sched !== "odd") continue;
    if (key && !seen.has(key)) {
      const display = key.charAt(0).toUpperCase() + key.slice(1);
      seen.set(key, { firstName: display });
    }
  }
  const all = [...seen.values()];
  if (params.selectedChild === "ALL" || !params.selectedChild.trim())
    return all;
  return all.filter((c) =>
    doesChildFilterMatch(c.firstName, params.selectedChild, false),
  );
}

/** Non-destructively filters off-week actions for children with 7/7 samvær schedules. */
export function resolveSamvaerFilterState(params: {
  actions: readonly ExtractedAction[];
  childrenList?: readonly AulaChild[];
  presence?: readonly ChildPresence[];
  selectedChild: string;
  focusIso: string;
  schedules?: ChildWeekScheduleMap;
  overrideShowAll?: boolean;
}): SamvaerFilterResult {
  const weekNumber = getIsoWeekNumber(params.focusIso);
  const weekParity = getIsoWeekParity(params.focusIso);
  const schedules = params.schedules;
  if (!schedules || Object.keys(schedules).length === 0) {
    return {
      visibleActions: [...params.actions],
      pausedActions: [],
      pausedChildren: [],
      weekNumber,
      weekParity,
    };
  }
  const scoped = collectScopedChildren(params);
  const pausedChildren: PausedChildInfo[] = [];
  for (const child of scoped) {
    const sched = getChildWeekSchedule(schedules, child.firstName, child.id);
    if (
      (sched === "even" || sched === "odd") &&
      !isChildActiveInIsoWeek(sched, params.focusIso)
    ) {
      pausedChildren.push({ firstName: child.firstName, schedule: sched });
    }
  }

  const visibleActions: ExtractedAction[] = [];
  const pausedActions: ExtractedAction[] = [];
  for (const action of params.actions) {
    if ((action as { ignoreSamvaer?: boolean }).ignoreSamvaer) {
      visibleActions.push(action);
      continue;
    }
    const refDate = action.date ?? action.deadline ?? params.focusIso;
    const childTokens = (action.child ?? "")
      .split(/\s*(?:&|,)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const isOffWeek =
      childTokens.length > 0 &&
      childTokens.every(
        (tok) =>
          !isChildActiveInIsoWeek(
            getChildWeekSchedule(schedules, tok),
            refDate,
          ),
      );
    if (isOffWeek) {
      pausedActions.push(action);
      if (params.overrideShowAll) visibleActions.push(action);
    } else {
      visibleActions.push(action);
    }
  }

  return {
    visibleActions,
    pausedActions,
    pausedChildren,
    weekNumber,
    weekParity,
  };
}
