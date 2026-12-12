import { addDaysIso, formatPickedUpShort } from "skole-parser";
import type {
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
} from "../types.ts";
import { isAbsentPresenceStatus } from "./aula-presence-bday-parser.ts";
import { toCopenhagenDateIso } from "./aula-text-utils.ts";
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
  nowTimeHHMM?: string,
): SfoHistoryMap {
  const out = pruneAndCloneHistory(base, todayIso, nowTimeHHMM);
  if (!incoming) return out;
  const cutoffIso = addDaysIso(todayIso, -16);
  for (const [childId, dayMap] of Object.entries(incoming)) {
    if (!dayMap || typeof dayMap !== "object") continue;
    const targetChildMap = out[childId] ?? {};
    out[childId] = targetChildMap;
    for (const [dateIso, entries] of Object.entries(dayMap)) {
      if (dateIso < cutoffIso || dateIso > todayIso || !Array.isArray(entries))
        continue;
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
      const sanitized = sanitizeDayEntries(dayList, {
        isToday: dateIso === todayIso,
        nowTimeHHMM,
      });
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
  nowTimeHHMM?: string,
): SfoHistoryMap {
  const stampNow = nowTimeHHMM ?? nowTimeCopenhagen();
  const realTodayIso = toCopenhagenDateIso(new Date().toISOString());
  const filterNow =
    nowTimeHHMM ?? (todayIso === realTodayIso ? stampNow : undefined);
  const out = pruneAndCloneHistory(prevHistory, todayIso, filterNow);
  for (const p of presence) {
    if (isAbsentPresenceStatus(p.statusCode)) {
      if (p.statusCode === 1 || p.statusCode === 2) {
        const childDays = out[p.childId] ?? {};
        out[p.childId] = childDays;
        const fallbackLabel = p.statusCode === 1 ? "Syg" : "Ferie/Fri";
        const dayList = appendEntry(childDays[todayIso] ?? [], {
          time: stampNow,
          kind: "status",
          label: p.statusLabel.trim() || fallbackLabel,
        });
        const sanitized = sanitizeDayEntries(dayList, {
          isToday: true,
          nowTimeHHMM: filterNow,
        });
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
    if (!p.isPickedUp && !p.checkOutTime && p.statusCode !== 8) {
      dayList = dayList.filter((e) => e.kind !== "checkout");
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
        time: stampNow,
        kind: "location",
        label: p.location,
      });
    }

    if (p.sleepSummary) {
      const firstTime = /\d{2}:\d{2}/.exec(p.sleepSummary)?.[0] ?? stampNow;
      const ongoingNow =
        !p.isPickedUp && !p.checkOutTime ? stampNow : undefined;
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
          stampNow,
        )
      ) {
        dayList = appendEntry(dayList, sleepEntry);
      } else {
        dayList = dayList.filter((e) => e.kind !== "sleep");
      }
    }

    if (p.checkOutTime || p.isPickedUp) {
      const shortExitWith = formatPickedUpShort(p.exitWith);
      dayList = appendEntry(dayList, {
        time: p.checkOutTime ?? stampNow,
        kind: "checkout",
        label: shortExitWith ? `Hentet · ${shortExitWith}` : "Hentet",
      });
    }

    const sanitized = sanitizeDayEntries(dayList, {
      isToday: true,
      nowTimeHHMM: filterNow,
    });
    if (sanitized.length > 0) {
      childDays[todayIso] = sanitized;
    } else {
      delete childDays[todayIso];
      if (Object.keys(childDays).length === 0) delete out[p.childId];
    }
  }
  return out;
}
