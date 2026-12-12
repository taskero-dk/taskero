import {
  addDaysIso,
  type ExtractedAction,
  hashContent,
  type ItemType,
  parseIsoParts,
} from "skole-parser";
import { isRsvpDeadlineAction } from "../components/week-grouping.ts";
import { mapHoldsportToCalendarEvents } from "../holdsport/holdsport-mapper.ts";
import type { HoldsportState } from "../holdsport/holdsport-types.ts";
import {
  mergeActionsWithManualReminders,
  projectManualRemindersToActions,
} from "../manual/manual-reminders-projector.ts";
import { loadManualReminders } from "../manual/manual-reminders-storage.ts";
import type { ManualReminderRule } from "../manual/manual-reminders-types.ts";
import type {
  ClassmateBirthday,
  MeetingItem,
  UserNoiseProfile,
} from "../types.ts";
import { DEADLINE_MILESTONE_SUFFIX } from "./action-milestones.ts";
import { toCopenhagenTime } from "./aula-text-utils.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";
import { filterActionsWithNoiseProfile } from "./noise-learning.ts";
import type { ChildWeekScheduleMap } from "./samvaer-schedule.ts";

export type CalendarSlimKind =
  | "aendring"
  | "deadline"
  | "tur"
  | "meeting"
  | "foedselsdag"
  | "husk";

export interface CalendarSlimEvent {
  id: string;
  dateIso: string;
  kind: CalendarSlimKind;
  title: string;
  child: string | null;
  timeLabel: string | null;
  subtitle: string | null;
  isRoutine: boolean;
  checked: boolean;
  action?: ExtractedAction;
  meeting?: MeetingItem;
  birthday?: ClassmateBirthday;
}

export interface CalendarDayCell {
  isoDate: string;
  dayOfMonth: number;
  inMonth: boolean;
  isToday: boolean;
  events: CalendarSlimEvent[];
}

const ROUTINE_RE = /\(fra (?:skema|ugeplan)\)|^lektie\b/i;
const KIND_ORDER = "aendring|deadline|meeting|tur|foedselsdag|husk";
const toKind = (t: ItemType): CalendarSlimKind =>
  t === "svarfrist" || t === "betaling" ? "deadline" : t;
