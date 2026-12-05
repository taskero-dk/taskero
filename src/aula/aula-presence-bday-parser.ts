import {
  addDaysIso,
  diffDaysIso,
  type ExtractedAction,
  hashContent,
  LEAD_DAYS_BY_TYPE,
} from "skole-parser";
import type { AulaChild, ChildPresence, ClassmateBirthday } from "../types.ts";
import { toCopenhagenDateIso, toCopenhagenTime } from "./aula-text-utils.ts";
import {
  isDaycareGroupName,
  isDaycareInstitutionName,
} from "./daycare-mode.ts";
import {
  annotateLurTextWithDuration,
  formatSleepIntervalsSummary,
} from "./sleep-duration.ts";

export const PRESENCE_LABELS: Record<number, string> = {
  0: "Ikke kommet",
  1: "Syg",
  2: "Ferie/Fri",
  3: "Til stede",
  4: "På tur",
  5: "Sover",
  6: "Til undervisning",
  7: "I SFO",
  8: "Hentet / Gået",
  9: "Ikke mødt",
};

export const isAbsentPresenceStatus = (statusCode: number): boolean =>
  statusCode === 0 || statusCode === 1 || statusCode === 2 || statusCode === 9;

const REJECT_CLOCKS = new Set(" null 00:00 00:00:00 23:59 23:59:00".split(" "));

export function parsePresenceClock(
  raw: unknown,
  todayIso?: string,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (REJECT_CLOCKS.has(trimmed.toLowerCase())) return null;
  if (
    /^\d{4}-\d{2}-\d{2}/.test(trimmed) &&
    todayIso &&
    toCopenhagenDateIso(trimmed) !== todayIso
  ) {
    return null;
  }
  const hhmm = toCopenhagenTime(trimmed);
  return hhmm && hhmm !== "00:00" && hhmm !== "23:59" ? hhmm : null;
}

export function toClockMins(hhmm: string | null): number | null {
  const m = hhmm ? /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim()) : null;
  if (!m?.[1] || !m[2]) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? h * 60 + min : null;
}

export function isSleepIntervalConsistent(
  sM: number,
  eM: number | null,
  inM: number | null,
  outM: number | null,
  nowM: number | null,
): boolean {
  if (outM !== null && (sM >= outM || (eM !== null && eM > outM + 10)))
    return false;
  if (inM !== null && (sM < inM - 10 || (eM !== null && eM <= inM)))
    return false;
  if (nowM !== null && (sM > nowM + 10 || (eM !== null && eM > nowM + 10)))
    return false;
  return true;
}

const hasMismatchedDate = (values: unknown[], todayIso?: string): boolean =>
  Boolean(todayIso) &&
  values.some(
    (v) =>
      typeof v === "string" &&
      /^\d{4}-\d{2}-\d{2}/.test(v.trim()) &&
      toCopenhagenDateIso(v.trim()) !== todayIso,
  );

const ACTIVITY_TYPE_LABELS: Record<number, string> = {
  0: "Hentes af",
  1: "Gå-selv",
  2: "Sendes hjem",
  3: "Med hjem med",
  4: "Afleveringstid",
};

function parseLocationName(rawLocation: unknown): string | null {
  if (typeof rawLocation === "string") {
    return rawLocation.trim() || null;
  }
  if (rawLocation && typeof rawLocation === "object") {
    const rec = rawLocation as Record<string, unknown>;
    const name = typeof rec.name === "string" ? rec.name.trim() : "";
    const desc =
      typeof rec.description === "string" ? rec.description.trim() : "";
    return name || desc || null;
  }
  return null;
}

function parseSpareTimeActivity(raw: unknown): string | null {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed ? annotateLurTextWithDuration(trimmed) : null;
  }
  if (raw && typeof raw === "object") {
    const rec = raw as Record<string, unknown>;
    const start = toCopenhagenTime(
      typeof rec.startTime === "string" ? rec.startTime : null,
    );
    const end = toCopenhagenTime(
      typeof rec.endTime === "string" ? rec.endTime : null,
    );
    const comment = typeof rec.comment === "string" ? rec.comment.trim() : "";
    const title = typeof rec.name === "string" ? rec.name.trim() : "";
    const span = start && end ? `${start}-${end}` : (start ?? "");
    const text = comment || title;
    const joined = [span, text].filter(Boolean).join(" ");
    return joined ? annotateLurTextWithDuration(joined) : null;
  }
  return null;
}

