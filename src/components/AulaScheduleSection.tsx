import {
  addDaysIso,
  type ExtractedAction,
  parseIsoParts,
  type TimetableLesson,
} from "skole-parser";
import {
  applyKombiSkemaOverlay,
  type KombiWarning,
  type ParsedLessonNote,
  padHm,
  parseLessonNote,
  toMinutes,
} from "../aula/aula-kombi-skema.ts";
import {
  classifyAndExpandAulaSubject,
  formatSkemaLocation,
  isCalendarOffDayTitle,
  normalizeTimetableLessons,
} from "../aula/aula-skema-normalizer.ts";
import { getIsoWeekString } from "../aula/aula-text-utils.ts";
import type {
  AulaPostItem,
  AulaThreadItem,
  ChildPresence,
  UgeplanDocument,
} from "../types.ts";
import {
  computeDaySpans,
  formatDanishSkemaDay,
  resolveChildOrder,
  type SkemaPresMap,
  splitDayBannerLessons,
} from "./AulaSkemaCard.tsx";
import {
  buildChildOrderIndex,
  compareChildNames,
} from "./AulaSkemaDayBlock.tsx";

export { ScheduleMeetingsSection } from "./AulaInboxAndSchedule.tsx";
export { formatDanishSkemaDay };
export const WEEK_LESSONS_STORAGE_KEY = "taskero_week_lessons_v1";
export type SkemaWeekKey = "denne_uge" | "naeste_uge";
export interface SkemaParsedLesson extends ParsedLessonNote {
  child?: string;
  date: string;
  subject: string;
  timeLabel: string | null;
  locationLabel: string | null;
  overriddenByUgeplan?: boolean;
  displaySubject?: string;
  overrideReason?: string;
}
export interface SkemaChildSpan {
  child: string;
  startTime: string;
  endTime: string | null;
  label: string;
  extraLabel?: string;
}
export interface SkemaDayGroup {
  date: string;
  dayLabel: string;
  isToday: boolean;
  isFocused: boolean;
  focusTag: string | null;
  childSpans: SkemaChildSpan[];
  banners: SkemaParsedLesson[];
  lessons: SkemaParsedLesson[];
}
export interface SkemaWeekBucket {
  key: SkemaWeekKey;
  weekNumber: number;
  days: SkemaDayGroup[];
  lessonCount: number;
  warnings: KombiWarning[];
  deviationCount: number;
}
export interface SkemaWeekView {
  defaultWeek: SkemaWeekKey;
  focusDateIso: string;
  thisWeek: SkemaWeekBucket;
  nextWeek: SkemaWeekBucket;
  multiChild: boolean;
  totalLessons: number;
  childOrder?: string[];
}
export interface SkemaViewOptions {
  presence?: ChildPresence[];
  offDays?: Array<{ date: string; child?: string; reason?: string }>;
  ugeplaner?: UgeplanDocument[];
  actions?: ExtractedAction[];
  threads?: AulaThreadItem[];
  posts?: AulaPostItem[];
  persistHistory?: boolean;
  childFilter?: (name?: string) => boolean;
  childOrder?: string[];
}

const SICK_RE = /\b(?:syg|lukket)\b/i;
const OFF_KW_RE = /\b(?:fri|ferie|syg|lukket)\b/i;
const RESET_RE =
  /^(?:unknown|unavailable|ikke[_ ]kommet|ferie\/fri|ferie_overnight)$/i;
const OUT_RE =
  /^(?:hentet|hentet\s*\/\s*gået|tjekket_ud|checked_out|fri_efter_skole|gået_selv|gaaet_selv)$/i;
const ck = (c?: string) => (c ?? "").trim().toLowerCase();
const cleanTime = (raw?: string | null) => {
  const hm = raw?.trim().slice(0, 5) ?? "";
  return /^\d{2}:\d{2}$/.test(hm) &&
    hm !== "00:00" &&
    hm !== "05:00" &&
    hm !== "23:59"
    ? hm
    : null;
};
const isOut = (p: ChildPresence) =>
  !RESET_RE.test(p.statusLabel.trim()) &&
  p.statusCode !== 0 &&
  p.statusCode !== 1 &&
  p.statusCode !== 2 &&
  p.statusCode !== 9 &&
  (p.statusCode === 8 ||
    Boolean(p.checkOutTime) ||
    OUT_RE.test(p.statusLabel.trim()) ||
    p.isPickedUp);

type BucketCtx = {
  todayIso: string;
  tomIso: string;
  focusDateIso: string;
  items: SkemaParsedLesson[];
  presMap: SkemaPresMap;
  childOrder?: string[];
};