const shortDm = (iso: string) =>
  `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;

export const isRoutineCalendarAction = (
  a: Pick<ExtractedAction, "source" | "title">,
): boolean => a.source === "timetable" || ROUTINE_RE.test(a.title.trim());

function parseYm(monthYm: string, fallbackIso = "2026-11-30") {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthYm.trim());
  if (m) return { year: Number(m[1]), month: Number(m[2]), ym: m[0] };
  const fb = parseIsoParts(fallbackIso) ?? { year: 2026, month: 11, day: 30 };
  return { ...fb, ym: `${fb.year}-${String(fb.month).padStart(2, "0")}` };
}

/** Shifts a `YYYY-MM` string by `deltaMonths` across year boundaries. */
export function shiftYearMonth(monthYm: string, deltaMonths: number): string {
  const { year, month } = parseYm(monthYm);
  const total = year * 12 + (month - 1) + deltaMonths;
  return `${Math.floor(total / 12)}-${String((((total % 12) + 12) % 12) + 1).padStart(2, "0")}`;
}

/** Formats `YYYY-MM` as `"November 2026"`. */
export function formatDanishMonthYear(monthYm: string): string {
  const { year, month } = parseYm(monthYm);
  const raw = new Intl.DateTimeFormat("da-DK", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, month - 1, 15)));
  return `${raw.charAt(0).toUpperCase()}${raw.slice(1)} ${year}`;
}

export type BdayKey = Record<
  "id" | "dateIso" | "childLow" | "titleLow" | "quoteLow",
  string
>;

const NON_SURNAME =
  " af bliver børnefødselsdag børnehave d dag de december deler den denne der det du efter eller en er et februar fejrer fest foedselsdag for fra fredag fylder fødselsdag før gave gaver gerne giver glæder han hans har hendes her hjemme holder hos hun håber i idag igen imorgen indbydelse invitation inviterer inviteres januar jeg kan kl klasse klassefest klassefødselsdag klokken kommer lørdag man mandag marts med medbringer men min mine mit må måske november næste og oktober om onsdag plus på samt selv senest september sfo sin sine sit skal skole skolen som stue stuen s.u svarfrist søndag tager til tilmelding tirsdag torsdag uden under var ved vi vil vores vuggestue år aar ønsker ";
const UB_L = "(?:^|[^\\p{L}\\d])";
const escReg = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const hasUnicodeToken = (s: string, t: string) =>
  Boolean(s && t) &&
  new RegExp(`${UB_L}${escReg(t)}(?:['’]?s)?(?=$|[^\\p{L}\\d-])`, "u").test(s);

function hasConflictingSurname(text: string, tokens: string[]): boolean {
  const [first, ...raw] = tokens;
  const rest = raw.map((t) => t.replace(/\.+$/, "")).filter(Boolean);
  if (!text || !first || !rest.length) return false;
  const pat = `${UB_L}${escReg(first)}(?=$|[^\\p{L}\\d])(-[\\p{L}]+|(?:[ \\t]+[\\p{L}][\\p{L}'’.-]*){1,3})`;
  for (const m of text.matchAll(new RegExp(pat, "gu"))) {
    if (m[1]?.startsWith("-")) return true;
    for (const w of (m[1] ?? "").trim().split(/[ \t]+/)) {
      const t = w.replace(/(?:['’]s?|[.-]+)$/u, "");
      if (!t || w === "i" || NON_SURNAME.includes(` ${t} `)) break;
      const ok = rest.some(
        (r) =>
          t === r ||
          t === `${r}s` ||
          (Math.min(t.length, r.length) === 1 && r[0] === t[0]),
      );
      if (!ok) return true;
      if (w.endsWith(".") && t.length >= 2) break;
    }
  }
  return false;
}

/** Returns true when `b` matches an existing `foedselsdag` calendar action. */
export function isDuplicateCalendarBirthday(
  b: ClassmateBirthday,
  bdayKeys: BdayKey[],
): boolean {
  const id = hashContent(`bday|${b.childName}|${b.profileId}|${b.nextDateIso}`);
  const fullLow = b.name.trim().toLowerCase();
  const tokens = fullLow.split(/\s+/).filter(Boolean);
  const firstLow = tokens[0] ?? "";
  const childLow = b.childName.trim().toLowerCase();
  const fullPat = `${UB_L}${tokens.map(escReg).join("\\s+")}(?:['’]${tokens.length > 1 ? "?" : ""}s)?(?=$|[^\\p{L}\\d-])`;
  const fullRe = fullLow.length > 1 ? new RegExp(fullPat, "u") : null;
  return bdayKeys.some(
    (x) =>
      x.id === id ||
      (x.dateIso === b.nextDateIso &&
        (childLow === "all"
          ? !x.childLow || x.childLow === childLow
          : doesChildFilterMatch(x.childLow, childLow, true)) &&
        (fullRe?.test(x.titleLow) ||
          fullRe?.test(x.quoteLow) ||
          (firstLow.length >= 2 &&
            (hasUnicodeToken(x.titleLow, firstLow) ||
              hasUnicodeToken(x.quoteLow, firstLow)) &&
            !hasConflictingSurname(`${x.titleLow}\n${x.quoteLow}`, tokens)))),
  );
}

/** Merges and deduplicates actions, meetings, and birthdays into slim calendar bars. */
export function buildCalendarSlimEvents(input: {
  todayIso?: string;
  actions: ExtractedAction[];
  manualReminders?: readonly ManualReminderRule[];
  childWeekSchedules?: ChildWeekScheduleMap;
  meetings?: MeetingItem[];
  birthdays?: ClassmateBirthday[];
  holdsportState?: HoldsportState | null;
  checkedActionIds?: Iterable<string>;
  noiseProfile?: UserNoiseProfile | null;
  selectedChild?: string;
}): CalendarSlimEvent[] {
  const { noiseProfile: np, selectedChild: sel = "ALL" } = input;
  const manualRules = input.manualReminders ?? loadManualReminders();
  const acts =
    input.todayIso && manualRules.length > 0
      ? mergeActionsWithManualReminders(
          input.actions,
          projectManualRemindersToActions({
            rules: manualRules,
            todayIso: input.todayIso,
            horizonDays: 62,
            childWeekSchedules: input.childWeekSchedules,
            checkedIds: input.checkedActionIds,
          }),
        )
      : input.actions;
  const checkedSet = new Set(input.checkedActionIds ?? []);
  const events: CalendarSlimEvent[] = [];
  const bdayKeys: BdayKey[] = [];
  const plain = { timeLabel: null, isRoutine: false, checked: false };

  for (const a of filterActionsWithNoiseProfile(acts, np).visible) {
    if (!doesChildFilterMatch(a.child, sel, true)) continue;
    const d = a.date && parseIsoParts(a.date) ? a.date : null;
    const dl = a.deadline && parseIsoParts(a.deadline) ? a.deadline : null;
    if (!d && !dl) continue;
    if (a.type === "foedselsdag" && d) {
      bdayKeys.push({
        id: a.id,
        dateIso: d,
        childLow: (a.child ?? "").trim().toLowerCase(),
        titleLow: a.title.toLowerCase(),
        quoteLow: (a.quote ?? "").toLowerCase(),
      });
    }
    const bar: CalendarSlimEvent = {
      id: `act:${a.id}`,
      dateIso: (d ?? dl) as string,
      kind: toKind(a.type),
      title: a.title,
      child: a.child?.trim() || null,
      timeLabel: a.timePlace?.trim() || null,
      subtitle: a.amountDkk !== null ? `${a.amountDkk} kr.` : null,
      isRoutine: isRoutineCalendarAction(a),
      checked: checkedSet.has(a.id),
      action: a,
    };
    if (d && dl && dl !== d) {
      const pfx = isRsvpDeadlineAction(a) ? "S.U." : "Frist";
      events.push(
        {
          ...bar,
          ...plain,
          id: `${bar.id}:deadline`,
          dateIso: dl,
          kind: "deadline",
          title: `${pfx}: ${a.title}`,
          subtitle: `Afholdes ${shortDm(d)}`,
          checked:
            checkedSet.has(`${a.id}${DEADLINE_MILESTONE_SUFFIX}`) ||
            bar.checked,
        },
        { ...bar, id: `${bar.id}:event` },
      );
    } else events.push(bar);
  }

  for (const m of input.meetings ?? []) {
    if (!doesChildFilterMatch(m.childName, sel, false)) continue;
    const dateIso = m.startIso.slice(0, 10);
    if (!parseIsoParts(dateIso)) continue;
    const [s, e] = [toCopenhagenTime(m.startIso), toCopenhagenTime(m.endIso)];
    const parts = [m.location, m.teacher].map((v) => v?.trim());
    if (!m.booked) parts.push("Mangler booking");
    events.push({
      ...plain,
      id: `meet:${m.id}`,
      dateIso,
      kind: "meeting",
      title: m.title,
      child: m.childName?.trim() || null,
      timeLabel: s && e && e !== s ? `${s}–${e}` : s,
      subtitle: parts.filter(Boolean).join(" · ") || null,
      meeting: m,
    });
  }

  for (const b of input.birthdays ?? []) {
    if (!doesChildFilterMatch(b.childName, sel, false)) continue;
    if (!parseIsoParts(b.nextDateIso)) continue;
    if (isDuplicateCalendarBirthday(b, bdayKeys)) continue;
    events.push({
      ...plain,
      id: `bday:${b.childName}:${b.profileId}:${b.nextDateIso}`,
      dateIso: b.nextDateIso,
      kind: "foedselsdag",
      title: `${b.name} · fødselsdag${b.turningAge ? ` (${b.turningAge} år)` : ""}`,
      child: b.childName?.trim() || null,
      subtitle: b.turningAge ? `Fylder ${b.turningAge} år` : null,
      birthday: b,
    });
  }

  for (const hsEv of mapHoldsportToCalendarEvents(input.holdsportState, sel)) {
    events.push(hsEv);
  }

  return events.sort(
    (a, b) =>
      a.dateIso.localeCompare(b.dateIso) ||
      Number(a.isRoutine) - Number(b.isRoutine) ||
      KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) ||
      (a.timeLabel ?? "99:99").localeCompare(b.timeLabel ?? "99:99") ||
      a.title.localeCompare(b.title, "da"),
  );
}

/** Builds a Monday-first (`Man..Søn`) month calendar grid of 7-day weeks. */
export function buildMonthCalendarGrid(
  monthYm: string,
  todayIso: string,
  events: CalendarSlimEvent[],
): CalendarDayCell[][] {
  const { year, month, ym } = parseYm(monthYm, todayIso);
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const total =
    Math.ceil((lead + new Date(Date.UTC(year, month, 0)).getUTCDate()) / 7) * 7;
  const startIso = addDaysIso(`${ym}-01`, -lead);
  const byDate = new Map<string, CalendarSlimEvent[]>();
  for (const ev of events)
    byDate.set(ev.dateIso, [...(byDate.get(ev.dateIso) ?? []), ev]);
  return Array.from({ length: total / 7 }, (_, wi) =>
    Array.from({ length: 7 }, (_, d) => {
      const isoDate = addDaysIso(startIso, wi * 7 + d);
      return {
        isoDate,
        dayOfMonth: Number(isoDate.slice(8, 10)),
        inMonth: isoDate.slice(0, 7) === ym,
        isToday: isoDate === todayIso,
        events: byDate.get(isoDate) ?? [],
      };
    }),
  );
}
