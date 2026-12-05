import {
  type ActionCompletionKind,
  addDaysIso,
  diffDaysIso,
  type ExtractedAction,
  type ItemType,
  parseIsoParts,
} from "skole-parser";
import {
  expandDualDateMilestones,
  isMilestoneChecked,
  isRsvpDeadlineAction,
  resolveMilestoneCompletionKind,
} from "../aula/action-milestones.ts";
import { getMondayOfIsoWeek } from "../aula/aula-text-utils.ts";

export { isRsvpDeadlineAction };

export interface WeekActionGroup {
  key: string;
  label: string;
  rangeLabel: string | null;
  defaultCollapsed: boolean;
  items: ExtractedAction[];
}

export interface WeekDayGroup {
  date: string | null;
  dayLabel: string | null;
  items: ExtractedAction[];
}

const FULL_WEEKDAYS = [
  "Søndag",
  "Mandag",
  "Tirsdag",
  "Onsdag",
  "Torsdag",
  "Fredag",
  "Lørdag",
] as const;

const TYPE_ORDER: Record<ItemType, number> = {
  aendring: 0,
  svarfrist: 1,
  betaling: 2,
  tur: 3,
  foedselsdag: 4,
  husk: 5,
};

export function isoDateToIsoWeek(iso: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return "2026-W48";
  const d = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  return `${parts.day}/${parts.month}`;
}

export function formatFullWeekdayAndShortDate(iso: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const dow = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day),
  ).getUTCDay();
  return `${FULL_WEEKDAYS[dow] ?? ""} · ${parts.day}/${parts.month}`;
}

/** Passed same-day packing/event items once evening/pickup mode is active. */
export function isPassedTodayOnlyAction(
  action: ExtractedAction,
  todayIso: string,
): boolean {
  return (
    action.date === todayIso &&
    action.deadline === null &&
    action.type !== "svarfrist"
  );
}

function getEffectiveDate(
  action: ExtractedAction,
  todayIso: string,
): string | null {
  const dates = [action.date, action.deadline].filter((d): d is string =>
    Boolean(d),
  );
  if (dates.length === 0) return null;
  const upcoming = dates.filter((d) => d >= todayIso).sort();
  if (upcoming.length > 0) return upcoming[0] ?? null;
  return dates.sort()[0] ?? null;
}

/**
 * Groups pending actions into chronological ISO week buckets with
 * earlier-deadline placement and far-future weeks collapsed by default.
 */
export function groupActionsByWeek(
  actions: ExtractedAction[],
  todayIso: string,
): WeekActionGroup[] {
  const thisWeek = isoDateToIsoWeek(todayIso);
  const thisMonday = getMondayOfIsoWeek(thisWeek);
  const nextWeek = isoDateToIsoWeek(addDaysIso(thisMonday, 7));
  const todayYear = todayIso.slice(0, 4);

  const buckets = new Map<
    string,
    {
      monday: string | null;
      items: Array<{ action: ExtractedAction; eff: string | null }>;
    }
  >();

  for (const action of expandDualDateMilestones(actions, todayIso)) {
    const eff = getEffectiveDate(action, todayIso);
    if (!eff) {
      const existing = buckets.get("no-date") ?? { monday: null, items: [] };
      existing.items.push({ action, eff: null });
      buckets.set("no-date", existing);
      continue;
    }
    const targetWeek = eff < thisMonday ? thisWeek : isoDateToIsoWeek(eff);
    const monday =
      eff < thisMonday ? thisMonday : getMondayOfIsoWeek(targetWeek);
    const existing = buckets.get(targetWeek) ?? { monday, items: [] };
    existing.items.push({ action, eff });
    buckets.set(targetWeek, existing);
  }

  const orderedKeys = [...buckets.keys()].sort((a, b) => {
    if (a === "no-date") return 1;
    if (b === "no-date") return -1;
    return a.localeCompare(b);
  });

  return orderedKeys.map((key) => {
    const bucket = buckets.get(key);
    const entries = bucket?.items ?? [];
    entries.sort((a, b) => {
      const da = a.eff ?? "9999-12-31";
      const db = b.eff ?? "9999-12-31";
      const dCmp = da.localeCompare(db);
      if (dCmp !== 0) return dCmp;
      return (
        (TYPE_ORDER[a.action.type] ?? 99) - (TYPE_ORDER[b.action.type] ?? 99)
      );
    });

    if (key === "no-date" || !bucket?.monday) {
      return {
        key: "no-date",
        label: "Uden fast dato",
        rangeLabel: null,
        defaultCollapsed: false,
        items: entries.map((e) => e.action),
      };
    }

    return formatWeekMeta(
      key,
      bucket.monday,
      thisWeek,
      nextWeek,
      todayIso,
      todayYear,
      entries.map((e) => e.action),
    );
  });
}

