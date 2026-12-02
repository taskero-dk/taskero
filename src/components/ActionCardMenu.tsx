import type { ExtractedAction } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import { shareActionWithParent } from "../aula/share-summary.ts";
import type { BetaReportReasonCode } from "../aula/telemetry-types.ts";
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
      class="ml-auto inline-flex h-[22px] w-7 shrink-0 items-center justify-center rounded-md text-ink-subtle transition hover:bg-tinted hover:text-ink active:scale-95"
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
}

export function ActionCardMenu(p: ActionCardMenuProps) {
  const { action, showQuote, onOpenSource, onReport, onQuickFlag } = p;
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pill =
    "inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-hairline bg-card px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:bg-tinted active:scale-95";
  const QuoteIcon = showQuote ? ChevronUpIcon : ChevronDownIcon;

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleShare() {
    const res = await shareActionWithParent(action);
    if (!res.ok) return;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    setShareFeedback(
      res.method === "clipboard" ? "Kopieret til udklipsholder ✓" : "Delt ✓",
    );
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setShareFeedback(null);
    }, 2200);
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
              class="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-pine-border bg-pine-soft px-2.5 py-1 text-[11px] font-semibold text-pine-soft-ink transition active:scale-95"
            >
              <span>Vis hele kildebeskeden</span>
              <ChevronRightIcon class="h-3.5 w-3.5 shrink-0" />
            </button>
          )}
          <button type="button" onClick={p.onToggleQuote} class={pill}>
            <span>
              {showQuote ? "Skjul ordret citat" : "Vis ordret kildecitat"}
            </span>
            <QuoteIcon class="h-3.5 w-3.5 shrink-0" />
          </button>
          <button
            type="button"
            onClick={() => void handleShare()}
            class={
              shareFeedback
                ? "inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-pine-border bg-pine-soft px-2.5 py-1 text-[11px] font-semibold text-pine-soft-ink transition active:scale-95"
                : pill
            }
          >
            {shareFeedback ? (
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
            <span>{shareFeedback ?? "Del med medforælder"}</span>
          </button>
        </div>
      </div>
      {(onQuickFlag || onReport) && (
        <div class="flex flex-wrap items-center gap-1.5 border-t border-hairline pt-2">
          {onQuickFlag && (
            <button
              type="button"
              onClick={() => onQuickFlag(action, "noise")}
              class="inline-flex min-h-[30px] items-center rounded-lg border border-clay-border bg-clay-tint px-2.5 py-1 text-[11px] font-semibold text-clay-ink transition active:scale-95"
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
                class="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-ochre-border bg-ochre-tint px-2.5 py-1 text-[11px] font-semibold text-ochre-ink transition active:scale-95"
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
