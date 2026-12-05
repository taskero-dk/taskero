import type { ExtractedAction } from "skole-parser";
import { useState } from "preact/hooks";
import { formatMilestoneShortTitle } from "../aula/action-milestones.ts";
import type { SuppressedNoiseItem } from "../aula/noise-learning.ts";
import type { LunchMenuNote } from "../types.ts";
import type { NoiseToastInfo } from "../useNoiseAndFeedback.ts";
import {
  ActionTypeIcon,
  BookOpenIcon,
  CheckIcon,
  ChevronRightIcon,
  FilterIcon,
  UsersIcon,
  UtensilsIcon,
  XIcon,
} from "./Icons.tsx";
import { BarChip, FoldChevron } from "./OverblikBarChip.tsx";
import { formatDoneActionsSummary } from "./OverblikHeroCard.tsx";
import {
  LunchMenusList,
  selectVisibleLunchMenus,
} from "./OverblikLunchMenus.tsx";

export { LunchMenusList, selectVisibleLunchMenus };

export const REMOVE_NOISE_RULE_EVENT = "taskero-remove-noise-rule";

function dispatchRemoveNoiseRule(ruleId: string): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent?.(
      new CustomEvent(REMOVE_NOISE_RULE_EVENT, { detail: ruleId }),
    );
  }
}