function formatWeekMeta(
  key: string,
  monday: string,
  thisWeek: string,
  nextWeek: string,
  todayIso: string,
  todayYear: string,
  items: ExtractedAction[],
): WeekActionGroup {
  const weekNum = Number.parseInt(key.slice(6), 10);
  const weekYear = key.slice(0, 4);
  const label =
    key === thisWeek
      ? `Denne uge · Uge ${weekNum}`
      : key === nextWeek
        ? `Næste uge · Uge ${weekNum}`
        : weekYear !== todayYear
          ? `Uge ${weekNum} (${weekYear})`
          : `Uge ${weekNum}`;

  const sunday = addDaysIso(monday, 6);
  const rangeLabel = `${formatShortDate(monday) ?? monday} – ${formatShortDate(sunday) ?? sunday}`;
  const defaultCollapsed =
    key !== thisWeek && key !== nextWeek && diffDaysIso(monday, todayIso) > 28;

  return {
    key,
    label,
    rangeLabel,
    defaultCollapsed,
    items,
  };
}

/** Appends week buckets for passive school-day highlights in weeks with zero pending actions. */
export function mergeHighlightWeekGroups(
  groups: WeekActionGroup[],
  highlightWeeks: Iterable<string>,
  todayIso: string,
): WeekActionGroup[] {
  const existingKeys = new Set(groups.map((g) => g.key));
  const extraKeys = [...new Set(highlightWeeks)].filter(
    (k) => k !== "no-date" && !existingKeys.has(k),
  );
  if (extraKeys.length === 0) return groups;

  const thisWeek = isoDateToIsoWeek(todayIso);
  const thisMonday = getMondayOfIsoWeek(thisWeek);
  const nextWeek = isoDateToIsoWeek(addDaysIso(thisMonday, 7));
  const todayYear = todayIso.slice(0, 4);
  const merged = [...groups];

  for (const key of extraKeys) {
    merged.push(
      formatWeekMeta(
        key,
        getMondayOfIsoWeek(key),
        thisWeek,
        nextWeek,
        todayIso,
        todayYear,
        [],
      ),
    );
  }
  return merged.sort((a, b) => {
    if (a.key === "no-date") return 1;
    if (b.key === "no-date") return -1;
    return a.key.localeCompare(b.key);
  });
}

/** Splits an already sorted week's actions into chronological day buckets. */
export function groupWeekItemsByDay(
  items: ExtractedAction[],
  todayIso?: string,
): WeekDayGroup[] {
  const buckets = new Map<string, ExtractedAction[]>();
  for (const action of items) {
    const eff = todayIso
      ? getEffectiveDate(action, todayIso)
      : (action.date ?? action.deadline ?? null);
    const key = eff ?? "no-date";
    const list = buckets.get(key);
    if (list) list.push(action);
    else buckets.set(key, [action]);
  }
  return [...buckets.entries()].map(([key, bucketItems]) =>
    key === "no-date"
      ? { date: null, dayLabel: null, items: bucketItems }
      : {
          date: key,
          dayLabel: formatFullWeekdayAndShortDate(key),
          items: bucketItems,
        },
  );
}

/** Derives pending/done streams, counts, and week groups for `OverblikTab`. */
export function buildOverblikActionLists(params: {
  childFiltered: ExtractedAction[];
  checkedSet: ReadonlySet<string>;
  focusIso: string;
  todayIso: string;
  streamFilter: "all" | ActionCompletionKind;
  highlightWeeks: Iterable<string>;
}) {
  const {
    childFiltered,
    checkedSet,
    focusIso,
    todayIso,
    streamFilter,
    highlightWeeks,
  } = params;
  const pending = childFiltered
    .filter((a) => !isMilestoneChecked(a, checkedSet))
    .sort((a, b) =>
      (a.date ?? a.deadline ?? "9").localeCompare(b.date ?? b.deadline ?? "9"),
    );
  const doneActions = childFiltered.filter((a) => checkedSet.has(a.id));
  const isFocusingFuture = focusIso > todayIso;
  const passedToday = isFocusingFuture
    ? pending.filter((a) => isPassedTodayOnlyAction(a, todayIso))
    : [];
  const activePending = isFocusingFuture
    ? pending.filter((a) => !isPassedTodayOnlyAction(a, todayIso))
    : pending;
  const kindCounts: Record<ActionCompletionKind, number> = {
    pakket: 0,
    udfoert: 0,
    set: 0,
  };
  for (const a of activePending) {
    kindCounts[resolveMilestoneCompletionKind(a)] += 1;
  }
  const streamPending =
    streamFilter === "all"
      ? activePending
      : activePending.filter(
          (a) => resolveMilestoneCompletionKind(a) === streamFilter,
        );
  const baseWeekGroups = groupActionsByWeek(streamPending, todayIso);
  const weekGroups =
    streamFilter === "all"
      ? mergeHighlightWeekGroups(baseWeekGroups, highlightWeeks, todayIso)
      : baseWeekGroups;

  return {
    pending,
    doneActions,
    isFocusingFuture,
    passedToday,
    activePending,
    kindCounts,
    weekGroups,
  };
}
