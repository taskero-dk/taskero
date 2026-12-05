import type {
  ActionCompletionKind,
  ExtractedAction,
} from "skole-parser";
import { isRsvpDeadlineAction } from "./week-grouping.ts";

export interface ActionCardRenderOptions {
  embedded?: boolean;
  hideDateInPill?: boolean;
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
