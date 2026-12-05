import { addDaysIso } from "skole-parser";
import type {
  SfoHistoryMap,
  SfoTimelineEntry,
  SfoTimelineKind,
} from "../types.ts";
import {
  isSleepIntervalConsistent,
  toClockMins,
} from "./aula-presence-bday-parser.ts";
import { getIsoWeekString, toCopenhagenTime } from "./aula-text-utils.ts";
import { annotateLurTextWithDuration } from "./sleep-duration.ts";

const WEEKDAY_NAMES = [
  "Mandag",
  "Tirsdag",
  "Onsdag",
  "Torsdag",
  "Fredag",
] as const;

export const KIND_ORDER: Record<SfoTimelineKind, number> = {
  checkin: 0,
  location: 1,
  activity: 2,
  sleep: 3,
  checkout: 4,
  status: 5,
};

export interface SfoWeekDay {
  iso: string;
  weekdayName: string;
  shortDate: string;
}

export interface SfoWeekWindow {
  isoWeek: string;
  weekNumber: number;
  days: SfoWeekDay[];
}

export function nowTimeCopenhagen(): string {
  return (
    toCopenhagenTime(new Date().toISOString()) ??
    new Date().toISOString().slice(11, 16)
  );
}

function formatShortDate(iso: string): string {
  const m = Number(iso.slice(5, 7));
  const d = Number(iso.slice(8, 10));
  return `${d}/${m}`;
}

export function getSfoWeekWindows(todayIso: string): {
  thisWeek: SfoWeekWindow;
  prevWeek: SfoWeekWindow;
} {
  const anchor = new Date(`${todayIso}T12:00:00Z`);
  const dow = anchor.getUTCDay();
  const offsetToMonday = dow === 0 ? -6 : 1 - dow;
  const mondayThis = addDaysIso(todayIso, offsetToMonday);
  const mondayPrev = addDaysIso(mondayThis, -7);

  const buildWindow = (mondayIso: string): SfoWeekWindow => {
    const isoWeek = getIsoWeekString(new Date(`${mondayIso}T12:00:00Z`));
    const weekNumber = Number(isoWeek.split("-W")[1] ?? "0");
    const days: SfoWeekDay[] = WEEKDAY_NAMES.map((weekdayName, idx) => {
      const iso = addDaysIso(mondayIso, idx);
      return { iso, weekdayName, shortDate: formatShortDate(iso) };
    });
    return { isoWeek, weekNumber, days };
  };

  return {
    thisWeek: buildWindow(mondayThis),
    prevWeek: buildWindow(mondayPrev),
  };
}

function normalizeLabelKey(label: string): string {
  return label.trim().replace(/\s+/g, " ").toLowerCase();
}

const SLEEP_SPAN_RE =
  /(\d{1,2}:\d{2})(?:\s*(?:[-–—]|til)\s*(\d{1,2}:\d{2}))?/gi;

export function isSleepEntryConsistentWithDay(
  entry: SfoTimelineEntry,
  checkInTime?: string | null,
  checkOutTime?: string | null,
  nowTimeHHMM?: string | null,
): boolean {
  const inM = toClockMins(checkInTime ?? null);
  const outM = toClockMins(checkOutTime ?? null);
  const nowM = toClockMins(nowTimeHHMM ?? null);
  if (inM === null && outM === null && nowM === null) return true;
  const matches = [...entry.label.matchAll(SLEEP_SPAN_RE)];
  const spans: Array<[string, string | null]> =
    matches.length > 0
      ? matches.map((m) => [m[1] ?? "", m[2] ?? null])
      : [[entry.time, null]];
  for (const [sRaw, eRaw] of spans) {
    const sM = toClockMins(sRaw);
    if (sM === null) continue;
    const eM = toClockMins(eRaw);
    if (!isSleepIntervalConsistent(sM, eM, inM, outM, nowM)) return false;
  }
  return true;
}

export function sanitizeDayEntries(
  entries: SfoTimelineEntry[],
): SfoTimelineEntry[] {
  const checkInTime = entries.find((e) => e.kind === "checkin")?.time ?? null;
  const checkOutTime = entries.find((e) => e.kind === "checkout")?.time ?? null;
  if (!checkInTime && !checkOutTime) return entries;
  return entries.filter(
    (e) =>
      e.kind !== "sleep" ||
      isSleepEntryConsistentWithDay(e, checkInTime, checkOutTime),
  );
}

