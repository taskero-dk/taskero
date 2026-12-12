import { addDaysIso, type ExtractedAction } from "skole-parser";
import { useState } from "preact/hooks";
import {
  formatMilestoneShortTitle,
  getMilestoneEventDate,
  resolveMilestoneCompletionKind,
} from "../aula/action-milestones.ts";
import {
  filterActivePresencePills,
  formatDoneActionsSummary,
  formatPresencePillText,
  resolveHeroEyebrow,
  selectHeroPreviewItems,
} from "../aula/hero-card-helpers.ts";
import type { SchoolDayHighlight } from "../aula/school-highlights.ts";
import { resolveHeroFocusSummary } from "../aula/sync-helpers.ts";
import type { ChildPresence } from "../types.ts";
import { resolveManualBadgeMeta } from "./action-card-meta.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  EyeIcon,
  MoonIcon,
  SunIcon,
} from "./Icons.tsx";
import {
  resolveChildDotVar,
  SchoolHighlightsStrip,
} from "./SchoolHighlightsStrip.tsx";
import { formatShortDate, isRsvpDeadlineAction } from "./week-grouping.ts";

export {
  filterActivePresencePills,
  formatDoneActionsSummary,
  selectHeroPreviewItems,
};

export interface OverblikHeroCardProps {
  todayIso: string;
  showTomorrow: boolean;
  pendingActions: ExtractedAction[];
  doneCount: number;
  doneActions?: ExtractedAction[];
  presence: ChildPresence[];
  onOpenIntake?: () => void;
  onOpenMissedReport?: () => void;
  onOpenSfo?: (childName: string) => void;
  onOpenActionSource?: (action: ExtractedAction) => void;
  canOpenActionSource?: (action: ExtractedAction) => boolean;
  onToggleChecked?: (id: string) => void;
  onOpenHighlight?: (highlight: SchoolDayHighlight) => void;
  focusIsoOverride?: string;
  startIsoOverride?: string;
  phaseLabel?: string;
  schoolHighlights?: SchoolDayHighlight[];
  childColorOrder?: readonly string[];
  isDaycareOnly?: boolean;
}

