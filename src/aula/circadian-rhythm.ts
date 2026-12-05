import {
  actionMatchesChild,
  addDaysIso,
  classifyAudienceStream,
  type ExtractedAction,
  parseIsoParts,
  sortActionsByPriority,
  type TimetableLesson,
} from "skole-parser";
import type { ChildPresence } from "../types.ts";
import { isMilestoneChecked } from "./action-milestones.ts";

export type CircadianPhaseId =
  | "morning_rush"
  | "daytime_admin"
  | "evening_prep"
  | "night_calm";

export interface CircadianPhaseInput {
  now?: Date | string | number;
  todayIso?: string;
  presence?: ChildPresence[];
  lessons?: TimetableLesson[];
  actions: ExtractedAction[];
  doneIds?: Iterable<string>;
  showTomorrowOverride?: boolean;
  eveningWindowEnabled?: boolean;
}

export interface CircadianPhaseResult {
  phase: CircadianPhaseId;
  label: string;
  todayIso: string;
  startIso: string;
  focusIso: string;
  copenhagenTime: string;
  isMondayFocus: boolean;
  allChildrenCheckedOut: boolean;
  activePending: ExtractedAction[];
  dueParentTasks: ExtractedAction[];
  hiddenParentTasks: ExtractedAction[];
  hiddenUpcomingTasks: ExtractedAction[];
  activeDoneActions: ExtractedAction[];
  otherDoneActions: ExtractedAction[];
  missingBagCount: number;
  arrivalSummaries: Array<{ childName: string; summary: string }>;
  focusLessons: TimetableLesson[];
}

const RESET_RE =
  /(?<![\p{L}\d])(?:unknown|unavailable|ukendt|ikke[\s_]+kommet|ferie[\s_/]*fri|ferie_overnight)(?![\p{L}\d])/iu;
const NON_OUT_RE = /^(?:ferie|fri|syg|til[\s_]+stede|på[\s_]+tur|sover)$/i;
const OUT_RE =
  /(?<![\p{L}\d])(?:hentet|gået(?:[_\s]+selv)?|gaaet[_\s]+selv|tjekket[_\s]+ud|checked[_\s]+out|fri[_\s]+efter[_\s]+skole)(?![\p{L}\d])/iu;
const CPH_FMT = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Copenhagen",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** Resolves Copenhagen wall-clock date (`YYYY-MM-DD`), clock string, and minutes. */
export function getCopenhagenClockParts(now?: Date | string | number) {
  const raw = now === undefined ? new Date() : new Date(now);
  const d = Number.isNaN(raw.getTime()) ? new Date() : raw;
  const m: Record<string, string> = {};
  for (const p of CPH_FMT.formatToParts(d)) {
    if (p.type !== "literal") m[p.type] = p.value;
  }
  const h = Number(m.hour ?? "12") % 24;
  const min = Number(m.minute ?? "0") % 60;
  return {
    todayIso: `${m.year ?? "2026"}-${m.month ?? "11"}-${m.day ?? "26"}`,
    minutesOfDay: h * 60 + min,
    copenhagenTime: `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`,
  };
}

/** True only for active checkout (`hentet`/`gået`), ignoring ~04:00 reset states. */
export function isChildCheckedOut(p: ChildPresence): boolean {
  const label = (p.statusLabel ?? "").trim();
  if (!label) return p.statusCode === 8 && Boolean(p.checkOutTime);
  if (RESET_RE.test(label) || NON_OUT_RE.test(label)) return false;
  if (OUT_RE.test(label)) return true;
  if ([-1, 0, 1, 2, 3, 4, 5].includes(p.statusCode)) return false;
  return p.statusCode === 8 || p.isPickedUp === true;
}

const inRange = (a: ExtractedAction, s: string, e: string) =>
  (a.date !== null && a.date >= s && a.date <= e) ||
  (a.deadline !== null && a.deadline >= s && a.deadline <= e);
const isBag = (a: ExtractedAction) =>
  classifyAudienceStream(a) === "kid_packing" || a.type === "aendring";
const isParent = (a: ExtractedAction) =>
  classifyAudienceStream(a) === "parent_task" && a.type !== "aendring";

