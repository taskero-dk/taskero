import type { ExtractedAction } from "skole-parser";
import { useRef, useState } from "preact/hooks";
import {
  DEADLINE_MILESTONE_SUFFIX,
  formatMilestoneShortTitle,
  getMilestoneEventDate,
  getOverdueDeadlineIso,
  resolveMilestoneCompletionKind,
} from "../aula/action-milestones.ts";
import type { BetaReportReasonCode } from "../aula/telemetry-types.ts";
import {
  ActionCardMenu,
  ActionCardMenuTrigger,
  ActionCardQuoteBox,
} from "./ActionCardMenu.tsx";
import {
  resolveAccentPill,
  resolveActionSourceLabel,
  resolveCtaMeta,
  resolveManualBadgeMeta,
  resolvePastDeadlineMeta,
} from "./action-card-meta.ts";
import {
  CheckIcon,
  CreditCardIcon,
  ExternalLinkIcon,
  EyeIcon,
  MapPinIcon,
  MessageCircleIcon,
} from "./Icons.tsx";
import { resolveChildDotVar } from "./SchoolHighlightsStrip.tsx";
import { formatShortDate } from "./week-grouping.ts";

const SOURCE_LABEL: Record<ExtractedAction["source"], string> = {
  prose: "Ugeplan / Besked",
  post: "Aula-opslag",
  photo: "Seddel / PDF",
  calendar: "Aula-kalender",
  timetable: "Skema-sikkerhedsnet",
};

interface ActionCardProps {
  action: ExtractedAction;
  copiedBox: string | null;
  onCheck: (id: string) => void;
  onCopyMobilePay: (box: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenSource?: (action: ExtractedAction) => void;
  onReport?: (
    action: ExtractedAction,
    initialReasonCode?: BetaReportReasonCode,
  ) => void;
  quickFlagged?: boolean;
  onQuickFlag?: (
    action: ExtractedAction,
    reasonCode: "noise" | "wrong_child",
  ) => void;
  defaultMenuOpen?: boolean;
  childColorOrder?: readonly string[];
  embedded?: boolean;
  hideDateInPill?: boolean;
  checked?: boolean;
  onEditManualReminder?: (ruleId: string) => void;
}

export const SWIPE_COMPLETE_MIN_DX = 76;
export const SWIPE_COMPLETE_MAX_ABS_DY = 26;

/** Returns true only when horizontal right swipe passes threshold without vertical drift. */
export function shouldCompleteSwipeRight(dx: number, dy: number): boolean {
  return (
    Number.isFinite(dx) &&
    Number.isFinite(dy) &&
    dx >= SWIPE_COMPLETE_MIN_DX &&
    Math.abs(dy) <= SWIPE_COMPLETE_MAX_ABS_DY
  );
}

/** Computes gentle capped visual translateX feedback during active right drag. */
export function computeSwipeOffsetPx(dx: number): number {
  if (!Number.isFinite(dx) || dx <= 8) return 0;
  return Math.min(64, Math.round((dx - 8) * 0.6));
}

export function ActionCard({
  action,
  copiedBox,
  onCheck,
  onCopyMobilePay,
  onOpenUrl,
  onOpenSource,
  onReport,
  quickFlagged,
  onQuickFlag,
  defaultMenuOpen = false,
  childColorOrder,
  embedded = false,
  hideDateInPill = false,
  checked = false,
  onEditManualReminder,
}: ActionCardProps) {
  const [showQuote, setShowQuote] = useState(false);
  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen);
  const [dragX, setDragX] = useState(0);
  const swipeRef = useRef({
    active: false,
    disarmed: false,
    startX: 0,
    startY: 0,
    lastX: 0,
    lastY: 0,
  });
  const suppressClickUntilRef = useRef(0);
  const completionKind = resolveMilestoneCompletionKind(action);
  const eventDate = getMilestoneEventDate(action);
  const dateTag = formatShortDate(eventDate);
  const deadlineTag = formatShortDate(action.deadline);
  const overdueTag = !checked
    ? formatShortDate(getOverdueDeadlineIso(action))
    : null;
  const pastDeadline = overdueTag
    ? resolvePastDeadlineMeta(action, overdueTag)
    : null;
  const hasEarlyDeadline = Boolean(
    action.deadline && eventDate && action.deadline < eventDate && deadlineTag,
  );
  const cta = resolveCtaMeta(action, completionKind, hasEarlyDeadline);
  const accentPill = resolveAccentPill(
    action,
    dateTag,
    deadlineTag,
    hideDateInPill,
  );
  const manualBadge = resolveManualBadgeMeta(action);
  const childDot = resolveChildDotVar(action.child, childColorOrder);
  const eventNote =
    hasEarlyDeadline && dateTag
      ? action.timePlace
        ? `Afholdes ${dateTag} · ${action.timePlace}`
        : `Afholdes ${dateTag}`
      : action.timePlace;
  const canTapContent = Boolean(onOpenSource || action.quote);

