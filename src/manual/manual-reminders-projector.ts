import {
  addDaysIso,
  type ExtractedAction,
  parseIsoParts,
} from "skole-parser";
import {
  type ChildWeekScheduleMap,
  getChildWeekSchedule,
  isChildActiveInIsoWeek,
} from "../aula/samvaer-schedule.ts";
import type { TaskeroAppState } from "../types.ts";
import {
  expandRuleOccurrences,
  formatRecurrenceSummaryDa,
} from "./manual-reminders-recurrence.ts";
import { loadManualReminders } from "./manual-reminders-storage.ts";
import {
  buildManualOccurrenceId,
  isManualReminderAction,
  MANUAL_CATEGORY_MAP,
  type ManualProjectedAction,
  type ManualReminderRule,
} from "./manual-reminders-types.ts";

export interface ProjectManualRemindersOptions {
  rules: readonly ManualReminderRule[];
  todayIso: string;
  /** Default lookahead horizon for recurring rules (default 28 days). */
  horizonDays?: number;
  /** Optional explicit inclusive start override (e.g. Calendar month view). */
  rangeStartIso?: string;
  /** Optional explicit inclusive end override (e.g. Calendar month view). */
  rangeEndIso?: string;
  /** Per-child 7/7 samvær week schedules. */
  childWeekSchedules?: ChildWeekScheduleMap;
  /**
   * When true, keeps occurrences whose child(ren) are in samvær pause so Overblik's
   * SamvaerPauseBanner can count and reveal them via "Vis alligevel".
   */
  includeSamvaerPaused?: boolean;
  /** When true (parent tapped "Vis alligevel"), keeps all scoped children on multi-child rules. */
  showPausedAnyway?: boolean;
  /** Checked action IDs (used to retain unchecked overdue one-off items for up to 7 days). */
  checkedIds?: Iterable<string>;
}

const DEFAULT_HORIZON_DAYS = 28;
const ONE_OFF_LOOKAHEAD_DAYS = 365;
const ONE_OFF_OVERDUE_GRACE_DAYS = 7;

function resolveOccurrenceChildAndSamvaer(params: {
  rule: ManualReminderRule;
  dateIso: string;
  schedules?: ChildWeekScheduleMap;
  includeSamvaerPaused: boolean;
  showPausedAnyway: boolean;
}): { skip: boolean; child?: string; ignoreSamvaer?: boolean } {
  const { rule, dateIso, schedules, includeSamvaerPaused, showPausedAnyway } =
    params;
  if (rule.scope.mode === "all" || rule.scope.childNames.length === 0) {
    return { skip: false, child: undefined };
  }
  const names = rule.scope.childNames;
  if (!rule.respectSamvaer) {
    return { skip: false, child: names.join(" & "), ignoreSamvaer: true };
  }
  if (!schedules || Object.keys(schedules).length === 0) {
    return { skip: false, child: names.join(" & ") };
  }
  const active = names.filter((n) =>
    isChildActiveInIsoWeek(getChildWeekSchedule(schedules, n), dateIso),
  );
  if (active.length === 0) {
    if (!includeSamvaerPaused) return { skip: true };
    return { skip: false, child: names.join(" & ") };
  }
  const chosen = showPausedAnyway ? names : active;
  return { skip: false, child: chosen.join(" & ") };
}