function buildArrivalSummaries(
  presence: ChildPresence[],
  lessons: TimetableLesson[],
  focusIso: string,
) {
  return presence.flatMap((p) => {
    const parts: string[] = [];
    if (isChildCheckedOut(p)) {
      parts.push(p.checkOutTime ? `Hentet ${p.checkOutTime}` : "Hentet");
    } else if (/^syg$/i.test(p.statusLabel.trim())) {
      parts.push("Syg");
    } else {
      const slot = lessons
        .filter(
          (l) =>
            l.date === focusIso && actionMatchesChild(l.child, p.childName),
        )
        .map(
          (l) =>
            /^(\d{1,2}:\d{2})/
              .exec(l.note?.trim() ?? "")?.[1]
              ?.padStart(5, "0") ?? "",
        )
        .filter(Boolean)
        .sort()[0];
      const arrival = p.entryTime ?? p.checkInTime ?? (slot || null);
      if (arrival) parts.push(`Møder ${arrival}`);
      if (p.selfDeciderStartTime)
        parts.push(`Gå-selv ${p.selfDeciderStartTime}`);
      const exit = p.exitTime ?? p.checkOutTime;
      if (exit) parts.push(`Hentes ${exit}`);
      if (
        !parts.length &&
        p.statusLabel.trim() &&
        !RESET_RE.test(p.statusLabel)
      ) {
        parts.push(p.location || p.statusLabel);
      }
    }
    return parts.length
      ? [{ childName: p.childName, summary: parts.join(" · ") }]
      : [];
  });
}

/** Resolves focus day ISO (`YYYY-MM-DD`) with Friday->Monday and evening/override parity. */
export function resolveFocusDayIso(
  todayIso: string,
  hour: number,
  options?: {
    showTomorrowOverride?: boolean;
    eveningWindowEnabled?: boolean;
  },
): string {
  const iso = parseIsoParts(todayIso);
  const weekday = iso
    ? new Date(Date.UTC(iso.year, iso.month - 1, iso.day)).getUTCDay()
    : 1;
  const nextSchoolDayIso = addDaysIso(
    todayIso,
    weekday === 5 ? 3 : weekday === 6 ? 2 : 1,
  );
  if (options?.showTomorrowOverride === true) return nextSchoolDayIso;
  if (options?.showTomorrowOverride === false) return todayIso;
  if (weekday === 6) return nextSchoolDayIso;
  if (weekday === 0) {
    return options?.eveningWindowEnabled === false
      ? todayIso
      : nextSchoolDayIso;
  }
  if (hour >= 16 && options?.eveningWindowEnabled !== false) {
    return nextSchoolDayIso;
  }
  return todayIso;
}