function sortDayEntries(entries: SfoTimelineEntry[]): SfoTimelineEntry[] {
  return [...entries].sort((a, b) => {
    const cmp = a.time.localeCompare(b.time);
    if (cmp !== 0) return cmp;
    return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  });
}

export function appendEntry(
  list: SfoTimelineEntry[],
  entry: SfoTimelineEntry,
): SfoTimelineEntry[] {
  const trimmedLabel = entry.label.trim();
  if (!entry.time || !trimmedLabel) return list;
  const clean: SfoTimelineEntry = {
    time: entry.time.slice(0, 5),
    kind: entry.kind,
    label: annotateLurTextWithDuration(trimmedLabel, entry.kind === "sleep"),
  };

  if (clean.kind === "checkin" || clean.kind === "sleep") {
    const filtered = list.filter((e) => e.kind !== clean.kind);
    filtered.push(clean);
    return sortDayEntries(filtered);
  }

  if (clean.kind === "status") {
    const existing = list.find((e) => e.kind === "status");
    if (
      existing &&
      normalizeLabelKey(existing.label) === normalizeLabelKey(clean.label)
    ) {
      return list;
    }
    const filtered = list.filter((e) => e.kind !== "status");
    filtered.push(clean);
    return sortDayEntries(filtered);
  }

  if (clean.kind === "checkout") {
    const existing = list.find((e) => e.kind === "checkout");
    if (existing?.label.includes("·") && !clean.label.includes("·")) {
      return list;
    }
    const filtered = list.filter((e) => e.kind !== "checkout");
    filtered.push(clean);
    return sortDayEntries(filtered);
  }

  if (clean.kind === "location") {
    const locs = list.filter((e) => e.kind === "location");
    const last = locs[locs.length - 1];
    if (
      last &&
      normalizeLabelKey(last.label) === normalizeLabelKey(clean.label)
    ) {
      return list;
    }
    return sortDayEntries([...list, clean]);
  }

  const dup = list.some(
    (e) =>
      e.kind === "activity" &&
      normalizeLabelKey(e.label) === normalizeLabelKey(clean.label),
  );
  return dup ? list : sortDayEntries([...list, clean]);
}

export function pruneAndCloneHistory(
  history: SfoHistoryMap | undefined,
  todayIso: string,
): SfoHistoryMap {
  const cutoffIso = addDaysIso(todayIso, -16);
  const out: SfoHistoryMap = {};
  if (!history) return out;
  for (const [childId, dayMap] of Object.entries(history)) {
    if (!dayMap || typeof dayMap !== "object") continue;
    const cleanDays: Record<string, SfoTimelineEntry[]> = {};
    for (const [dateIso, entries] of Object.entries(dayMap)) {
      if (dateIso < cutoffIso || !Array.isArray(entries)) continue;
      let clean: SfoTimelineEntry[] = [];
      for (const e of entries) {
        if (
          e &&
          typeof e.time === "string" &&
          typeof e.label === "string" &&
          e.kind in KIND_ORDER
        ) {
          clean = appendEntry(clean, e);
        }
      }
      const sanitized = sanitizeDayEntries(clean);
      if (sanitized.length > 0) cleanDays[dateIso] = sanitized;
    }
    if (Object.keys(cleanDays).length > 0) out[childId] = cleanDays;
  }
  return out;
}

const DEMO_SFO_KEYS = new Set(["c-emil", "c-freja", "demo-c1", "demo-c2"]);

/** Strips legacy demo child keys (and orphaned non-live keys) from SFO history. */
export function stripDemoSfoHistory(
  history: SfoHistoryMap | undefined,
  liveChildren?: Array<{ id: string }>,
): SfoHistoryMap {
  if (!history) return {};
  const liveIds = new Set(
    (liveChildren ?? []).map((c) => c.id.trim()).filter(Boolean),
  );
  const out: SfoHistoryMap = {};
  for (const [childKey, dayMap] of Object.entries(history)) {
    if (!dayMap || typeof dayMap !== "object") continue;
    const trimmed = childKey.trim();
    if (!trimmed) continue;
    if (DEMO_SFO_KEYS.has(trimmed.toLowerCase()) && !liveIds.has(trimmed)) {
      continue;
    }
    if (liveIds.size > 0 && !liveIds.has(trimmed)) {
      continue;
    }
    out[childKey] = dayMap;
  }
  return out;
}
