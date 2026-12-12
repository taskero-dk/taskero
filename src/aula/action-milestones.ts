import {
  type ActionCompletionKind,
  addDaysIso,
  type ExtractedAction,
  resolveActionCompletionKind,
} from "skole-parser";

export const DEADLINE_MILESTONE_SUFFIX = ":deadline";

export interface OverblikActionItem extends ExtractedAction {
  baseAction?: ExtractedAction;
  milestoneRole?: "deadline" | "event";
  milestoneEventDate?: string | null;
  overdueDeadlineIso?: string | null;
}

export type MilestoneAction = OverblikActionItem;

const EVENT_DEADLINE_CLAUSE_RE =
  /(?:^|[.!?\n,;\-–—])\s*[^.!?\n,;\-–—]*\b(?:s\.?\s*u|svar\s+udbedes|tilmeld\w*|mobilepay|betal\w*|senest|sidste\s+frist|deadline)\b[^.!?\n]*/gi;

/** Returns the underlying source `ExtractedAction` for a projected milestone. */
export function unwrapBaseAction(action: ExtractedAction): ExtractedAction {
  return (action as OverblikActionItem).baseAction ?? action;
}

/** Wraps an action callback so projected milestones automatically resolve to their base action. */
export function unwrapActionCallback<Args extends unknown[], R>(
  fn: ((action: ExtractedAction, ...rest: Args) => R) | undefined,
): ((action: ExtractedAction, ...rest: Args) => R) | undefined {
  return fn
    ? (action, ...rest) => fn(unwrapBaseAction(action), ...rest)
    : undefined;
}

/** True when an action carries both an event date and a distinct deadline date. */
export function hasDistinctEventAndDeadline(
  action: Pick<ExtractedAction, "date" | "deadline">,
): boolean {
  return Boolean(
    action.date && action.deadline && action.deadline !== action.date,
  );
}

/** True when this Overblik item represents the earlier deadline/S.U. milestone. */
export function isDeadlineMilestone(action: ExtractedAction): boolean {
  return (action as OverblikActionItem).milestoneRole === "deadline";
}

/** Returns the event date associated with an action or its deadline milestone. */
export function getMilestoneEventDate(action: ExtractedAction): string | null {
  return (
    action.date ?? (action as OverblikActionItem).milestoneEventDate ?? null
  );
}

/** Returns the passed deadline ISO date when an unchecked dual-date event outlived its deadline. */
export function getOverdueDeadlineIso(action: ExtractedAction): string | null {
  return (action as OverblikActionItem).overdueDeadlineIso ?? null;
}

/** True when the deadline phrasing or item type indicates an S.U. / RSVP action. */
export function isRsvpDeadlineAction(action: ExtractedAction): boolean {
  return Boolean(
    action.rsvpPhone ||
      unwrapBaseAction(action).type === "foedselsdag" ||
      /\bs\.?\s*u\.?\b|svar|tilmeld/i.test(`${action.title} ${action.quote}`),
  );
}

/**
 * Checks completion state for a milestone. Checking an S.U./deadline milestone
 * leaves the later event pending, while checking the event (or legacy base ID)
 * satisfies the earlier deadline milestone too.
 */
export function isMilestoneChecked(
  action: ExtractedAction,
  checkedSet: ReadonlySet<string>,
): boolean {
  if (checkedSet.has(action.id)) return true;
  return (
    isDeadlineMilestone(action) && checkedSet.has(unwrapBaseAction(action).id)
  );
}

/** Resolves CTA completion kind per milestone role without quote cross-contamination. */
export function resolveMilestoneCompletionKind(
  action: ExtractedAction,
): ActionCompletionKind {
  const role = (action as OverblikActionItem).milestoneRole;
  if (role === "deadline") return "udfoert";
  if (role === "event") {
    const eventQuote = action.quote
      .replace(EVENT_DEADLINE_CLAUSE_RE, " ")
      .trim();
    const packingCheck = resolveActionCompletionKind({
      ...action,
      rsvpPhone: null,
      smsRsvpHref: null,
      mobilePayBox: null,
      amountDkk: null,
      type:
        action.type === "svarfrist" || action.type === "betaling"
          ? "husk"
          : action.type,
      quote: eventQuote,
    });
    if (packingCheck === "pakket") return "pakket";
    return resolveActionCompletionKind({ ...action, quote: eventQuote });
  }
  return resolveActionCompletionKind(action);
}

/** Prefixes deadline milestones with `S.U.:` or `Frist:` for compact summaries. */
export function formatMilestoneShortTitle(action: ExtractedAction): string {
  if (!isDeadlineMilestone(action)) return action.title;
  if (/^(?:s\.?u\.?|frist)\s*:/i.test(action.title.trim())) return action.title;
  return `${isRsvpDeadlineAction(action) ? "S.U." : "Frist"}: ${action.title}`;
}

/**
 * Projects actions having both `date` and `deadline !== date` into separate
 * deadline and event Overblik milestones (idempotent on already-expanded items).
 */
export function expandDualDateMilestones(
  actions: readonly ExtractedAction[],
  todayIso: string,
  checkedIds?: ReadonlySet<string> | readonly string[],
): OverblikActionItem[] {
  const checkedSet = checkedIds
    ? checkedIds instanceof Set
      ? checkedIds
      : new Set(checkedIds)
    : null;
  const tomorrowIso = addDaysIso(todayIso, 1);
  const expanded: OverblikActionItem[] = [];
  for (const action of actions) {
    if (
      !hasDistinctEventAndDeadline(action) ||
      !action.date ||
      !action.deadline
    ) {
      expanded.push(action);
      continue;
    }
    const includeDeadline = action.deadline >= todayIso;
    const includeEvent = action.date >= todayIso;
    if (!includeDeadline && !includeEvent) {
      expanded.push(action);
      continue;
    }
    if (includeDeadline) {
      expanded.push({
        ...action,
        id: `${action.id}${DEADLINE_MILESTONE_SUFFIX}`,
        date: null,
        deadline: action.deadline,
        type:
          action.type === "betaling" ||
          action.mobilePayBox !== null ||
          action.amountDkk !== null
            ? "betaling"
            : "svarfrist",
        baseAction: action,
        milestoneRole: "deadline",
        milestoneEventDate: action.date,
      });
    }
    if (includeEvent) {
      const deadlineDone = Boolean(
        checkedSet &&
          (checkedSet.has(`${action.id}${DEADLINE_MILESTONE_SUFFIX}`) ||
            checkedSet.has(action.id)),
      );
      const keepOverdue =
        !includeDeadline && !deadlineDone && action.date > tomorrowIso;
      expanded.push({
        ...action,
        date: action.date,
        deadline: null,
        rsvpPhone: keepOverdue ? action.rsvpPhone : null,
        smsRsvpHref: keepOverdue ? action.smsRsvpHref : null,
        mobilePayBox: keepOverdue ? action.mobilePayBox : null,
        amountDkk: keepOverdue ? action.amountDkk : null,
        type:
          !keepOverdue &&
          (action.type === "svarfrist" || action.type === "betaling")
            ? "husk"
            : action.type,
        baseAction: action,
        milestoneRole: "event",
        milestoneEventDate: action.date,
        ...(keepOverdue ? { overdueDeadlineIso: action.deadline } : {}),
      });
    }
  }
  return expanded;
}