function buildBucket(
  key: SkemaWeekKey,
  mon: string,
  sun: string,
  ctx: BucketCtx,
): SkemaWeekBucket {
  const { todayIso, tomIso, focusDateIso, items, presMap, childOrder } = ctx;
  const idx = buildChildOrderIndex(childOrder);
  const st = (x: SkemaParsedLesson) =>
    x.isAllDay ? "00:00" : (x.startTime ?? "99:99");
  const cmp = (a: SkemaParsedLesson, b: SkemaParsedLesson) =>
    compareChildNames(a.child ?? "", b.child ?? "", idx) ||
    st(a).localeCompare(st(b)) ||
    (a.endTime ?? "99:99").localeCompare(b.endTime ?? "99:99") ||
    a.subject.localeCompare(b.subject, "da");
  const wkNum = Number(
    getIsoWeekString(new Date(`${mon}T12:00:00Z`)).split("-W")[1] ?? "0",
  );
  const byDate = new Map<string, SkemaParsedLesson[]>();
  for (const it of items) {
    if (it.date >= mon && it.date <= sun)
      byDate.set(it.date, [...(byDate.get(it.date) ?? []), it]);
  }
  const hasPresSpan = [...presMap.values()].some(
    (v) => v.preschoolSpan || v.gaaSelv,
  );
  if (
    todayIso >= mon &&
    todayIso <= sun &&
    !byDate.has(todayIso) &&
    hasPresSpan
  )
    byDate.set(todayIso, []);
  const days = [...byDate.keys()].sort().map((date) => {
    const { banners, lessons: grid } = splitDayBannerLessons(
      byDate.get(date) ?? [],
    );
    banners.sort(cmp);
    grid.sort(cmp);
    const isToday = date === todayIso;
    const isFocused = date === focusDateIso;
    const focusTag = isToday
      ? "· i dag"
      : isFocused
        ? date === tomIso
          ? "· i morgen"
          : "· næste"
        : null;
    return {
      date,
      dayLabel: formatDanishSkemaDay(date),
      isToday,
      isFocused,
      focusTag,
      childSpans: computeDaySpans(
        [...banners, ...grid],
        isToday,
        presMap,
        childOrder,
      ),
      banners,
      lessons: grid,
    };
  });
  const lessonCount = days.reduce(
    (a, d) => a + d.banners.length + d.lessons.length,
    0,
  );
  return {
    key,
    weekNumber: wkNum,
    days,
    lessonCount,
    warnings: [],
    deviationCount: 0,
  };
}

function mergeWeekLessons(
  incoming: TimetableLesson[],
  todayIso: string,
  mon: string,
  offDayKeys: Set<string>,
  persist: boolean,
  childFilter?: (name?: string) => boolean,
): TimetableLesson[] {
  const isoWeek = getIsoWeekString(new Date(`${mon}T12:00:00Z`));
  const fri = addDaysIso(mon, 4);
  const ls =
    persist && typeof localStorage !== "undefined" ? localStorage : null;
  let stored: TimetableLesson[] = [];
  if (ls)
    try {
      const obj = JSON.parse(ls.getItem(WEEK_LESSONS_STORAGE_KEY) ?? "null");
      if (obj?.isoWeek === isoWeek && Array.isArray(obj.lessons))
        stored = obj.lessons;
    } catch {}
  const inKeys = new Set(incoming.map((l) => `${ck(l.child)}|${l.date}`));
  const norm = normalizeTimetableLessons(
    [
      ...stored.filter(
        (l) =>
          l.date >= mon &&
          l.date < todayIso &&
          l.date <= fri &&
          (!childFilter || childFilter(l.child)) &&
          !inKeys.has(`${ck(l.child)}|${l.date}`),
      ),
      ...incoming,
    ],
    { todayIso, minDateIso: mon, offDayKeys },
  );
  if (ls)
    try {
      const keep = childFilter
        ? stored.filter(
            (l) => l.date >= mon && l.date <= fri && !childFilter(l.child),
          )
        : [];
      const cur = norm.filter((l) => l.date >= mon && l.date <= fri);
      ls.setItem(
        WEEK_LESSONS_STORAGE_KEY,
        JSON.stringify({ isoWeek, lessons: [...keep, ...cur] }),
      );
    } catch {}
  return norm;
}

