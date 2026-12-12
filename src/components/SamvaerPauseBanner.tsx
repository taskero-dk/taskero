import {
  formatIsoWeekParityLabel,
  formatScheduleLabel,
  type PausedChildInfo,
} from "../aula/samvaer-schedule.ts";

interface SamvaerPauseBannerProps {
  focusIso: string;
  pausedChildren: readonly PausedChildInfo[];
  hiddenActionCount: number;
  showAnyway: boolean;
  onToggleShowAnyway: () => void;
}

function formatChildList(items: readonly PausedChildInfo[]): string {
  const names = items.map((c) => c.firstName);
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} og ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} og ${names[names.length - 1]}`;
}

/** Subtle non-destructive banner on Overblik when one or more children are in an off-week. */
export function SamvaerPauseBanner({
  focusIso,
  pausedChildren,
  hiddenActionCount,
  showAnyway,
  onToggleShowAnyway,
}: SamvaerPauseBannerProps) {
  if (pausedChildren.length === 0) return null;
  const weekLabel = formatIsoWeekParityLabel(focusIso);
  const namesText = formatChildList(pausedChildren);
  const singleSched =
    pausedChildren.length === 1 && pausedChildren[0]
      ? formatScheduleLabel(pausedChildren[0].schedule).toLowerCase()
      : null;

  return (
    <section
      aria-label="Samværspause"
      class="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-hairline bg-tinted px-3.5 py-2.5 text-xs text-ink"
    >
      <div class="min-w-0 flex-1 space-y-0.5">
        <p class="tnum text-[11px] font-semibold tracking-[0.02em] text-ink-muted">
          Samværspause · {weekLabel}
        </p>
        <p class="leading-snug text-ink-muted">
          {showAnyway
            ? `Viser opgaver for ${namesText} trods pauseuge.`
            : singleSched
              ? `${namesText} er sat til ${singleSched}${hiddenActionCount > 0 ? ` (${hiddenActionCount} skjult)` : ""}.`
              : `Pauseuge for ${namesText}${hiddenActionCount > 0 ? ` (${hiddenActionCount} skjult)` : ""}.`}
        </p>
      </div>
      <button
        type="button"
        onClick={onToggleShowAnyway}
        class="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl border border-hairline bg-card px-3.5 py-2 text-xs font-semibold text-ink transition active:scale-95"
      >
        {showAnyway ? "Skjul pauseuge" : "Vis alligevel"}
      </button>
    </section>
  );
}