function parseActivityType(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return ACTIVITY_TYPE_LABELS[raw] ?? null;
  }
  if (typeof raw === "string" && raw.trim()) {
    const num = Number(raw.trim());
    if (Number.isFinite(num) && /^\d+$/.test(raw.trim())) {
      return ACTIVITY_TYPE_LABELS[num] ?? raw.trim();
    }
    return raw.trim();
  }
  return null;
}

const SLEEP_DATE_KEYS =
  "date day createdAt updatedAt startTime start from endTime end to".split(" ");

export function formatSleepSummary(
  rawIntervals: unknown,
  opts?: {
    todayIso?: string;
    nowTimeHHMM?: string;
    checkInTime?: string | null;
    checkOutTime?: string | null;
  },
): string | null {
  if (!Array.isArray(rawIntervals) || rawIntervals.length === 0) return null;
  const { todayIso, nowTimeHHMM, checkInTime, checkOutTime } = opts ?? {};
  const [inM, outM, nowM] = [
    toClockMins(checkInTime ?? null),
    toClockMins(checkOutTime ?? null),
    toClockMins(nowTimeHHMM ?? null),
  ];
  const intervals: Array<{ start: string | null; end: string | null }> = [];
  for (const item of rawIntervals) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    const dates = SLEEP_DATE_KEYS.map((k) => r[k]);
    if (hasMismatchedDate(dates, todayIso)) continue;
    const start = parsePresenceClock(
      r.startTime ?? r.start ?? r.from ?? null,
      todayIso,
    );
    const sM = toClockMins(start);
    if (!start || sM === null) continue;
    const end = parsePresenceClock(
      r.endTime ?? r.end ?? r.to ?? null,
      todayIso,
    );
    if (!isSleepIntervalConsistent(sM, toClockMins(end), inM, outM, nowM))
      continue;
    intervals.push({ start, end });
  }
  return formatSleepIntervalsSummary(intervals);
}

function resolvePresenceStatusCode(raw: Record<string, unknown>): number {
  if (
    raw.isSick === true ||
    raw.sick === true ||
    (typeof raw.status === "string" &&
      /^\s*syg(?:emeldt)?\s*$/i.test(raw.status))
  ) {
    return 1;
  }
  const n = Number(raw.status ?? -1);
  return raw.isOnVacation === true && (n <= 0 || !Number.isFinite(n)) ? 2 : n;
}

export function normalizePresence(
  raw: Record<string, unknown>,
  child: AulaChild,
  ctx?: { todayIso?: string; nowTimeHHMM?: string },
): ChildPresence {
  const statusCode = resolvePresenceStatusCode(raw);
  const { todayIso, nowTimeHHMM } = ctx ?? {};
  const staleDate = hasMismatchedDate([raw.date, raw.byDate], todayIso);
  const sickOrVac = statusCode === 1 || statusCode === 2;
  const suppress = isAbsentPresenceStatus(statusCode) || staleDate;
  const ck = parsePresenceClock;
  const entryTime = sickOrVac ? null : ck(raw.entryTime);
  const exitTime = sickOrVac ? null : ck(raw.exitTime);
  const checkInTime = suppress ? null : ck(raw.checkInTime, todayIso);
  const checkOutTime = suppress ? null : ck(raw.checkOutTime, todayIso);
  const sleepSummary = suppress
    ? null
    : formatSleepSummary(raw.sleepIntervals, {
        todayIso,
        nowTimeHHMM,
        checkInTime,
        checkOutTime,
      });
  const location = suppress ? null : parseLocationName(raw.location);
  const isPickedUp = !suppress && (statusCode === 8 || checkOutTime !== null);
  const statusLabel =
    PRESENCE_LABELS[statusCode] ??
    (Number.isFinite(statusCode) &&
    statusCode > 0 &&
    !isPickedUp &&
    (Boolean(checkInTime) || Boolean(location))
      ? "Til stede"
      : "Ukendt");
  const rawComment =
    typeof raw.comment === "string" && raw.comment.trim()
      ? raw.comment.trim()
      : null;

  return {
    childId: child.id,
    childName: child.firstName,
    statusCode,
    statusLabel,
    location,
    checkInTime,
    checkOutTime,
    entryTime,
    exitTime,
    exitWith:
      !sickOrVac && typeof raw.exitWith === "string" && raw.exitWith.trim()
        ? raw.exitWith.trim()
        : null,
    selfDeciderStartTime: sickOrVac ? null : ck(raw.selfDeciderStartTime),
    selfDeciderEndTime: sickOrVac ? null : ck(raw.selfDeciderEndTime),
    spareTimeActivity: sickOrVac
      ? null
      : parseSpareTimeActivity(raw.spareTimeActivity),
    sleepSummary,
    activityType: parseActivityType(raw.activityType),
    comment: rawComment ? annotateLurTextWithDuration(rawComment) : null,
    isPickedUp,
  };
}

