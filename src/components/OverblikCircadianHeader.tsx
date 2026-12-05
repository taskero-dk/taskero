import {
  addDaysIso,
  type ExtractedAction,
  resolveActionCompletionKind,
} from "skole-parser";
import { useState } from "preact/hooks";
import { formatMilestoneShortTitle } from "../aula/action-milestones.ts";
import type {
  CircadianPhaseId,
  CircadianPhaseResult,
} from "../aula/circadian-rhythm.ts";
import {
  BackpackIcon,
  CalendarIcon,
  CheckCircleIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  ShieldLockIcon,
} from "./Icons.tsx";
import {
  RADAR_TYPE_EMOJI,
  selectUgensRadar,
} from "./overblik-radar-helpers.ts";
import { resolveChildDotVar } from "./SchoolHighlightsStrip.tsx";

export interface CircadianMicroChip {
  action: ExtractedAction;
  emoji: string;
  shortTitle: string;
  chipText: string;
}

const BAG_EMOJI: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(?:svøm\w*|badetøj\w*)\b/i, "🏊"],
  [/\b(?:bibliotek\w*|mini-?bib\w*|lånebøger\w*|læsebog\w*)\b/i, "📚"],
  [/\b(?:regntøj|termotøj|udetøj|flyverdragt|gummistøvler)\b/i, "🧥"],
  [/\b(?:madpakke|frokost|drikkedunk|guf)\b/i, "🍎"],
];

/** Formats `<emoji> <kort titel> ✓` micro-chip for compact 1-tap Fortryd pills. */
export function formatMicroChipLabel(
  action: ExtractedAction,
): CircadianMicroChip {
  const txt = `${action.title} ${action.quote}`;
  const emoji =
    RADAR_TYPE_EMOJI[action.type] ??
    BAG_EMOJI.find(([re]) => re.test(txt))?.[1] ??
    "🎒";
  const clean =
    action.title
      .trim()
      .replace(/\s*\((?:fra\s+skema|ugeplan|aula)\)\s*$/i, "")
      .replace(/^(?:husk\s+at|husk|medbring|pak)\s+/i, "")
      .trim() || action.title.trim();
  const cap = clean.charAt(0).toUpperCase() + clean.slice(1);
  const shortTitle = cap.length <= 24 ? cap : `${cap.slice(0, 23).trimEnd()}…`;
  return { action, emoji, shortTitle, chipText: `${emoji} ${shortTitle} ✓` };
}

export interface OverblikCircadianHeaderProps {
  circadian: CircadianPhaseResult;
  showAll?: boolean;
  showMorningParents?: boolean;
  selectedChild?: string;
  onToggleShowAll?: () => void;
  onToggleMorningParents?: () => void;
  onToggleChecked?: (id: string) => void;
  onOpenSource?: (action: ExtractedAction) => void;
  canOpenSource?: (action: ExtractedAction) => boolean;
  upcomingWeekActions?: ExtractedAction[];
  checkedIds?: readonly string[];
  totalPendingCount?: number;
  childColorOrder?: readonly string[];
  defaultOpen?: boolean;
}