  const resetSwipe = () => {
    swipeRef.current.active = false;
    swipeRef.current.disarmed = false;
    setDragX(0);
  };

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches && e.touches.length !== 1) return resetSwipe();
    const t = e.touches?.[0] ?? e.changedTouches?.[0];
    if (!t) return resetSwipe();
    swipeRef.current = {
      active: true,
      disarmed: false,
      startX: t.clientX,
      startY: t.clientY,
      lastX: t.clientX,
      lastY: t.clientY,
    };
    setDragX(0);
  };

  const handleTouchMove = (e: TouchEvent) => {
    const g = swipeRef.current;
    if (!g.active || g.disarmed) return;
    if (e.touches && e.touches.length !== 1) return resetSwipe();
    const t = e.touches?.[0] ?? e.changedTouches?.[0];
    if (!t) return;
    g.lastX = t.clientX;
    g.lastY = t.clientY;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;
    if (Math.abs(dy) > SWIPE_COMPLETE_MAX_ABS_DY || dx < -18) {
      g.disarmed = true;
      setDragX(0);
      return;
    }
    setDragX(computeSwipeOffsetPx(dx));
  };

  const handleTouchEnd = (e: TouchEvent) => {
    const g = swipeRef.current;
    const t = e.changedTouches?.[0] ?? e.touches?.[0];
    const dx = (t ? t.clientX : g.lastX) - g.startX;
    const dy = (t ? t.clientY : g.lastY) - g.startY;
    const complete =
      g.active && !g.disarmed && shouldCompleteSwipeRight(dx, dy);
    resetSwipe();
    if (complete) {
      suppressClickUntilRef.current = Date.now() + 300;
      onCheck(action.id);
    }
  };

  const mainContent = (
    <>
      <h3 class="mt-1.5 break-words text-[16px] font-bold leading-[1.25] tracking-[-0.01em] text-ink tnum">
        {formatMilestoneShortTitle(action)}
      </h3>
      {eventNote && (
        <p class="mt-0.5 flex items-center gap-1 text-[13.5px] leading-[1.35] text-ink-muted tnum">
          {action.timePlace && (
            <MapPinIcon class="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
          )}
          <span class="min-w-0 break-words">{eventNote}</span>
        </p>
      )}
    </>
  );

  const cardSurface = embedded
    ? "bg-card px-3.5 py-2.5 text-ink"
    : "paper-card rounded-[20px] border border-hairline bg-card p-3.5 text-ink";

  return (
    <div
      class={
        embedded
          ? "relative overflow-hidden"
          : "relative overflow-hidden rounded-[20px]"
      }
    >
      {dragX > 0 && (
        <div
          aria-hidden="true"
          data-testid="swipe-complete-bg"
          class="absolute inset-0 flex items-center bg-pine px-4 text-sm font-semibold text-pine-ink"
        >
          <span>{`✓ ${cta.label}`}</span>
        </div>
      )}
      <article
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onTouchCancel={resetSwipe}
        style={dragX > 0 ? { transform: `translateX(${dragX}px)` } : undefined}
        class={`relative ${cardSurface} ${
          dragX > 0
            ? "transition-none"
            : "transition-transform duration-150 ease-out"
        }`}
      >
        <div class="flex items-start justify-between gap-2.5">
          <div class="min-w-0 flex-1">
            <div class="flex flex-wrap items-center gap-1.5">
              {embedded ? (
                <span class="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-muted">
                  <span
                    class="h-[6.5px] w-[6.5px] shrink-0 rounded-full"
                    style={{ backgroundColor: childDot }}
                  />
                  <span>{action.child?.trim() || "Fælles"}</span>
                </span>
              ) : (
                <span class="inline-flex items-center gap-[5px] rounded-[7px] bg-tinted px-2 py-[2.5px] text-xs font-semibold text-ink">
                  <span
                    class="h-[6px] w-[6px] shrink-0 rounded-full"
                    style={{ backgroundColor: childDot }}
                  />
                  <span>{action.child?.trim() || "Fælles"}</span>
                </span>
              )}
              {manualBadge && (
                <span class={manualBadge.pillClass}>{manualBadge.label}</span>
              )}
              {accentPill && (
                <span
                  class={`inline-flex items-center rounded-[7px] px-2 py-[2.5px] text-xs font-semibold tnum ${accentPill.toneClass}`}
                >
                  {accentPill.label}
                </span>
              )}
              {pastDeadline && (
                <span class="inline-flex items-center gap-1 rounded-[7px] bg-ochre-tint px-2 py-[2.5px] text-xs font-semibold text-ochre-ink tnum">
                  <span>{pastDeadline.pillLabel}</span>
                  <button
                    type="button"
                    onClick={() =>
                      onCheck(`${action.id}${DEADLINE_MILESTONE_SUFFIX}`)
                    }
                    class="rounded bg-card/80 px-1.5 py-0.5 text-[11px] font-bold text-ink underline-offset-2 hover:bg-card"
                  >
                    {pastDeadline.ackLabel}
                  </button>
                </span>
              )}
              <ActionCardMenuTrigger
                open={menuOpen}
                onToggle={() => setMenuOpen((v) => !v)}
              />
            </div>

            {canTapContent ? (
              <button
                type="button"
                onClick={() => {
                  if (Date.now() < suppressClickUntilRef.current) return;
                  if (onOpenSource) onOpenSource(action);
                  else setShowQuote((v) => !v);
                }}
                aria-expanded={onOpenSource ? undefined : showQuote}
                aria-haspopup={onOpenSource ? "dialog" : undefined}
                class="block w-full rounded-xl text-left transition hover:opacity-85 active:scale-[0.99]"
              >
                {mainContent}
              </button>
            ) : (
              mainContent
            )}
          </div>

          <button
            type="button"
            onClick={() => onCheck(action.id)}
            class={`inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 self-center rounded-[13px] px-3.5 text-[13.5px] font-semibold transition active:scale-95 ${cta.buttonClass}`}
          >
            <span>{cta.label}</span>
            {completionKind === "set" ? (
              <EyeIcon class="h-[15px] w-[15px] shrink-0" />
            ) : (
              <CheckIcon class="h-[15px] w-[15px] shrink-0" />
            )}
          </button>
        </div>

        {(action.mobilePayBox || action.smsRsvpHref || action.url) && (
          <div class="mt-2.5 flex flex-wrap items-center gap-2">
            {action.mobilePayBox && (
              <button
                type="button"
                onClick={() => onCopyMobilePay(action.mobilePayBox ?? "")}
                class="inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] bg-ochre-tint px-3 py-1 text-left text-[13px] font-semibold text-ochre-ink transition active:scale-95 tnum"
              >
                {copiedBox === action.mobilePayBox ? (
                  <>
                    <span>Kopieret - husk at trykke Udført efter betaling</span>
                    <CheckIcon class="h-3.5 w-3.5 shrink-0" />
                  </>
                ) : (
                  <>
                    <CreditCardIcon class="h-3.5 w-3.5 shrink-0" />
                    <span>
                      MobilePay {action.mobilePayBox}
                      {action.amountDkk ? ` (${action.amountDkk} kr.)` : ""}
                    </span>
                  </>
                )}
              </button>
            )}
            {action.smsRsvpHref && action.rsvpPhone && (
              <button
                type="button"
                onClick={() => onOpenUrl(action.smsRsvpHref ?? "")}
                class="inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] bg-ok-tint px-3 text-[13px] font-semibold text-ok-ink transition active:scale-95 tnum"
              >
                <MessageCircleIcon class="h-3.5 w-3.5 shrink-0" />
                <span>Åbn SMS-svar ({action.rsvpPhone})</span>
              </button>
            )}
            {action.url && (
              <button
                type="button"
                onClick={() => onOpenUrl(action.url ?? "")}
                class="inline-flex min-h-[36px] items-center gap-1.5 rounded-[10px] border border-hairline bg-tinted px-3 text-[13px] font-semibold text-ink transition active:scale-95"
              >
                <span>Åbn link</span>
                <ExternalLinkIcon class="h-3.5 w-3.5 shrink-0" />
              </button>
            )}
          </div>
        )}

        {menuOpen && (
          <ActionCardMenu
            action={action}
            sourceLabel={resolveActionSourceLabel(action, SOURCE_LABEL)}
            showQuote={showQuote}
            quickFlagged={quickFlagged}
            onToggleQuote={() => setShowQuote((v) => !v)}
            onOpenSource={onOpenSource}
            onReport={onReport}
            onQuickFlag={onQuickFlag}
            onEditManualReminder={onEditManualReminder}
          />
        )}

        {showQuote && (
          <ActionCardQuoteBox action={action} onOpenSource={onOpenSource} />
        )}
      </article>
    </div>
  );
}