export function computeUpcomingBirthdays(params: {
  contacts: Array<{ name: string; birthday: string; profileId: string }>;
  childName: string;
  todayIso: string;
  horizonDays?: number;
  child?: Pick<
    AulaChild,
    "institutionName" | "className" | "groupNames"
  > | null;
  isDaycare?: boolean;
}): { birthdays: ClassmateBirthday[]; actions: ExtractedAction[] } {
  const horizon = params.horizonDays ?? 28;
  const todayYear = Number(params.todayIso.slice(0, 4));
  const maxIso = addDaysIso(params.todayIso, horizon);
  const birthdays: ClassmateBirthday[] = [];
  const actions: ExtractedAction[] = [];

  for (const contact of params.contacts) {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(contact.birthday);
    if (!m?.[1] || !m[2] || !m[3]) continue;
    const birthYear = Number(m[1]);
    const mmdd = `${m[2]}-${m[3]}`;
    let candidate = `${todayYear}-${mmdd}`;
    if (candidate < params.todayIso) {
      candidate = `${todayYear + 1}-${mmdd}`;
    }
    if (candidate > maxIso) continue;
    const daysUntil = diffDaysIso(candidate, params.todayIso);
    const targetYear = Number(candidate.slice(0, 4));
    const turningAge =
      birthYear > 1990 && birthYear <= targetYear
        ? targetYear - birthYear
        : null;
    const first = contact.name.split(/\s+/)[0] ?? contact.name;
    const isDaycareBday = Boolean(
      params.isDaycare ||
        isDaycareInstitutionName(params.child?.institutionName) ||
        isDaycareGroupName(params.child?.className) ||
        (turningAge !== null && turningAge <= 5),
    );

    birthdays.push({
      profileId: contact.profileId,
      name: contact.name,
      childName: params.childName,
      nextDateIso: candidate,
      daysUntil,
      turningAge,
    });

    actions.push({
      id: hashContent(
        `bday|${params.childName}|${contact.profileId}|${candidate}`,
      ),
      child: params.childName,
      source: "calendar",
      date: candidate,
      deadline: null,
      type: "foedselsdag",
      title: `${isDaycareBday ? "Kammerat" : "Klassekammerat"} ${first}${turningAge ? ` (${turningAge} år)` : ""} har fødselsdag`,
      timePlace: null,
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      quote: `${contact.name} fra ${params.childName}s ${isDaycareBday ? "stue" : "klasse"} har fødselsdag d. ${Number(m[3])}/${Number(m[2])}.`,
      prepLeadDays: LEAD_DAYS_BY_TYPE.foedselsdag,
      smsRsvpHref: null,
    });
  }

  birthdays.sort((a, b) => a.daysUntil - b.daysUntil);
  return { birthdays, actions };
}

export function parseVacationRegistrations(
  data: unknown,
  children: AulaChild[],
  todayIso: string,
): ExtractedAction[] {
  if (!Array.isArray(data)) return [];
  const childById = new Map(children.map((c) => [c.id, c]));
  const out: ExtractedAction[] = [];

  for (const item of data) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const title = String(rec.title ?? rec.name ?? "Ferie-registrering").trim();
    const deadlineIso = toCopenhagenDateIso(
      String(
        rec.deadline ?? rec.responseDeadline ?? rec.lastResponseDate ?? "",
      ),
    );
    const startIso = toCopenhagenDateIso(String(rec.startDate ?? ""));
    const status = String(rec.status ?? rec.answerStatus ?? "").toLowerCase();
    const needsAnswer =
      rec.requiresAnswer === true ||
      status === "unanswered" ||
      status === "pending" ||
      status === "0" ||
      !rec.answered;
    if (!needsAnswer || !deadlineIso || deadlineIso < todayIso) continue;

    const child = childById.get(
      String(rec.childId ?? rec.institutionProfileId ?? ""),
    );
    out.push({
      id: hashContent(`vac|${child?.id ?? "all"}|${title}|${deadlineIso}`),
      ...(child ? { child: child.firstName } : {}),
      source: "calendar",
      date: startIso,
      deadline: deadlineIso,
      type: "svarfrist",
      title: `Ferie-registrering: ${title}`.slice(0, 60),
      timePlace: child?.institutionName ?? null,
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: "https://www.aula.dk",
      quote: `Registrér feriepasning i Aula senest ${deadlineIso}.`,
      prepLeadDays: LEAD_DAYS_BY_TYPE.svarfrist,
      smsRsvpHref: null,
    });
  }

  return out;
}
