import {
  addDaysIso,
  diffDaysIso,
  parseIsoParts,
} from "skole-parser";
import {
  ISO_WEEKDAY_LABELS,
  type IsoWeekday,
  type ManualRecurrenceConfig,
  type ManualReminderRule,
} from "./manual-reminders-types.ts";

const MAX_EXPANSION_DAYS = 366;

export interface IsoWeekInfo {
  isoYear: number;
  weekNumber: number;
  parity: "even" | "odd";
  isoWeek: string;
}

/** Returns ISO-8601 weekday (1 = Mandag ... 7 = Søndag) in pure UTC. */
export function getIsoWeekday(dateIso: string): IsoWeekday | null {
  const parts = parseIsoParts(dateIso);
  if (!parts) return null;
  const raw = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day),
  ).getUTCDay();
  return (raw === 0 ? 7 : raw) as IsoWeekday;
}

/** Computes exact ISO-8601 week year, week number (1..53), and odd/even parity across year boundaries. */
export function getIsoWeekInfo(dateIso: string): IsoWeekInfo | null {
  const parts = parseIsoParts(dateIso);
  if (!parts) return null;
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayNum = d.getUTCDay() || 7;
  // ISO week belongs to the year containing its Thursday
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const isoYear = d.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNumber = Math.ceil(
    ((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  const parity = weekNumber % 2 === 0 ? "even" : "odd";
  const isoWeek = `${isoYear}-W${String(weekNumber).padStart(2, "0")}`;
  return { isoYear, weekNumber, parity, isoWeek };
}

/** Returns true when a recurring rule configuration fires on `dateIso`. */
export function matchesRecurrenceOnDate(
  recurrence: ManualRecurrenceConfig,
  dateIso: string,
): boolean {
  if (!parseIsoParts(dateIso) || !parseIsoParts(recurrence.startDateIso)) {
    return false;
  }
  if (dateIso < recurrence.startDateIso) return false;
  if (
    recurrence.endDateIso &&
    parseIsoParts(recurrence.endDateIso) &&
    dateIso > recurrence.endDateIso
  ) {
    return false;
  }

  const dow = getIsoWeekday(dateIso);
  if (!dow) return false;

  switch (recurrence.cadence) {
    case "daily":
      return true;
    case "weekdays":
      return dow >= 1 && dow <= 5;
    case "weekly":
      return recurrence.weekdays.includes(dow);
    case "biweekly_even": {
      if (!recurrence.weekdays.includes(dow)) return false;
      return getIsoWeekInfo(dateIso)?.parity === "even";
    }
    case "biweekly_odd": {
      if (!recurrence.weekdays.includes(dow)) return false;
      return getIsoWeekInfo(dateIso)?.parity === "odd";
    }
  }
}

/**
 * Expands a single rule into sorted, deduplicated `YYYY-MM-DD` occurrence dates
 * inside `[rangeStartIso, rangeEndIso]` (inclusive).
 */
export function expandRuleOccurrences(
  rule: ManualReminderRule,
  rangeStartIso: string,
  rangeEndIso: string,
): string[] {
  if (rule.paused) return [];
  if (!parseIsoParts(rangeStartIso) || !parseIsoParts(rangeEndIso)) return [];
  if (rangeEndIso < rangeStartIso) return [];

  if (rule.kind === "one_off") {
    const due = rule.dueDateIso?.trim() ?? "";
    if (!due || !parseIsoParts(due)) return [];
    return due >= rangeStartIso && due <= rangeEndIso ? [due] : [];
  }

  const rec = rule.recurrence;
  if (!rec || !parseIsoParts(rec.startDateIso)) return [];

  const effStart =
    rec.startDateIso > rangeStartIso ? rec.startDateIso : rangeStartIso;
  const effEnd =
    rec.endDateIso &&
    parseIsoParts(rec.endDateIso) &&
    rec.endDateIso < rangeEndIso
      ? rec.endDateIso
      : rangeEndIso;
  if (effEnd < effStart) return [];

  const span = Math.min(diffDaysIso(effEnd, effStart), MAX_EXPANSION_DAYS);
  const dates: string[] = [];
  for (let offset = 0; offset <= span; offset += 1) {
    const dateIso = addDaysIso(effStart, offset);
    if (matchesRecurrenceOnDate(rec, dateIso)) {
      dates.push(dateIso);
    }
  }
  return dates;
}

function formatWeekdayListDa(weekdays: readonly IsoWeekday[]): string {
  const unique = [...new Set(weekdays)].sort((a, b) => a - b);
  if (unique.length === 0) return "";
  const labels = unique.map(
    (d) =>
      ISO_WEEKDAY_LABELS.find((x) => x.day === d)?.short.toLowerCase() ?? "",
  );
  if (labels.length === 1) return labels[0] ?? "";
  if (labels.length === 2) return `${labels[0]} & ${labels[1]}`;
  return `${labels.slice(0, -1).join(", ")} & ${labels[labels.length - 1]}`;
}

function formatShortDm(dateIso: string | null | undefined): string | null {
  if (!dateIso) return null;
  const p = parseIsoParts(dateIso);
  return p ? `${p.day}/${p.month}` : null;
}

/** Formats a crisp Danish summary of a manual or recurring reminder rule. */
export function formatRecurrenceSummaryDa(rule: ManualReminderRule): string {
  const timeSuffix = rule.timeHHMM ? ` · kl. ${rule.timeHHMM}` : "";

  if (rule.kind === "one_off") {
    const dm = formatShortDm(rule.dueDateIso);
    return `${dm ? `Engangs · ${dm}` : "Engangs"}${timeSuffix}`;
  }

  const rec = rule.recurrence;
  if (!rec) return `Fast regel${timeSuffix}`;

  const daysText = formatWeekdayListDa(rec.weekdays);
  let base: string;
  switch (rec.cadence) {
    case "daily":
      base = "Hver dag";
      break;
    case "weekdays":
      base = "Hverdage (man–fre)";
      break;
    case "weekly":
      base = daysText ? `Hver ${daysText}` : "Ugentlig";
      break;
    case "biweekly_even":
      base = daysText ? `Lige uger · ${daysText}` : "Lige uger";
      break;
    case "biweekly_odd":
      base = daysText ? `Ulige uger · ${daysText}` : "Ulige uger";
      break;
  }

  const endDm = formatShortDm(rec.endDateIso);
  const endSuffix = endDm ? ` · t.o.m. ${endDm}` : "";
  return `${base}${timeSuffix}${endSuffix}`;
}
