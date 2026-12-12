import type { ExtractedAction } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import { unwrapBaseAction } from "../aula/action-milestones.ts";
import { shareActionWithParent } from "../aula/share-summary.ts";
import type { BetaReportReasonCode } from "../aula/telemetry-types.ts";
import {
  isManualReminderAction,
  parseManualOccurrenceId,
} from "../manual/manual-reminders-types.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronUpIcon,
  FlagIcon,
} from "./Icons.tsx";

export function ActionCardMenuTrigger(p: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-label="Flere handlinger"
      aria-expanded={p.open}
      onClick={p.onToggle}
      class="ml-auto inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-ink-subtle transition hover:bg-tinted hover:text-ink active:scale-95"
    >
      <svg
        viewBox="0 0 24 24"
        fill="currentColor"
        aria-hidden="true"
        class="h-4 w-4"
      >
        <circle cx="5" cy="12" r="1.7" />
        <circle cx="12" cy="12" r="1.7" />
        <circle cx="19" cy="12" r="1.7" />
      </svg>
    </button>
  );
}

interface ActionCardMenuProps {
  action: ExtractedAction;
  sourceLabel: string;
  showQuote: boolean;
  quickFlagged?: boolean;
  onToggleQuote: () => void;
  onOpenSource?: (action: ExtractedAction) => void;
  onReport?: (a: ExtractedAction, code?: BetaReportReasonCode) => void;
  onQuickFlag?: (a: ExtractedAction, code: "noise" | "wrong_child") => void;
  onEditManualReminder?: (ruleId: string) => void;
}

export function ActionCardMenu(p: ActionCardMenuProps) {
  const {
    action,
    showQuote,
    onOpenSource,
    onReport,
    onQuickFlag,
    onEditManualReminder,
  } = p;
  const isManual = isManualReminderAction(action);
  const manualRuleId = isManual
    ? (parseManualOccurrenceId(action.id)?.ruleId ?? null)
    : null;
  const [shareFeedback, setShareFeedback] = useState<{
    text: string;
    isError?: boolean;
  } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pill =
    "inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-tinted active:scale-95";
  const QuoteIcon = showQuote ? ChevronUpIcon : ChevronDownIcon;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleShare() {
    const res = await shareActionWithParent(unwrapBaseAction(action));
    if (!res.ok && res.cancelled) return;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    setShareFeedback(
      res.ok
        ? {
            text:
              res.method === "clipboard"
                ? "Kopieret til udklipsholder ✓"
                : "Delt ✓",
          }
        : {
            text: "Kunne ikke dele - prøv igen",
            isError: true,
          },
    );
    timerRef.current = setTimeout(
      () => {
        timerRef.current = null;
        setShareFeedback(null);
      },
      res.ok ? 2200 : 3200,
    );
  }

  return (
    <div class="mt-2.5 space-y-2 rounded-xl border border-hairline bg-tinted/80 p-2.5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span class="text-[11px] font-medium text-ink-subtle">
          Kilde: {p.sourceLabel}
        </span>
        <div class="flex flex-wrap items-center gap-1.5">
          {onOpenSource && (
            <button
              type="button"
              onClick={() => onOpenSource(action)}
              class="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-pine-border bg-pine-soft px-3 py-1.5 text-xs font-semibold text-pine-soft-ink transition active:scale-95"
            >
              <span>Vis hele kildebeskeden</span>
              <ChevronRightIcon class="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
          {manualRuleId && onEditManualReminder && (
            <button
              type="button"
              onClick={() => onEditManualReminder(manualRuleId)}
              class="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-pine-border bg-pine-soft px-3 py-1.5 text-xs font-semibold text-pine-soft-ink transition active:scale-95"
            >
              <span>Rediger påmindelse</span>
              <ChevronRightIcon class="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
          <button type="button" onClick={p.onToggleQuote} class={pill}>
            <span>
              {isManual
                ? showQuote
                  ? "Skjul note / regel"
                  : "Vis note / regel"
                : showQuote
                  ? "Skjul ordret citat"
                  : "Vis ordret kildecitat"}
            </span>
            <QuoteIcon class="h-3.5 w-3.5 shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => void handleShare()}
            class={
              shareFeedback?.isError
                ? "inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-clay-border bg-clay-tint px-3 py-1.5 text-xs font-semibold text-clay-ink transition active:scale-95"
                : shareFeedback
                  ? "inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-pine-border bg-pine-soft px-3 py-1.5 text-xs font-semibold text-pine-soft-ink transition active:scale-95"
                  : pill
            }
          >
            {shareFeedback && !shareFeedback.isError ? (
              <CheckIcon class="h-3.5 w-3.5 shrink-0" />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                class="h-3.5 w-3.5 shrink-0"
              >
                <circle cx="18" cy="5" r="3" />
                <circle cx="6" cy="12" r="3" />
                <circle cx="18" cy="19" r="3" />
                <path d="m8.59 13.51 6.83 3.98m-.01-10.98-6.82 3.98" />
              </svg>
            )}
            <span>{shareFeedback?.text ?? "Del med medforælder"}</span>
          </button>
        </div>
      </div>
      {shareFeedback?.isError && (
        <p role="alert" class="text-xs font-medium text-clay-ink">
          Kunne ikke dele opgaven - udklipsholder og deling er ikke tilgængelig
          her.
        </p>
      )}
      {!isManual && (onQuickFlag || onReport) && (
        <div class="flex flex-wrap items-center gap-1.5 border-t border-hairline pt-2">
          {onQuickFlag && (
            <button
              type="button"
              onClick={() => onQuickFlag(action, "noise")}
              class="inline-flex min-h-[44px] items-center rounded-lg border border-clay-border bg-clay-tint px-3 py-1.5 text-xs font-semibold text-clay-ink transition active:scale-95"
            >
              Støj
            </button>
          )}
          <button
            type="button"
            disabled={!onReport && p.quickFlagged}
            onClick={() =>
              onReport
                ? onReport(action, "wrong_child")
                : onQuickFlag?.(action, "wrong_child")
            }
            class={pill}
          >
            Forkert barn
          </button>
          {onReport && (
            <>
              <button
                type="button"
                onClick={() => onReport(action, "wrong_date")}
                class={pill}
              >
                Forkert dato
              </button>
              <button
                type="button"
                onClick={() => onReport(action)}
                class="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-ochre-border bg-ochre-tint px-3 py-1.5 text-xs font-semibold text-ochre-ink transition active:scale-95"
              >
                <FlagIcon class="h-3.5 w-3.5 shrink-0" />
                <span>Rapportér</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Renders the expandable source quote panel with an optional full-message link. */
export function ActionCardQuoteBox(p: {
  action: ExtractedAction;
  onOpenSource?: (action: ExtractedAction) => void;
}) {
  const { action, onOpenSource } = p;
  if (!onOpenSource) {
    return (
      <div class="mt-2 rounded-xl border border-hairline bg-tinted p-2.5 text-[13.5px] text-ink-muted">
        <p class="break-words">“{action.quote}”</p>
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => onOpenSource(action)}
      class="mt-2 block w-full space-y-1.5 rounded-xl border border-hairline bg-tinted p-2.5 text-left text-[13.5px] text-ink-muted transition hover:opacity-90 active:scale-[0.99]"
    >
      <p class="break-words">“{action.quote}”</p>
      <span class="inline-flex items-center gap-1 text-xs font-semibold text-pine-soft-ink">
        <span>Vis hele kildebeskeden</span>
        <ChevronRightIcon class="h-3.5 w-3.5 shrink-0" />
      </span>
    </button>
  );
}