export function OverblikHeroCard(props: OverblikHeroCardProps) {
  const { todayIso, showTomorrow, pendingActions, doneCount, presence } = props;
  const [expanded, setExpanded] = useState(false);
  const tomorrowIso = addDaysIso(todayIso, 1);
  const focusIso =
    props.focusIsoOverride ?? (showTomorrow ? tomorrowIso : todayIso);
  const isFuture = focusIso > todayIso;
  const isTom = focusIso === tomorrowIso;
  const nextLbl = props.isDaycareOnly ? "næste dag" : "næste skoledag";
  const suffix = !isFuture ? "i dag" : isTom ? "i morgen" : nextLbl;
  const dayLabel = isFuture ? `til ${suffix}` : suffix;
  const visiblePresence = filterActivePresencePills(presence, isFuture);
  const order = props.childColorOrder ?? presence.map((x) => x.childName);
  const pick = (list: ExtractedAction[], max: number) =>
    selectHeroPreviewItems(list, focusIso, max, props.startIsoOverride);
  const base = pick(pendingActions, 3);
  const doneList = props.doneActions ?? [];
  const summary = resolveHeroFocusSummary({
    baseItems: [...base.visible, ...base.overflow],
    pendingActions,
    doneActions: props.doneActions,
    doneBaseCount: pick(doneList, 99).totalCount,
    todayIso,
    focusIso,
    dayLabel,
  });
  const ModeIcon = isFuture ? MoonIcon : SunIcon;
  const ToggleIcon = expanded ? ChevronUpIcon : ChevronDownIcon;
  const swapDc = (s: string) =>
    props.isDaycareOnly ? s.replace("næste skoledag", "næste dag") : s;
  const rows =
    expanded && summary.overflow.length > 0
      ? [...summary.visible, ...summary.overflow]
      : summary.visible;
  const hl = (props.schoolHighlights ?? []).filter((h) => h.date === focusIso);
  const total = pendingActions.length + doneList.length;
  const pct =
    total > 0 ? Math.min(100, Math.round((doneList.length / total) * 100)) : 0;
  const dot = (n?: string | null) => ({
    backgroundColor: resolveChildDotVar(n, order),
  });
  const chip =
    "hero-chip inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium text-ink-muted";

  return (
    <section class="hero-surface rounded-[22px] p-4 text-ink">
      <p class="inline-flex items-center gap-1.5 text-[13px] font-semibold tracking-[0.01em] text-ink-muted">
        <ModeIcon class="h-[13px] w-[13px] shrink-0 text-brand-tint-ink dark:text-brand" />
        <span>
          {swapDc(
            resolveHeroEyebrow(props.phaseLabel, focusIso, isFuture, isTom),
          )}
        </span>
      </p>
      <h2 class="mt-1.5 break-words font-display text-[23.5px] font-medium leading-[1.18] tracking-[-0.012em] text-ink tnum">
        {swapDc(summary.headline)}
      </h2>
      {doneList.length > 0 && (
        <>
          <div class="mt-2.5 h-[4.5px] w-full overflow-hidden rounded-full bg-ink/12">
            <div
              class="h-full rounded-full bg-ok"
              style={{ width: `${pct}%` }}
            />
          </div>
          <div class="mt-2.5 flex flex-wrap gap-1.5">
            {doneList.slice(0, 3).map((a) => (
              <span key={a.id} class={chip}>
                <CheckIcon class="h-3 w-3 shrink-0 text-ok" />
                <span class="truncate">{formatMilestoneShortTitle(a)}</span>
              </span>
            ))}
            {doneList.length > 3 && (
              <span class={`${chip} tnum`}>+{doneList.length - 3}</span>
            )}
          </div>
        </>
      )}
      {rows.length > 0 && (
        <div class="mt-2.5 space-y-1.5">
          {rows.map((a) => {
            const canTap = Boolean(
              props.onOpenActionSource &&
                (!props.canOpenActionSource || props.canOpenActionSource(a)),
            );
            const shortTitle = formatMilestoneShortTitle(a);
            const kind = resolveMilestoneCompletionKind(a);
            const checkLabel =
              kind === "pakket"
                ? "Pakket"
                : kind === "udfoert"
                  ? "Udført"
                  : "Set";
            const checkBtnCls =
              kind === "pakket"
                ? "border border-pine-border bg-pine-soft text-pine-soft-ink"
                : "border border-hairline bg-card text-ink";
            const manualBadge = resolveManualBadgeMeta(a);
            const rowInner = (
              <>
                <span class="inline-flex shrink-0 items-center gap-1 rounded-[7px] bg-card px-1.5 py-0.5 text-xs font-semibold text-ink">
                  <span
                    class="h-[6px] w-[6px] shrink-0 rounded-full"
                    style={dot(a.child)}
                  />
                  {a.child?.trim() || "Fælles"}
                </span>
                {manualBadge && (
                  <span
                    class={`inline-flex shrink-0 items-center rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold ${manualBadge.toneClass}`}
                  >
                    {manualBadge.label}
                  </span>
                )}
                <span class="min-w-0 flex-1 truncate text-[14.5px] font-semibold text-ink">
                  {shortTitle}
                </span>
                {a.deadline === focusIso && a.date !== focusIso && (
                  <span class="shrink-0 rounded-[7px] bg-clay-tint px-1.5 py-0.5 text-xs font-semibold text-clay-ink tnum">
                    {isRsvpDeadlineAction(a) ? "S.U. senest" : "Frist"}
                    {getMilestoneEventDate(a)
                      ? ` (afholdes ${formatShortDate(getMilestoneEventDate(a))})`
                      : ""}
                  </span>
                )}
              </>
            );
            return (
              <div
                key={a.id}
                class="flex items-center gap-2 rounded-xl border border-hairline bg-tinted/75 px-2.5 py-1"
              >
                {canTap ? (
                  <button
                    type="button"
                    onClick={() => props.onOpenActionSource?.(a)}
                    aria-haspopup="dialog"
                    class="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg py-1 text-left transition hover:opacity-85 active:scale-[0.99]"
                  >
                    {rowInner}
                    <ChevronRightIcon class="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                  </button>
                ) : (
                  <div class="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 py-1">
                    {rowInner}
                  </div>
                )}
                {props.onToggleChecked && (
                  <button
                    type="button"
                    aria-label={`Marker ${shortTitle} som ${checkLabel.toLowerCase()}`}
                    onClick={() => props.onToggleChecked?.(a.id)}
                    class={`inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-[10px] px-3 text-xs font-semibold transition active:scale-95 ${checkBtnCls}`}
                  >
                    {kind === "set" ? (
                      <EyeIcon class="h-3.5 w-3.5 shrink-0" />
                    ) : (
                      <CheckIcon class="h-3.5 w-3.5 shrink-0" />
                    )}
                    <span>{checkLabel}</span>
                  </button>
                )}
              </div>
            );
          })}
          {summary.overflow.length > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              class="inline-flex min-h-[44px] items-center gap-1 rounded-lg px-2 py-1.5 text-[11.5px] font-semibold text-pine-soft-ink transition hover:bg-tinted active:scale-95 dark:text-ok tnum"
            >
              <span>
                {expanded
                  ? "Vis færre"
                  : `+${summary.overflow.length} flere ${dayLabel}`}
              </span>
              <ToggleIcon class="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
        </div>
      )}
      {(doneCount > 0 || doneList.length > 0 || summary.mixedParentNote) && (
        <p class="mt-2.5 inline-flex items-center gap-1 text-[13px] font-medium text-ink-muted tnum">
          <span>{`${pendingActions.length} tilbage · ${formatDoneActionsSummary(props.doneActions, doneCount)}${summary.mixedParentNote}`}</span>
          <CheckIcon class="h-3.5 w-3.5 shrink-0 text-ok" />
        </p>
      )}
      <SchoolHighlightsStrip
        highlights={hl}
        variant="hero"
        label={`${props.isDaycareOnly ? "I institutionen" : "På skolen"} ${suffix}`}
        onOpenHighlight={props.onOpenHighlight}
        isDaycareOnly={props.isDaycareOnly}
      />
      {visiblePresence.length > 0 && (
        <div class="mt-2.5 flex flex-wrap gap-1.5">
          {visiblePresence.map((p) => (
            <button
              key={p.childId}
              type="button"
              onClick={() => props.onOpenSfo?.(p.childName)}
              class="hero-chip inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1.5 text-left text-[13px] font-medium text-ink transition active:scale-95 tnum"
            >
              <span
                class="h-[6.5px] w-[6.5px] shrink-0 rounded-full"
                style={dot(p.childName)}
              />
              <span class="min-w-0 break-words">
                {formatPresencePillText(p)}
              </span>
            </button>
          ))}
        </div>
      )}
    </section>
  );
}
