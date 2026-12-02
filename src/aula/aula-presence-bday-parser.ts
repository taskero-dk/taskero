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
};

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

function formatSleepSummary(rawIntervals: unknown): string | null {
  if (!Array.isArray(rawIntervals) || rawIntervals.length === 0) return null;
  const intervals: Array<{ start: string | null; end: string | null }> = [];
  for (const item of rawIntervals) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const start = toCopenhagenTime(
      String(rec.startTime ?? rec.start ?? rec.from ?? ""),
    );
    const end = toCopenhagenTime(
      String(rec.endTime ?? rec.end ?? rec.to ?? ""),
    );
    intervals.push({ start, end });
  }
  return formatSleepIntervalsSummary(intervals);
}

export function normalizePresence(
  raw: Record<string, unknown>,
  child: AulaChild,
): ChildPresence {
  const statusCode = Number(raw.status ?? -1);
  const rawEntry = typeof raw.entryTime === "string" ? raw.entryTime : null;
  const entryTime =
    rawEntry && rawEntry !== "00:00:00" && rawEntry !== "23:59:00"
      ? toCopenhagenTime(rawEntry)
      : null;
  const rawExit = typeof raw.exitTime === "string" ? raw.exitTime : null;
  const exitTime =
    rawExit && rawExit !== "23:59:00" ? toCopenhagenTime(rawExit) : null;
  const checkInTime = toCopenhagenTime(
    typeof raw.checkInTime === "string" ? raw.checkInTime : null,
  );
  const checkOutTime = toCopenhagenTime(
    typeof raw.checkOutTime === "string" ? raw.checkOutTime : null,
  );
  const sleepSummary = formatSleepSummary(raw.sleepIntervals);
  const activityType = parseActivityType(raw.activityType);
  const location = parseLocationName(raw.location);
  const isPickedUp = statusCode === 8 || checkOutTime !== null;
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
      typeof raw.exitWith === "string" && raw.exitWith.trim()
        ? raw.exitWith.trim()
        : null,
    selfDeciderStartTime: toCopenhagenTime(
      typeof raw.selfDeciderStartTime === "string"
        ? raw.selfDeciderStartTime
        : null,
    ),
    selfDeciderEndTime: toCopenhagenTime(
      typeof raw.selfDeciderEndTime === "string"
        ? raw.selfDeciderEndTime
        : null,
    ),
    spareTimeActivity: parseSpareTimeActivity(raw.spareTimeActivity),
    sleepSummary,
    activityType,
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
