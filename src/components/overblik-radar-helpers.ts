import {
  addDaysIso,
  type ExtractedAction,
  parseIsoParts,
} from "skole-parser";
import { isMilestoneChecked } from "../aula/action-milestones.ts";

export const RADAR_TYPE_EMOJI: Partial<
  Record<ExtractedAction["type"], string>
> = {
  aendring: "⚠️",
  betaling: "💳",
  svarfrist: "📝",
  foedselsdag: "🎂",
  tur: "🚌",
};

const DA_WEEKDAYS = ["Søn", "Man", "Tir", "Ons", "Tor", "Fre", "Lør"] as const;

function formatRadarDate(iso: string): string {
  const parts = parseIsoParts(iso);
  if (!parts) return iso;
  const dow = new Date(
    Date.UTC(parts.year, parts.month - 1, parts.day),
  ).getUTCDay();
  return `${DA_WEEKDAYS[dow] ?? ""} ${parts.day}/${parts.month}`.trim();
}

function getRadarEffectiveDate(
  action: ExtractedAction,
  focusIso: string,
): string | null {
  const dates = [action.deadline, action.date].filter((d): d is string =>
    Boolean(d),
  );
  return dates.filter((d) => d > focusIso).sort()[0] ?? null;
}

function getRadarPriority(action: ExtractedAction): number {
  if (
    action.type === "tur" ||
    action.type === "foedselsdag" ||
    action.rsvpPhone
  )
    return 1;
  if (action.type === "svarfrist" || action.type === "betaling") return 2;
  return action.type === "aendring" ? 3 : 4;
}

/** Selects up to 3 prioritized upcoming-week items plus packing count for Ugens radar. */
export function selectUgensRadar(
  actions: ExtractedAction[],
  focusIso: string,
  checkedSet: ReadonlySet<string>,
) {
  const endIso = addDaysIso(focusIso, 7);
  const seenIds = new Set<string>();
  const prioritized: Array<{
    action: ExtractedAction;
    effDate: string;
    priority: number;
  }> = [];
  let packCount = 0;

  for (const action of actions) {
    if (seenIds.has(action.id)) continue;
    seenIds.add(action.id);
    const effDate = getRadarEffectiveDate(action, focusIso);
    if (!effDate || effDate <= focusIso || effDate > endIso) continue;
    const priority = getRadarPriority(action);
    if (priority <= 3) prioritized.push({ action, effDate, priority });
    else if (!isMilestoneChecked(action, checkedSet)) packCount += 1;
  }
  prioritized.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.effDate.localeCompare(b.effDate) ||
      a.action.title.localeCompare(b.action.title),
  );
  const top3 = prioritized.slice(0, 3);
  top3.sort(
    (a, b) =>
      a.effDate.localeCompare(b.effDate) ||
      a.priority - b.priority ||
      a.action.title.localeCompare(b.action.title),
  );
  return {
    rows: top3.map((e) => ({
      action: e.action,
      emoji:
        RADAR_TYPE_EMOJI[e.action.type] ?? (e.action.rsvpPhone ? "📝" : "🎒"),
      dateLabel: formatRadarDate(e.effDate),
      done: isMilestoneChecked(e.action, checkedSet),
    })),
    packCount,
  };
}