export function OverblikCircadianHeader({
  circadian,
  upcomingWeekActions,
  checkedIds,
  childColorOrder,
  onOpenSource,
  canOpenSource,
  defaultOpen = false,
}: OverblikCircadianHeaderProps) {
  const [open, setOpen] = useState(defaultOpen);
  const radar = selectUgensRadar(
    upcomingWeekActions ?? circadian.hiddenUpcomingTasks,
    circadian.focusIso,
    new Set(checkedIds ?? []),
  );
  if (radar.rows.length === 0 && radar.packCount === 0) return null;

  const ToggleIcon = open ? ChevronUpIcon : ChevronDownIcon;
  const summaryLabel =
    radar.rows.length > 0 && radar.packCount > 0
      ? `${radar.rows.length} på vej · +${radar.packCount} pak`
      : radar.rows.length > 0
        ? `${radar.rows.length} ${radar.rows.length === 1 ? "punkt" : "punkter"}`
        : `+${radar.packCount} pakke-punkter`;

  return (
    <section class="paper-card rounded-[20px] border border-hairline bg-card px-3.5 py-2.5 text-ink">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        class="flex min-h-[36px] w-full items-center justify-between gap-2 text-left transition active:scale-[0.99]"
      >
        <span class="inline-flex items-center gap-1.5 font-display text-[15px] font-semibold tracking-[-0.012em] text-ink">
          <CalendarIcon class="h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
          <span>Ugens radar</span>
        </span>
        <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-tinted px-2.5 py-0.5 text-xs font-semibold text-ink-muted tnum">
          <span>{summaryLabel}</span>
          <ToggleIcon class="h-3.5 w-3.5 shrink-0" />
        </span>
      </button>

      {open && (
        <>
          {radar.rows.length > 0 && (
            <ul class="mt-2 space-y-1.5">
              {radar.rows.map(({ action, emoji, dateLabel, done }) => {
                const canTap = Boolean(
                  onOpenSource && (!canOpenSource || canOpenSource(action)),
                );
                const inner = (
                  <>
                    <span class="shrink-0" aria-hidden="true">
                      {emoji}
                    </span>
                    <span class="shrink-0 text-xs font-semibold text-ink-muted tnum">
                      {dateLabel}
                    </span>
                    <span class="inline-flex shrink-0 items-center gap-1 rounded-[7px] border border-hairline bg-card px-1.5 py-0.5 text-xs font-semibold text-ink">
                      <span
                        class="h-[5.5px] w-[5.5px] shrink-0 rounded-full"
                        style={{
                          backgroundColor: resolveChildDotVar(
                            action.child,
                            childColorOrder,
                          ),
                        }}
                      />
                      <span>{action.child?.trim() || "Fælles"}</span>
                    </span>
                    <span
                      class={`min-w-0 flex-1 truncate font-semibold ${done ? "text-ink-muted" : "text-ink"}`}
                    >
                      {formatMilestoneShortTitle(action)}
                    </span>
                    {done && (
                      <span
                        role="img"
                        aria-label="Klaret"
                        class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-pine-soft text-pine-soft-ink"
                      >
                        <CheckIcon class="h-3 w-3" />
                      </span>
                    )}
                  </>
                );
                return (
                  <li key={action.id}>
                    {canTap ? (
                      <button
                        type="button"
                        onClick={() => onOpenSource?.(action)}
                        aria-haspopup="dialog"
                        class="flex w-full items-center gap-2 rounded-xl bg-tinted/80 px-2.5 py-1.5 text-left text-[13.5px] transition hover:opacity-90 active:scale-[0.99]"
                      >
                        {inner}
                        <ChevronRightIcon class="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      </button>
                    ) : (
                      <div class="flex items-center gap-2 rounded-xl bg-tinted/80 px-2.5 py-1.5 text-[13.5px]">
                        {inner}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {radar.packCount > 0 && (
            <p class="mt-1.5 text-xs font-medium text-ink-muted tnum">
              +{radar.packCount} pakke-punkter senere på ugen
            </p>
          )}
        </>
      )}
    </section>
  );
}

export function OverblikEmptyCard({
  showAll,
  phase,
  hiddenInPhaseCount,
  unassignedCount,
  doneActions,
  todayIso,
  focusIso,
  isDaycareOnly,
}: {
  showAll: boolean;
  phase: CircadianPhaseId;
  hiddenInPhaseCount: number;
  unassignedCount: number;
  doneActions?: ExtractedAction[];
  todayIso?: string;
  focusIso?: string;
  isDaycareOnly?: boolean;
}) {
  const hasDone = Boolean(doneActions && doneActions.length > 0);
  const onlyNonPackingDone = Boolean(
    hasDone &&
      doneActions?.every((a) => resolveActionCompletionKind(a) !== "pakket"),
  );
  const tomorrowIso = todayIso ? addDaysIso(todayIso, 1) : null;
  const isTomorrow = Boolean(
    focusIso && tomorrowIso
      ? focusIso === tomorrowIso
      : phase === "evening_prep",
  );
  const isNextSchoolDay = Boolean(
    focusIso && tomorrowIso && focusIso > tomorrowIso,
  );
  const nextDay = isDaycareOnly ? "næste dag" : "næste skoledag";
  const title = hasDone
    ? phase === "night_calm"
      ? isNextSchoolDay
        ? `Alt er parat til ${nextDay} — godnat 🎉`
        : "Alt er parat til i morgen — godnat 🎉"
      : showAll
        ? onlyNonPackingDone
          ? "Alt er gennemgået 🎉"
          : "Alt er parat 🎉"
        : phase === "evening_prep" || isTomorrow || isNextSchoolDay
          ? isNextSchoolDay
            ? `Alt er parat til ${nextDay} 🎉`
            : "Alt er parat til i morgen 🎉"
          : "Alt til i dag er klaret 🎉"
    : showAll || phase === "morning_rush" || phase === "evening_prep"
      ? "Alt er pakket!"
      : phase === "night_calm"
        ? isNextSchoolDay
          ? `Alt til ${nextDay} er klaret — godnat!`
          : "Alt til i morgen er klaret — godnat!"
        : "Ingen forældreopgaver i dagtimerne lige nu";
  const hint =
    !showAll && hiddenInPhaseCount > 0
      ? `${hiddenInPhaseCount} øvrige punkter ligger klar længere nede.`
      : unassignedCount > 0
        ? `Der er ${unassignedCount} fælles opgaver uden børnenavn ovenfor.`
        : "Scan en papirseddel eller opdatér Aula ovenfor for at hente nyt.";
  return (
    <div class="paper-card rounded-[20px] border border-hairline bg-card p-6 text-center text-ink">
      <div class="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-pine-soft text-pine-soft-ink">
        {onlyNonPackingDone ? (
          <CheckCircleIcon class="h-5 w-5" />
        ) : (
          <BackpackIcon class="h-5 w-5" />
        )}
      </div>
      <p class="mt-2.5 font-display text-[17px] font-semibold tracking-[-0.012em] text-ink">
        {title}
      </p>
      <p class="mt-1 text-xs text-ink-muted tnum">{hint}</p>
    </div>
  );
}

export function DemoConnectBanner({
  onConnectMitId,
}: {
  onConnectMitId?: () => void;
}) {
  return (
    <section class="paper-card flex flex-wrap items-center justify-between gap-2.5 rounded-[20px] border border-brand-border bg-brand-tint px-3.5 py-2.5 text-xs text-brand-tint-ink">
      <div class="min-w-0 flex-1 space-y-0.5">
        <p class="font-display text-[13.5px] font-semibold text-ink">
          Du ser eksempeldata · Forbind Aula med MitID
        </p>
        <p class="text-[11px] leading-snug text-ink-muted">
          Hent dine egne børns ugeplaner og beskeder. Seddel-scanner &amp;
          deling virker også uden Aula.
        </p>
      </div>
      {onConnectMitId && (
        <button
          type="button"
          onClick={onConnectMitId}
          class="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[11px] bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink transition active:scale-95"
        >
          <ShieldLockIcon class="h-3.5 w-3.5 shrink-0" />
          <span>Forbind Aula</span>
        </button>
      )}
    </section>
  );
}