export function NoiseToastBanner({
  toast,
  onUndo,
  onShare,
  canShare = false,
  onDismiss,
}: {
  toast: NoiseToastInfo;
  onUndo?: () => void;
  onShare?: () => void;
  canShare?: boolean;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      class="paper-card fixed bottom-20 left-3 right-3 z-30 mx-auto flex max-w-xl items-center justify-between gap-2 rounded-[18px] border border-brand-border bg-brand-tint px-3.5 py-2.5 text-xs text-ink shadow-lg"
    >
      <div class="min-w-0 flex-1">
        <p class="truncate font-semibold">Skjult som støj: {toast.title}</p>
        {toast.learnedRuleLabel && (
          <p class="mt-0.5 text-[11px] font-medium text-ink-muted">
            Lært personligt filter: {toast.learnedRuleLabel}
          </p>
        )}
      </div>
      <div class="flex shrink-0 items-center gap-1">
        {toast.sharedToBeta ? (
          <span class="rounded-xl bg-ok-tint px-2 py-1 text-[11px] font-semibold text-ok-ink">
            Sendt anonymt ✓
          </span>
        ) : (
          canShare &&
          onShare && (
            <button
              type="button"
              onClick={onShare}
              class="rounded-xl border border-hairline bg-card px-2.5 py-1.5 text-[11px] font-semibold text-ink"
            >
              Del anonymt
            </button>
          )
        )}
        {onUndo && (
          <button
            type="button"
            onClick={onUndo}
            class="rounded-xl bg-pine px-2.5 py-1.5 text-[11px] font-semibold text-pine-ink"
          >
            Fortryd
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            aria-label="Luk"
            onClick={onDismiss}
            class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink-muted hover:text-ink"
          >
            <XIcon class="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

export function DoneActionsAccordion(p: {
  done: ExtractedAction[];
  onToggleChecked: (id: string) => void;
}) {
  return (
    <DoneAndMenusBar
      done={p.done}
      lunchMenus={[]}
      onToggleChecked={p.onToggleChecked}
    />
  );
}

/** Renders inline homework, shared-task, done summary, and right-aligned Menuplan pills on one non-wrapping row. */
export function DoneAndMenusBar(p: {
  done: ExtractedAction[];
  lunchMenus: LunchMenuNote[];
  selectedChild?: string;
  showMenusAllowed?: boolean;
  showHomework?: boolean;
  matchingHomeworkCount?: number;
  unassignedCount?: number;
  showSharedOnChild?: boolean;
  onToggleSharedOnChild?: () => void;
  onToggleHomework?: () => void;
  onToggleChecked: (id: string) => void;
  onOpenMenu?: (menu: LunchMenuNote) => void;
}) {
  const [showDone, setShowDone] = useState(false);
  const [showMenus, setShowMenus] = useState(false);
  const visibleMenus =
    p.showMenusAllowed !== false
      ? selectVisibleLunchMenus(p.lunchMenus, p.selectedChild ?? "ALL")
      : [];
  const hwCount = p.matchingHomeworkCount ?? 0;
  const showHw = Boolean(p.showHomework);
  const hasHomeworkToggle = hwCount > 0 || showHw;
  const sharedCount = p.unassignedCount ?? 0;
  const showShared = Boolean(p.showSharedOnChild);
  const hasSharedToggle = sharedCount > 0 && Boolean(p.onToggleSharedOnChild);
  if (
    !hasHomeworkToggle &&
    !hasSharedToggle &&
    p.done.length === 0 &&
    visibleMenus.length === 0
  )
    return null;

  const hwLabel = showHw
    ? hwCount > 0
      ? `Lektier (${hwCount}) ✓`
      : "Lektier ✓"
    : `Lektier (${hwCount})`;
  const sharedLabel = showShared
    ? `Fælles (${sharedCount}) ✓`
    : `Fælles (${sharedCount})`;
  const menuLabel =
    visibleMenus.length > 1
      ? `Menuplaner (${visibleMenus.length})`
      : "Menuplan";

  return (
    <div class="space-y-2">
      <div class="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
        {hasHomeworkToggle && (
          <BarChip
            label={hwLabel}
            active={showHw}
            pressed={showHw}
            Icon={BookOpenIcon}
            onClick={() => p.onToggleHomework?.()}
          />
        )}
        {hasSharedToggle && (
          <BarChip
            label={sharedLabel}
            active={showShared}
            pressed={showShared}
            Icon={UsersIcon}
            onClick={() => p.onToggleSharedOnChild?.()}
          />
        )}
        {p.done.length > 0 && (
          <BarChip
            label={formatDoneActionsSummary(p.done)}
            active={showDone}
            expanded={showDone}
            Icon={CheckIcon}
            fold
            onClick={() => setShowDone((v) => !v)}
          />
        )}
        {visibleMenus.length > 0 && (
          <BarChip
            label={menuLabel}
            active={showMenus}
            tone="ochre"
            extraClass="ml-auto"
            expanded={showMenus}
            Icon={UtensilsIcon}
            fold
            onClick={() => setShowMenus((v) => !v)}
          />
        )}
      </div>
      {showDone && p.done.length > 0 && (
        <div class="flex flex-wrap gap-1.5">
          {p.done.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => p.onToggleChecked(a.id)}
              class="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-card px-2.5 py-1.5 text-xs font-semibold text-ink transition active:scale-95"
            >
              <ActionTypeIcon type={a.type} class="h-3.5 w-3.5 shrink-0" />
              <span>{formatMilestoneShortTitle(a).slice(0, 26)} · Fortryd</span>
            </button>
          ))}
        </div>
      )}
      {showMenus && visibleMenus.length > 0 && (
        <LunchMenusList lunchMenus={visibleMenus} onOpenMenu={p.onOpenMenu} />
      )}
    </div>
  );
}

export function SuppressedNoiseSection({
  suppressed,
  onRestore,
  onRemoveRule,
  onOpenSource,
  canOpenSource,
}: {
  suppressed: SuppressedNoiseItem[];
  onRestore?: (actionId: string) => void;
  onRemoveRule?: (ruleId: string) => void;
  onOpenSource?: (action: ExtractedAction) => void;
  canOpenSource?: (action: ExtractedAction) => boolean;
}) {
  const [open, setOpen] = useState(false);
  if (suppressed.length === 0) return null;

  return (
    <section class="space-y-2 pt-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        class="flex w-full items-center justify-between gap-2 rounded-[18px] border border-hairline bg-tinted px-3.5 py-2 text-left text-[13.5px] font-semibold text-ink-muted tnum"
      >
        <span class="inline-flex items-center gap-1.5">
          <FilterIcon class="h-3.5 w-3.5 shrink-0 text-clay" />
          <span>Skjult af dit støjfilter ({suppressed.length})</span>
        </span>
        <FoldChevron open={open} />
      </button>
      {open && (
        <ul class="paper-card space-y-1.5 rounded-[20px] border border-hairline bg-card p-3 text-[13.5px]">
          {suppressed.map(({ action, reason, ruleLabel, ruleId }) => {
            const hasSource = Boolean(
              onOpenSource && (!canOpenSource || canOpenSource(action)),
            );
            const infoContent = (
              <div class="min-w-0 flex-1">
                <p class="truncate font-semibold text-ink">
                  {action.child ? `${action.child}: ` : ""}
                  {action.title}
                </p>
                <p class="text-xs text-ink-muted">
                  {reason === "learned_rule"
                    ? `Automatisk filter: ${ruleLabel}`
                    : "Markeret som støj"}
                </p>
              </div>
            );
            return (
              <li
                key={action.id}
                class="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-tinted px-2.5 py-2"
              >
                {hasSource && onOpenSource ? (
                  <button
                    type="button"
                    onClick={() => onOpenSource(action)}
                    class="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg text-left transition hover:opacity-85 active:scale-[0.99]"
                  >
                    {infoContent}
                    <span class="inline-flex shrink-0 items-center gap-0.5 text-xs font-semibold text-pine-soft-ink">
                      <span>Vis besked</span>
                      <ChevronRightIcon class="h-3 w-3 shrink-0" />
                    </span>
                  </button>
                ) : (
                  infoContent
                )}
                {(onRestore || (reason === "learned_rule" && ruleId)) && (
                  <div class="flex shrink-0 items-center gap-1.5">
                    {reason === "learned_rule" && ruleId && (
                      <button
                        type="button"
                        onClick={() =>
                          onRemoveRule
                            ? onRemoveRule(ruleId)
                            : dispatchRemoveNoiseRule(ruleId)
                        }
                        class="shrink-0 rounded-lg border border-clay-border bg-clay-tint px-2.5 py-1 text-xs font-semibold text-clay-ink"
                      >
                        Fjern regel
                      </button>
                    )}
                    {onRestore && (
                      <button
                        type="button"
                        onClick={() => onRestore(action.id)}
                        class="shrink-0 rounded-lg border border-hairline bg-card px-2.5 py-1 text-xs font-semibold text-ink"
                      >
                        Gendan
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