/** Resolves the 4-phase Copenhagen circadian mode with overnight reset immunity. */
export function resolveCircadianPhase(
  input: CircadianPhaseInput,
): CircadianPhaseResult {
  const clock = getCopenhagenClockParts(input.now);
  const todayIso =
    input.now === undefined && input.todayIso && parseIsoParts(input.todayIso)
      ? input.todayIso
      : clock.todayIso;
  const iso = parseIsoParts(todayIso);
  const weekday = iso
    ? new Date(Date.UTC(iso.year, iso.month - 1, iso.day)).getUTCDay()
    : 1;
  const isWeekend = weekday === 0 || weekday === 6;
  const mins = clock.minutesOfDay;
  const hour = Math.floor(mins / 60);
  const presence = input.presence ?? [];
  const lessons = input.lessons ?? [];
  const doneSet = new Set(input.doneIds ?? []);
  const allChildrenCheckedOut =
    presence.length > 0 && presence.every(isChildCheckedOut);
  const isPreDawn = mins < 330;
  const eveningAutoEnabled = input.eveningWindowEnabled !== false;

  const effectiveOverride =
    input.showTomorrowOverride !== undefined
      ? input.showTomorrowOverride
      : allChildrenCheckedOut && !isPreDawn
        ? true
        : undefined;
  const focusIso = resolveFocusDayIso(todayIso, hour, {
    showTomorrowOverride: effectiveOverride,
    eveningWindowEnabled: input.eveningWindowEnabled,
  });

  let phase: CircadianPhaseId = "daytime_admin";
  if (input.showTomorrowOverride === true) {
    phase = mins >= 1260 ? "night_calm" : "evening_prep";
  } else if (input.showTomorrowOverride === false) {
    phase = mins >= 330 && mins < 510 ? "morning_rush" : "daytime_admin";
  } else if (mins >= 1260 || isPreDawn) {
    phase = "night_calm";
  } else if (
    allChildrenCheckedOut ||
    isWeekend ||
    (eveningAutoEnabled && mins >= 960)
  ) {
    phase = focusIso > todayIso ? "evening_prep" : "daytime_admin";
  } else if (mins < 510) {
    phase = "morning_rush";
  }

  const startIso = focusIso > todayIso ? addDaysIso(todayIso, 1) : todayIso;
  const undated = (a: ExtractedAction) =>
    a.type === "aendring" && !a.date && !a.deadline;
  const isDueParent = (a: ExtractedAction) =>
    isParent(a) && inRange(a, todayIso, focusIso);

  const pending = input.actions.filter((a) => !isMilestoneChecked(a, doneSet));
  const done = input.actions.filter((a) => doneSet.has(a.id));
  const activePending = sortActionsByPriority(
    pending.filter((a) => {
      if (phase === "morning_rush")
        return isBag(a) && (inRange(a, todayIso, todayIso) || undated(a));
      if (phase === "daytime_admin")
        return (
          isParent(a) ||
          (a.type === "aendring" &&
            (inRange(a, todayIso, todayIso) || undated(a)))
        );
      return (
        (isBag(a) &&
          (inRange(a, startIso, focusIso) ||
            (phase === "evening_prep" && undated(a)))) ||
        isDueParent(a)
      );
    }),
    focusIso,
  );
  const dueParentTasks =
    phase === "evening_prep" || phase === "night_calm"
      ? activePending.filter(isParent)
      : [];
  const hiddenParentTasks = sortActionsByPriority(
    phase === "daytime_admin"
      ? []
      : phase === "morning_rush"
        ? pending.filter(isParent)
        : pending.filter((a) => isParent(a) && !isDueParent(a)),
    focusIso,
  );
  const activeIds = new Set(activePending.map((a) => a.id));
  const parentIds = new Set(hiddenParentTasks.map((a) => a.id));
  const activeDoneActions = done.filter((a) => {
    if (phase === "morning_rush")
      return (
        inRange(a, todayIso, todayIso) ||
        undated(a) ||
        (!a.date && !a.deadline && isBag(a))
      );
    if (phase === "daytime_admin")
      return isParent(a) || inRange(a, todayIso, todayIso);
    return (isBag(a) && inRange(a, startIso, focusIso)) || isDueParent(a);
  });
  const activeDoneIds = new Set(activeDoneActions.map((a) => a.id));
  const dueBagPendingCount = activePending.filter(isBag).length;
  const dueParentPendingCount = dueParentTasks.length;
  const missingBagCount =
    phase === "night_calm" || phase === "evening_prep"
      ? dueBagPendingCount
      : pending.filter((a) => isBag(a) && inRange(a, startIso, focusIso))
          .length;
  const isMondayFocus =
    focusIso > addDaysIso(todayIso, 1) ||
    (weekday === 0 && focusIso > todayIso);

  let nightLabel = isMondayFocus
    ? "Nattero · Alt er klaret til mandag"
    : focusIso === todayIso
      ? "Nattero · Alt er klaret til i dag"
      : "Nattero · Alt er klaret til i morgen";
  if (dueBagPendingCount > 0 && dueParentPendingCount === 0) {
    nightLabel = `Nattero · ${dueBagPendingCount} ting mangler i tasken`;
  } else if (dueBagPendingCount === 0 && dueParentPendingCount > 0) {
    nightLabel = `Nattero · ${dueParentPendingCount} betaling / svarfrist mangler`;
  } else if (dueBagPendingCount > 0 && dueParentPendingCount > 0) {
    nightLabel = `Nattero · ${dueBagPendingCount} i tasken · ${dueParentPendingCount} opgave${dueParentPendingCount === 1 ? "" : "r"}`;
  }

  const label =
    phase === "morning_rush"
      ? "Sidste tjek inden afgang"
      : phase === "daytime_admin"
        ? "Forældreopgaver i dagtimerne"
        : phase === "evening_prep"
          ? isMondayFocus
            ? "Mandag / næste skoledag"
            : "Pak til i morgen"
          : nightLabel;

  return {
    phase,
    label,
    todayIso,
    startIso,
    focusIso,
    copenhagenTime: clock.copenhagenTime,
    isMondayFocus,
    allChildrenCheckedOut,
    activePending,
    dueParentTasks,
    hiddenParentTasks,
    hiddenUpcomingTasks: sortActionsByPriority(
      pending.filter((a) => !activeIds.has(a.id) && !parentIds.has(a.id)),
      focusIso,
    ),
    activeDoneActions,
    otherDoneActions: done.filter((a) => !activeDoneIds.has(a.id)),
    missingBagCount,
    arrivalSummaries: buildArrivalSummaries(presence, lessons, focusIso),
    focusLessons: lessons.filter((l) => l.date === focusIso),
  };
}