/** Builds the two-week Ugeskema UI model with Kombi overlay, current-week retention & spans. */
export function buildSkemaWeekView(
  lessons: TimetableLesson[],
  todayIso: string,
  nowTime = "12:00",
  options: SkemaViewOptions = {},
): SkemaWeekView {
  const offDayKeys = new Set<string>();
  for (const d of options.offDays ?? []) {
    const r = d.reason?.trim() ?? "";
    if (!r || isCalendarOffDayTitle(r) || OFF_KW_RE.test(r))
      offDayKeys.add(`${ck(d.child)}|${d.date}`);
  }
  const presMap: SkemaPresMap = new Map();
  const presList = options.presence ?? [];
  for (const p of presList) {
    const cLow = p.childName.trim().toLowerCase();
    if (p.statusCode === 1 || SICK_RE.test(p.statusLabel)) {
      offDayKeys.add(`${cLow}|${todayIso}`);
      continue;
    }
    const gaaSelv = cleanTime(p.selfDeciderStartTime);
    const en = cleanTime(p.entryTime);
    const ex = cleanTime(p.exitTime);
    const preschoolSpan = en && ex ? `${en}–${ex}` : null;
    if (gaaSelv || preschoolSpan) presMap.set(cLow, { gaaSelv, preschoolSpan });
  }
  const pts = parseIsoParts(todayIso);
  const dow = pts
    ? new Date(Date.UTC(pts.year, pts.month - 1, pts.day)).getUTCDay()
    : 1;
  const mon1 = addDaysIso(todayIso, dow === 0 ? -6 : 1 - dow);
  const mon2 = addDaysIso(mon1, 7);
  const tom = addDaysIso(todayIso, 1);
  const sun1 = addDaysIso(mon1, 6);
  const norm = mergeWeekLessons(
    lessons,
    todayIso,
    mon1,
    offDayKeys,
    options.persistHistory !== false,
    options.childFilter,
  );
  const parsed: SkemaParsedLesson[] = norm.map((l) => {
    const m = parseLessonNote(l.note);
    return {
      ...m,
      ...(l.child ? { child: l.child } : {}),
      date: l.date,
      subject: l.subject,
      timeLabel: m.isAllDay
        ? "Heldags"
        : m.startTime && m.endTime
          ? `${m.startTime}–${m.endTime}`
          : m.startTime,
      locationLabel: formatSkemaLocation(m.location),
    };
  });
  const isWknd = dow === 0 || dow === 6;
  const nowMins = toMinutes(padHm(nowTime));
  const allOut = presList.length > 0 && presList.every(isOut);
  const lookAhead = !isWknd && (nowMins >= toMinutes("16:00") || allOut);
  const hasRem = parsed.some((l) => {
    if (l.date < mon1 || l.date > sun1 || l.date < todayIso) return false;
    if (l.date > todayIso || (!lookAhead && !isWknd)) return true;
    const end = l.endTime ?? l.startTime;
    return !allOut && Boolean(end && toMinutes(end) > nowMins);
  });
  const flipNext =
    isWknd || (dow === 5 && lookAhead) || parsed.some((l) => l.date >= mon2);
  const defaultWeek: SkemaWeekKey =
    !hasRem && flipNext ? "naeste_uge" : "denne_uge";
  const focusDateIso =
    defaultWeek === "naeste_uge" ? mon2 : lookAhead ? tom : todayIso;
  const childOrder = resolveChildOrder(
    options.childOrder,
    parsed,
    presMap.keys(),
  );
  const ctx: BucketCtx = {
    todayIso,
    tomIso: tom,
    focusDateIso,
    items: parsed,
    presMap,
    childOrder,
  };
  const mk = (k: SkemaWeekKey, m: string, s: string): SkemaWeekBucket => {
    const b = buildBucket(k, m, s, ctx);
    return {
      ...b,
      ...applyKombiSkemaOverlay({
        days: b.days,
        isoWeek: getIsoWeekString(new Date(`${m}T12:00:00Z`)),
        mondayIso: m,
        ...options,
        expandSubject: (raw) => classifyAndExpandAulaSubject(raw).subject,
      }),
    };
  };
  const thisWeek = mk("denne_uge", mon1, sun1);
  const nextWeek = mk("naeste_uge", mon2, addDaysIso(mon2, 6));
  const childSpans = [...thisWeek.days, ...nextWeek.days].flatMap((d) =>
    d.childSpans.map((s) => s.child).filter((c) => c !== "Skema"),
  );
  const multiChild =
    new Set([
      ...parsed.map((l) => l.child?.trim()).filter(Boolean),
      ...childSpans,
    ]).size > 1;
  const extra =
    presMap.size > 0 && thisWeek.days.length > 0 && !thisWeek.lessonCount
      ? 1
      : 0;
  return {
    defaultWeek,
    focusDateIso,
    thisWeek,
    nextWeek,
    multiChild,
    totalLessons: thisWeek.lessonCount + nextWeek.lessonCount + extra,
    childOrder,
  };
}