/** Projects local manual & recurring reminder rules into Overblik/Calendar/Widget-ready actions. */
export function projectManualRemindersToActions(
  opts: ProjectManualRemindersOptions,
): ManualProjectedAction[] {
  const {
    rules,
    todayIso,
    horizonDays = DEFAULT_HORIZON_DAYS,
    childWeekSchedules,
    includeSamvaerPaused = false,
    showPausedAnyway = false,
  } = opts;
  if (!parseIsoParts(todayIso) || rules.length === 0) return [];

  const checkedSet = new Set(opts.checkedIds ?? []);
  const recStart = opts.rangeStartIso ?? todayIso;
  const recEnd =
    opts.rangeEndIso ?? addDaysIso(todayIso, Math.max(0, horizonDays));
  const oneOffStart =
    opts.rangeStartIso ?? addDaysIso(todayIso, -ONE_OFF_OVERDUE_GRACE_DAYS);
  const oneOffEnd =
    opts.rangeEndIso ?? addDaysIso(todayIso, ONE_OFF_LOOKAHEAD_DAYS);

  const projected: ManualProjectedAction[] = [];
  const seenIds = new Set<string>();

  for (const rule of rules) {
    if (rule.paused) continue;
    const summary = formatRecurrenceSummaryDa(rule);
    const catMeta = MANUAL_CATEGORY_MAP[rule.category];
    const dates =
      rule.kind === "one_off"
        ? expandRuleOccurrences(rule, oneOffStart, oneOffEnd).filter((d) => {
            if (opts.rangeStartIso || d >= todayIso) return true;
            return !checkedSet.has(buildManualOccurrenceId(rule.id, d));
          })
        : expandRuleOccurrences(rule, recStart, recEnd);

    for (const dateIso of dates) {
      const occId = buildManualOccurrenceId(rule.id, dateIso);
      if (seenIds.has(occId)) continue;
      const resolved = resolveOccurrenceChildAndSamvaer({
        rule,
        dateIso,
        schedules: childWeekSchedules,
        includeSamvaerPaused,
        showPausedAnyway,
      });
      if (resolved.skip) continue;
      seenIds.add(occId);

      const isDeadlineCat =
        rule.category === "svar" || rule.category === "betaling";
      projected.push({
        id: occId,
        ...(resolved.child ? { child: resolved.child } : {}),
        source: "prose",
        date: dateIso,
        deadline: isDeadlineCat ? dateIso : null,
        type: catMeta.itemType,
        title: rule.title,
        timePlace: rule.timeHHMM ? `kl. ${rule.timeHHMM}` : null,
        rsvpPhone: null,
        mobilePayBox: null,
        amountDkk: null,
        url: null,
        quote: rule.note?.trim() || summary,
        prepLeadDays: rule.category === "medbring" ? 1 : 0,
        smsRsvpHref: null,
        manualReminderRuleId: rule.id,
        manualReminderKind: rule.kind,
        manualReminderCategory: rule.category,
        manualOccurrenceDate: dateIso,
        manualRecurrenceSummary: summary,
        ...(resolved.ignoreSamvaer ? { ignoreSamvaer: true } : {}),
      });
    }
  }

  return projected.sort(
    (a, b) =>
      (a.date ?? "9999-12-31").localeCompare(b.date ?? "9999-12-31") ||
      (a.timePlace ?? "99:99").localeCompare(b.timePlace ?? "99:99") ||
      a.title.localeCompare(b.title, "da"),
  );
}

/** Merges base Aula actions with projected manual occurrences without duplicating IDs. */
export function mergeActionsWithManualReminders(
  baseActions: readonly ExtractedAction[],
  manualProjected: readonly ManualProjectedAction[],
): ExtractedAction[] {
  if (manualProjected.length === 0) {
    return baseActions.filter((a) => !isManualReminderAction(a));
  }
  const manualIds = new Set(manualProjected.map((m) => m.id));
  const keptBase = baseActions.filter(
    (a) => !isManualReminderAction(a) && !manualIds.has(a.id),
  );
  return [...keptBase, ...manualProjected];
}

/** Returns actions enriched with local manual reminders for widgets, calendar sync, and calendar views. */
export function withProjectedManualReminders(
  state: Pick<
    TaskeroAppState,
    "actions" | "checkedActionIds" | "childWeekSchedules"
  >,
  todayIso: string,
  options?: {
    rules?: readonly ManualReminderRule[];
    horizonDays?: number;
    rangeStartIso?: string;
    rangeEndIso?: string;
  },
): ExtractedAction[] {
  const rules = options?.rules ?? loadManualReminders();
  if (rules.length === 0) return state.actions;
  const projected = projectManualRemindersToActions({
    rules,
    todayIso,
    horizonDays: options?.horizonDays,
    rangeStartIso: options?.rangeStartIso,
    rangeEndIso: options?.rangeEndIso,
    childWeekSchedules: state.childWeekSchedules,
    includeSamvaerPaused: false,
    checkedIds: state.checkedActionIds,
  });
  return mergeActionsWithManualReminders(state.actions, projected);
}
