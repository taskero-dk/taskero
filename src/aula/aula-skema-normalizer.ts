import {
  addDaysIso,
  expandCalendarSpanIsoDates,
  isDanishSchoolHoliday,
  isDayOffText,
  parseIsoParts,
  type TimetableLesson,
} from "skole-parser";
import type { AulaChild } from "../types.ts";
import {
  type ParsedLessonNote,
  padHm,
  parseLessonNote,
  toMinutes,
} from "./aula-kombi-skema.ts";
import {
  CORE_SUBJECTS,
  normKey,
  resCode,
  resolveAulaSubjectTitle,
  SUBJECT_CODE_MAP,
  type SubjectKind,
} from "./aula-skema-codes.ts";
import { toCopenhagenDateIso, toCopenhagenTime } from "./aula-text-utils.ts";

export const TAKEOVER_KW_RE =
  /(?<![\p{L}\d])(?:fagdag|temadag|temauge|emneuge|emnedag|projekt|udflugt|ekskursion|lejrskole|juleklip|motionsdag|skovtur|tur|værksted)(?![\p{L}\d])/iu;
export const OFF_DAY_TITLE_RE =
  /^(?:(?:fri|ferie|syg|lukket|skolefri|fridag|pædagogisk\s+dag)$|erstatningsfri\w*(?:(?![\p{L}\d])|\s|\(|$))/iu;
const PLACEHOLDER_RE =
  /^(?:generelt\s+om\s+ug\w*|til\s+kalenderen|klassens\s+kalender)$/i;
export const isStructuralPlaceholderTitle = (raw: string) =>
  PLACEHOLDER_RE.test(raw.trim().replace(/:+$/, ""));

/** True when a calendar or timetable title denotes a school-closed holiday or day off. */
export function isCalendarOffDayTitle(rawTitle: string): boolean {
  const trimmed = rawTitle.trim();
  return (
    Boolean(trimmed) &&
    (OFF_DAY_TITLE_RE.test(trimmed) || isDayOffText(trimmed))
  );
}

/** Expands a single- or multi-day calendar off-day span into `offDayKeys` and `offDates`. */
export function recordCalendarOffDaySpan(
  startRaw: string,
  endRaw: string | undefined,
  matched: AulaChild[],
  todayIso: string,
  offDayKeys: Set<string>,
  offDates: Array<{ child?: string; date: string }>,
): void {
  const startIso = toCopenhagenDateIso(startRaw);
  if (!startIso) return;
  const endIso = toCopenhagenDateIso(endRaw);
  const endTime = toCopenhagenTime(endRaw);
  const maxIso = addDaysIso(todayIso, 96);
  const dates = expandCalendarSpanIsoDates(
    startRaw,
    endRaw,
    startIso,
    endIso,
    endTime,
    62,
  ).filter((d) => d >= todayIso && d <= maxIso);
  if (dates.length === 0) return;
  if (matched.length > 0) {
    for (const c of matched) {
      const ck = c.firstName.trim().toLowerCase();
      for (const d of dates) {
        offDayKeys.add(`${ck}|${d}`);
        offDates.push({ child: c.firstName, date: d });
      }
    }
  } else {
    for (const d of dates) {
      offDayKeys.add(`|${d}`);
      offDates.push({ date: d });
    }
  }
}

export {
  type ParsedLessonNote,
  padHm,
  parseLessonNote,
  type SubjectKind,
  toMinutes,
};

/** Classifies Aula lesson titles, strips cancellation markers, and expands codes/grid cells. */
export function classifyAndExpandAulaSubject(rawTitle: string): {
  kind: SubjectKind;
  subject: string;
  isCancelledHint: boolean;
} {
  const raw = rawTitle.replace(/&amp;/gi, "&").replace(/\s+/g, " ").trim();
  const isCancelledHint =
    /(?<![\p{L}\d])(?:aflyst\w*|cancelled|udgår|ingen\s+undervisning)(?![\p{L}\d])/iu.test(
      raw,
    );
  const preClean = raw
    .replace(/\(\s*(?:aflyst\w*|cancelled|udgår)\s*\)/gi, " ")
    .replace(/\s*[-–:]\s*(?:aflyst\w*|cancelled|udgår)\s*$/gi, "")
    .replace(/^(?:aflyst\w*|cancelled)\s*[-–:]\s*(?=\S)/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!preClean) {
    return { kind: "subject", subject: "Lektion", isCancelledHint };
  }
  if (isStructuralPlaceholderTitle(preClean)) {
    return { kind: "drop", subject: preClean, isCancelledHint };
  }
  const resolved = resolveAulaSubjectTitle(preClean);
  if (resolved.kind !== "raw") return { ...resolved, isCancelledHint };
  const { base, parts } = resolved;
  if (
    base === base.toUpperCase() &&
    /^[A-ZÆØÅ]{2,4}$/.test(base.replace(/\.+$/, ""))
  ) {
    return { kind: "aux_fallback", subject: base, isCancelledHint };
  }
  const headKey = normKey(parts[0] ?? "");
  const mappedHead = SUBJECT_CODE_MAP[headKey];
  if (mappedHead && parts.length > 1) {
    const rest = parts.slice(1).join(" · ").trim();
    const subj =
      !rest || rest.toLowerCase() === mappedHead.toLowerCase()
        ? mappedHead
        : `${mappedHead} · ${rest}`;
    return { ...resCode(headKey, subj), isCancelledHint };
  }
  const subject =
    base === base.toLowerCase()
      ? base.charAt(0).toUpperCase() + base.slice(1)
      : base;
  return {
    kind: /(?<![\p{L}\d])fagdag(?![\p{L}\d])/iu.test(subject)
      ? "takeover"
      : "subject",
    subject,
    isCancelledHint,
  };
}

export const SKEMA_HORIZON_DAYS = 21;

interface InternalLesson extends ParsedLessonNote {
  child?: string;
  date: string;
  subject: string;
  kind: SubjectKind;
  normLoc: string;
}

const childKey = (c?: string) => (c ?? "").trim().toLowerCase();

/** Formats room numbers like "12" or "Lokale 12" as "lok. 12", preserving named rooms. */
export function formatSkemaLocation(raw: string | null): string | null {
  const trimmed = (raw ?? "").trim().replace(/\s+/g, " ");
  if (!trimmed) return null;
  const m = /^lok(?:ale)?\.?\s+(.+)$/i.exec(trimmed);
  if (m?.[1]) return `lok. ${m[1].trim()}`;
  return /^[a-zæøå]?\d+(?:[.-]\d*[a-zæøå]?)?$/i.test(trimmed)
    ? `lok. ${trimmed}`
    : trimmed;
}

const durationMins = (a: InternalLesson) =>
  a.startTime && a.endTime
    ? Math.max(0, toMinutes(a.endTime) - toMinutes(a.startTime))
    : 0;

function slotsOverlap(a: InternalLesson, b: InternalLesson): boolean {
  if (!a.startTime || !b.startTime) return false;
  const aS = toMinutes(a.startTime);
  const bS = toMinutes(b.startTime);
  return a.endTime && b.endTime
    ? aS < toMinutes(b.endTime) && bS < toMinutes(a.endTime)
    : aS === bS;
}

function compareLessons(a: InternalLesson, b: InternalLesson): number {
  return (
    a.date.localeCompare(b.date) ||
    (a.startTime ?? "99:99").localeCompare(b.startTime ?? "99:99") ||
    (a.endTime ?? "99:99").localeCompare(b.endTime ?? "99:99") ||
    (a.child ?? "").localeCompare(b.child ?? "", "da") ||
    a.subject.localeCompare(b.subject, "da")
  );
}

const isClassFallback = (x: InternalLesson) =>
  x.kind === "aux_fallback" && x.subject === "Børnehaveklasse";

const isSubjectOverridden = (item: InternalLesson, day: InternalLesson[]) =>
  day.some(
    (o) =>
      !o.isAllDay &&
      o.kind === "takeover" &&
      slotsOverlap(item, o) &&
      (/(?<![\p{L}\d])fagdag(?![\p{L}\d])/iu.test(o.subject) ||
        durationMins(o) > durationMins(item) ||
        durationMins(item) <= 90),
  );

function resolveSlotPriority(items: InternalLesson[]): InternalLesson[] {
  const byDay = new Map<string, InternalLesson[]>();
  for (const item of items) {
    if (item.isCancelled) continue;
    const dur = durationMins(item);
    if (
      !item.isAllDay &&
      item.kind === "subject" &&
      ((dur >= 120 && !CORE_SUBJECTS.has(item.subject.toLowerCase())) ||
        (dur >= 95 && TAKEOVER_KW_RE.test(item.subject)))
    ) {
      item.kind = "takeover";
    }
    const key = `${childKey(item.child)}|${item.date}`;
    byDay.set(key, [...(byDay.get(key) ?? []), item]);
  }
  const hasPrimary = (item: InternalLesson, day: InternalLesson[]) =>
    day.some(
      (o) =>
        !o.isAllDay &&
        (o.kind === "takeover" ||
          (o.kind === "subject" && !isSubjectOverridden(o, day))) &&
        slotsOverlap(item, o),
    );
  return items.filter((item) => {
    const day = byDay.get(`${childKey(item.child)}|${item.date}`) ?? [];
    if (item.kind === "subject") return !isSubjectOverridden(item, day);
    if (isClassFallback(item)) return !hasPrimary(item, day);
    if (item.kind === "aux_fallback") {
      return (
        !hasPrimary(item, day) &&
        !day.some(
          (o) =>
            !o.isAllDay &&
            isClassFallback(o) &&
            !hasPrimary(o, day) &&
            slotsOverlap(item, o),
        )
      );
    }
    return true;
  });
}

function dedupeAndMergeSlots(items: InternalLesson[]): InternalLesson[] {
  items.sort(
    (a, b) => compareLessons(a, b) || (b.normLoc ? 1 : 0) - (a.normLoc ? 1 : 0),
  );
  const seen = new Set<string>();
  const base = new Set<string>();
  const groups = new Map<string, InternalLesson[]>();
  for (const x of items) {
    const v = x.isVikar ? (x.vikarText ?? "vikar").toLowerCase() : "";
    const sb = `${childKey(x.child)}|${x.date}|${x.subject.toLowerCase()}|${v}|${x.isCancelled ? 1 : 0}`;
    const tk = `${sb}|${x.startTime ?? ""}|${x.endTime ?? ""}`;
    if (seen.has(`${tk}|${x.normLoc}`) || (!x.normLoc && base.has(tk)))
      continue;
    seen.add(`${tk}|${x.normLoc}`);
    base.add(tk);
    groups.set(`${sb}|${x.normLoc}`, [
      ...(groups.get(`${sb}|${x.normLoc}`) ?? []),
      x,
    ]);
  }
  const merged: InternalLesson[] = [];
  for (const grp of groups.values()) {
    let cur: InternalLesson | null = null;
    for (const x of grp.sort(compareLessons)) {
      if (
        cur?.endTime &&
        x.startTime &&
        toMinutes(x.startTime) <= toMinutes(cur.endTime)
      ) {
        if (x.endTime && toMinutes(x.endTime) > toMinutes(cur.endTime))
          cur.endTime = x.endTime;
      } else {
        cur = { ...x };
        merged.push(cur);
      }
    }
  }
  return merged.sort(compareLessons);
}

/** Filters staff spam, applies Fagdag/subject takeover, bounds to +21d, merges contiguous slots, and sorts. */
export function normalizeTimetableLessons(
  lessons: TimetableLesson[],
  options: {
    todayIso?: string;
    minDateIso?: string;
    maxDaysAhead?: number;
    offDayKeys?: Set<string>;
  } = {},
): TimetableLesson[] {
  const { todayIso, maxDaysAhead = SKEMA_HORIZON_DAYS } = options;
  const minDateIso = options.minDateIso ?? todayIso;
  const maxIso = todayIso ? addDaysIso(todayIso, maxDaysAhead) : null;
  const offKeys = new Set(options.offDayKeys ?? []);
  const parsed: InternalLesson[] = [];
  for (const l of lessons) {
    if (
      !parseIsoParts(l.date) ||
      (minDateIso && l.date < minDateIso) ||
      (maxIso && l.date > maxIso)
    )
      continue;
    if (isCalendarOffDayTitle(l.subject)) {
      offKeys.add(`${childKey(l.child)}|${l.date}`);
      continue;
    }
    const cls = classifyAndExpandAulaSubject(l.subject);
    if (cls.kind === "drop") continue;
    const meta = parseLessonNote(l.note);
    const location = formatSkemaLocation(meta.location);
    parsed.push({
      ...meta,
      ...(l.child?.trim() ? { child: l.child.trim() } : {}),
      date: l.date,
      subject: cls.subject,
      kind: cls.kind,
      location,
      normLoc: (location ?? "").toLowerCase(),
      isCancelled: meta.isCancelled || cls.isCancelledHint,
    });
  }
  const active = parsed.filter(
    (x) =>
      !isDanishSchoolHoliday(x.date) &&
      !offKeys.has(`${childKey(x.child)}|${x.date}`) &&
      !offKeys.has(`|${x.date}`),
  );
  return dedupeAndMergeSlots(resolveSlotPriority(active)).map((x) => {
    const time = x.isAllDay
      ? "Heldags"
      : x.startTime && x.endTime
        ? `${x.startTime}-${x.endTime}`
        : x.startTime;
    const note =
      [
        x.isVikar ? (x.vikarText ?? "Vikar") : null,
        time,
        x.location,
        x.isCancelled ? "Aflyst" : null,
      ]
        .filter(Boolean)
        .join(" · ") || undefined;
    return {
      ...(x.child ? { child: x.child } : {}),
      date: x.date,
      subject: x.subject,
      ...(note ? { note } : {}),
    };
  });
}
