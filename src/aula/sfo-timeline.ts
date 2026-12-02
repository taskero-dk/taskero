import { addDaysIso } from "skole-parser";
import type {
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
  SfoTimelineKind,
} from "../types.ts";
import { getIsoWeekString, toCopenhagenTime } from "./aula-text-utils.ts";
import { annotateLurTextWithDuration } from "./sleep-duration.ts";

export {
  buildDemoSfoHistory,
  fetchAndBackfillPresenceRegistrations,
} from "./sfo-history-backfill.ts";

const WEEKDAY_NAMES = [
  "Mandag",
  "Tirsdag",
  "Onsdag",
  "Torsdag",
  "Fredag",
] as const;

const KIND_ORDER: Record<SfoTimelineKind, number> = {
  checkin: 0,
  location: 1,
  activity: 2,
  sleep: 3,
  checkout: 4,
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

function nowTimeCopenhagen(): string {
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

function sortDayEntries(entries: SfoTimelineEntry[]): SfoTimelineEntry[] {
  return [...entries].sort((a, b) => {
    const cmp = a.time.localeCompare(b.time);
    if (cmp !== 0) return cmp;
    return KIND_ORDER[a.kind] - KIND_ORDER[b.kind];
  });
}

function appendEntry(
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

function pruneAndCloneHistory(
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
      if (clean.length > 0) cleanDays[dateIso] = clean;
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

export function mergeSfoHistoryMaps(
  base: SfoHistoryMap | undefined,
  incoming: SfoHistoryMap | undefined,
  todayIso: string,
): SfoHistoryMap {
  const out = pruneAndCloneHistory(base, todayIso);
  if (!incoming) return out;
  const cutoffIso = addDaysIso(todayIso, -16);
  for (const [childId, dayMap] of Object.entries(incoming)) {
    if (!dayMap || typeof dayMap !== "object") continue;
    const targetChildMap = out[childId] ?? {};
    out[childId] = targetChildMap;
    for (const [dateIso, entries] of Object.entries(dayMap)) {
      if (dateIso < cutoffIso || !Array.isArray(entries)) continue;
      let dayList = targetChildMap[dateIso] ?? [];
      for (const e of entries) {
        if (
          e &&
          typeof e.time === "string" &&
          typeof e.label === "string" &&
          e.kind in KIND_ORDER
        ) {
          dayList = appendEntry(dayList, e);
        }
      }
      if (dayList.length > 0) targetChildMap[dateIso] = dayList;
    }
  }
  return out;
}

export function mergeSfoPresenceSnapshot(
  prevHistory: SfoHistoryMap | undefined,
  presence: ChildPresence[],
  todayIso: string,
  nowTimeHHMM = nowTimeCopenhagen(),
): SfoHistoryMap {
  const out = pruneAndCloneHistory(prevHistory, todayIso);
  for (const p of presence) {
    const hasActivitySignals = Boolean(
      p.checkInTime ||
        p.checkOutTime ||
        p.location ||
        p.sleepSummary ||
        p.spareTimeActivity,
    );
    if (p.statusCode === 0 && !hasActivitySignals) continue;

    const childDays = out[p.childId] ?? {};
    out[p.childId] = childDays;
    let dayList = childDays[todayIso] ?? [];

    if (p.checkInTime) {
      dayList = appendEntry(dayList, {
        time: p.checkInTime,
        kind: "checkin",
        label: "Tjekket ind",
      });
    }

    const activeAtInstitution =
      !p.isPickedUp &&
      p.statusCode !== 0 &&
      p.statusCode !== 1 &&
      p.statusCode !== 2;
    if (p.location && activeAtInstitution) {
      dayList = appendEntry(dayList, {
        time: nowTimeHHMM,
        kind: "location",
        label: p.location,
      });
    }

    if (p.spareTimeActivity) {
      dayList = appendEntry(dayList, {
        time: nowTimeHHMM,
        kind: "activity",
        label: p.spareTimeActivity,
      });
    }

    if (p.sleepSummary) {
      const firstTime = /^\d{2}:\d{2}/.exec(p.sleepSummary)?.[0] ?? nowTimeHHMM;
      dayList = appendEntry(dayList, {
        time: firstTime,
        kind: "sleep",
        label: `Lur ${p.sleepSummary}`,
      });
    }

    if (p.checkOutTime || p.isPickedUp) {
      dayList = appendEntry(dayList, {
        time: p.checkOutTime ?? nowTimeHHMM,
        kind: "checkout",
        label: p.exitWith ? `Hentet · ${p.exitWith}` : "Hentet",
      });
    }

    if (dayList.length > 0) {
      childDays[todayIso] = dayList;
    }
  }
  return out;
}
