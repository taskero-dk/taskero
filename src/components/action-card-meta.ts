import type {
  ActionCompletionKind,
  ExtractedAction,
} from "skole-parser";
import { getManualReminderBadge } from "../manual/manual-reminders-types.ts";
import { isRsvpDeadlineAction } from "./week-grouping.ts";

export interface ActionCardRenderOptions {
  embedded?: boolean;
  hideDateInPill?: boolean;
}

const MANUAL_BADGE_BASE =
  "inline-flex items-center rounded-[7px] px-1.5 py-[2px] text-[11px] font-semibold";

/** Returns subtle Papir & Ler badge metadata ("Fast" or "Egen") for local manual reminders. */
export function resolveManualBadgeMeta(
  action: ExtractedAction,
): { label: "Fast" | "Egen"; toneClass: string; pillClass: string } | null {
  const badge = getManualReminderBadge(action);
  if (!badge) return null;
  const toneClass =
    badge === "Fast"
      ? "border border-pine-border bg-pine-soft text-pine-soft-ink"
      : "border border-brand-border bg-brand-tint text-brand-tint-ink";
  return {
    label: badge,
    toneClass,
    pillClass: `${MANUAL_BADGE_BASE} ${toneClass}`,
  };
}

/** Resolves human-readable Danish source label for ActionCardMenu. */
export function resolveActionSourceLabel(
  action: ExtractedAction,
  sourceLabels: Record<ExtractedAction["source"], string>,
): string {
  const badge = getManualReminderBadge(action);
  if (badge === "Fast") return "Fast regel (lokal)";
  if (badge === "Egen") return "Egen påmindelse (lokal)";
  return sourceLabels[action.source];
}

export function resolveCtaMeta(
  action: ExtractedAction,
  completionKind: ActionCompletionKind,
  hasEarlyDeadline: boolean,
): { label: string; buttonClass: string } {
  if (completionKind === "pakket") {
    const isUrgent = action.type === "aendring" || hasEarlyDeadline;
    return {
      label: "Pakket",
      buttonClass: isUrgent
        ? "bg-pine text-pine-ink"
        : "border border-pine-border bg-pine-soft text-pine-soft-ink",
    };
  }
  return {
    label: completionKind === "udfoert" ? "Udført" : "Set",
    buttonClass: "border border-hairline bg-tinted text-ink",
  };
}

export function resolveAccentPill(
  action: ExtractedAction,
  dateTag: string | null,
  deadlineTag: string | null,
  hideDateInPill = false,
): { label: string; toneClass: string } | null {
  if (deadlineTag) {
    const prefix = isRsvpDeadlineAction(action) ? "S.U. senest" : "Frist";
    return {
      label: `${prefix} ${deadlineTag}`,
      toneClass: "bg-clay-tint text-clay-ink",
    };
  }
  if (action.type === "aendring") {
    return {
      label: !hideDateInPill && dateTag ? `Ændring · ${dateTag}` : "Ændring",
      toneClass: "bg-clay-tint text-clay-ink",
    };
  }
  if (action.type === "tur") {
    return {
      label: !hideDateInPill && dateTag ? `Tur · ${dateTag}` : "Tur",
      toneClass: "bg-pine-soft text-pine-soft-ink",
    };
  }
  if (action.type === "foedselsdag") {
    return {
      label:
        !hideDateInPill && dateTag ? `Fødselsdag · ${dateTag}` : "Fødselsdag",
      toneClass: "bg-pine-soft text-pine-soft-ink",
    };
  }
  if (!hideDateInPill && dateTag) {
    return {
      label: dateTag,
      toneClass: "bg-pine-soft text-pine-soft-ink",
    };
  }
  return null;
}

export function resolvePastDeadlineMeta(
  action: ExtractedAction,
  overdueTag: string,
): { pillLabel: string; ackLabel: string } {
  if (
    action.type === "betaling" ||
    action.mobilePayBox !== null ||
    action.amountDkk !== null
  ) {
    return { pillLabel: `Betaling var d. ${overdueTag}`, ackLabel: "Betalt ✓" };
  }
  if (isRsvpDeadlineAction(action)) {
    return { pillLabel: `S.U. var d. ${overdueTag}`, ackLabel: "Svaret ✓" };
  }
  return { pillLabel: `Frist var d. ${overdueTag}`, ackLabel: "Klaret ✓" };
}
