import { addDaysIso } from "skole-parser";
import type {
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
} from "../types.ts";
import { isAbsentPresenceStatus } from "./aula-presence-bday-parser.ts";
import {
  appendEntry,
  getSfoWeekWindows,
  isSleepEntryConsistentWithDay,
  KIND_ORDER,
  nowTimeCopenhagen,
  pruneAndCloneHistory,
  type SfoWeekDay,
  type SfoWeekWindow,
  sanitizeDayEntries,
  stripDemoSfoHistory,
} from "./sfo-timeline-helpers.ts";
import { annotateLurTextWithDuration } from "./sleep-duration.ts";

export {
  buildDemoSfoHistory,
  fetchAndBackfillPresenceRegistrations,
} from "./sfo-history-backfill.ts";
export {
  getSfoWeekWindows,
  isSleepEntryConsistentWithDay,
  type SfoWeekDay,
  type SfoWeekWindow,
  stripDemoSfoHistory,
};

/** Merges base and incoming SFO timeline history maps while pruning > 16-day entries. */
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
      const sanitized = sanitizeDayEntries(dayList);
      if (sanitized.length > 0) targetChildMap[dateIso] = sanitized;
      else delete targetChildMap[dateIso];
    }
  }
  return out;
}

/** Merges today's live presence snapshot into local SFO/daycare history without deleting prior logs. */
export function mergeSfoPresenceSnapshot(
  prevHistory: SfoHistoryMap | undefined,
  presence: ChildPresence[],
  todayIso: string,
  nowTimeHHMM = nowTimeCopenhagen(),
): SfoHistoryMap {
  const out = pruneAndCloneHistory(prevHistory, todayIso);
  for (const p of presence) {
    if (isAbsentPresenceStatus(p.statusCode)) {
      if (p.statusCode === 1 || p.statusCode === 2) {
        const childDays = out[p.childId] ?? {};
        out[p.childId] = childDays;
        const fallbackLabel = p.statusCode === 1 ? "Syg" : "Ferie/Fri";
        const dayList = appendEntry(childDays[todayIso] ?? [], {
          time: nowTimeHHMM,
          kind: "status",
          label: p.statusLabel.trim() || fallbackLabel,
        });
        const sanitized = sanitizeDayEntries(dayList);
        if (sanitized.length > 0) childDays[todayIso] = sanitized;
      }
      continue;
    }

    const childDays = out[p.childId] ?? {};
    out[p.childId] = childDays;
    let dayList = childDays[todayIso] ?? [];
    if (p.checkInTime || p.location) {
      dayList = dayList.filter((e) => e.kind !== "status");
    }

    if (p.checkInTime) {
      dayList = appendEntry(dayList, {
        time: p.checkInTime,
        kind: "checkin",
        label: "Tjekket ind",
      });
    }

    const activeAtInstitution =
      !p.isPickedUp &&
      p.statusCode !== 8 &&
      !isAbsentPresenceStatus(p.statusCode);
    if (p.location && activeAtInstitution) {
      dayList = appendEntry(dayList, {
        time: nowTimeHHMM,
        kind: "location",
        label: p.location,
      });
    }

    if (p.sleepSummary) {
      const firstTime = /\d{2}:\d{2}/.exec(p.sleepSummary)?.[0] ?? nowTimeHHMM;
      const ongoingNow =
        !p.isPickedUp && !p.checkOutTime ? nowTimeHHMM : undefined;
      const sleepEntry: SfoTimelineEntry = {
        time: firstTime,
        kind: "sleep",
        label: annotateLurTextWithDuration(
          `Lur ${p.sleepSummary}`,
          true,
          ongoingNow,
        ),
      };
      if (
        isSleepEntryConsistentWithDay(
          sleepEntry,
          p.checkInTime,
          p.checkOutTime,
          nowTimeHHMM,
        )
      ) {
        dayList = appendEntry(dayList, sleepEntry);
      } else {
        dayList = dayList.filter((e) => e.kind !== "sleep");
      }
    }

    if (p.checkOutTime || p.isPickedUp) {
      dayList = appendEntry(dayList, {
        time: p.checkOutTime ?? nowTimeHHMM,
        kind: "checkout",
        label: p.exitWith ? `Hentet · ${p.exitWith}` : "Hentet",
      });
    }

    const sanitized = sanitizeDayEntries(dayList);
    if (sanitized.length > 0) {
      childDays[todayIso] = sanitized;
    } else {
      delete childDays[todayIso];
      if (Object.keys(childDays).length === 0) delete out[p.childId];
    }
  }
  return out;
}
