import { parseIsoParts } from "skole-parser";
import type { SchoolDayHighlight } from "../aula/school-highlights.ts";
import { ChevronRightIcon, SparklesIcon } from "./Icons.tsx";

const SHORT_WEEKDAYS = "Søn Man Tir Ons Tor Fre Lør".split(" ");

/** Maps a child name deterministically to one of the four 3B child dot CSS variables. */
export function resolveChildDotVar(
  childName: string | null | undefined,
  order?: readonly string[],
): string {
  const raw = (childName ?? "").trim();
  if (!raw) return "var(--ink-subtle)";
  const lower = (
    raw.split(/\s*(?:&|,|\/|\bog\b)\s*/i)[0]?.trim() || raw
  ).toLowerCase();
  if (order?.length) {
    const idx = order.findIndex((n) => n.trim().toLowerCase() === lower);
    if (idx >= 0) return `var(--child-${(idx % 4) + 1})`;
  }
  if (lower === "emil") return "var(--child-1)";
  if (lower === "freja") return "var(--child-2)";
  let h = 0;
  for (let i = 0; i < lower.length; i += 1)
    h = (h * 31 + lower.charCodeAt(i)) >>> 0;
  return `var(--child-${(h % 4) + 1})`;
}

function formatHighlightDayTag(iso: string): string {
  const p = parseIsoParts(iso);
  if (!p) return iso;
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return `${SHORT_WEEKDAYS[dow] ?? ""} ${p.day}/${p.month}`;
}

export interface SchoolHighlightsStripProps {
  highlights: SchoolDayHighlight[];
  variant: "hero" | "week";
  label?: string;
  isDaycareOnly?: boolean;
  embedded?: boolean;
  showTopDivider?: boolean;
  onOpenHighlight?: (highlight: SchoolDayHighlight) => void;
}

const isUgeplanHighlight = (h: SchoolDayHighlight) =>
  h.source === "ugeplan" || Boolean(h.ugeplanId);

/** Passive school-day highlight pills/rows without checkboxes to avoid checklist fatigue. */
export function SchoolHighlightsStrip({
  highlights,
  variant,
  label,
  isDaycareOnly,
  embedded = false,
  showTopDivider = false,
  onOpenHighlight,
}: SchoolHighlightsStripProps) {
  if (highlights.length === 0) return null;
  const place = isDaycareOnly ? "I institutionen" : "På skolen";
  const heading = label ?? (variant === "hero" ? `${place} i dag` : place);

  if (variant === "hero") {
    return (
      <div class="mt-2.5 space-y-1.5">
        <p class="inline-flex items-center gap-1 text-[11px] font-semibold tracking-[0.01em] text-ink-muted">
          <SparklesIcon class="h-3 w-3 shrink-0 text-pine dark:text-ok" />
          <span>{heading}</span>
        </p>
        <div class="flex flex-wrap gap-1.5">
          {highlights.map((h) => {
            const inner = (
              <>
                {h.child && (
                  <span class="font-semibold text-ink">{h.child}:</span>
                )}
                <span class="truncate">{h.title}</span>
              </>
            );
            return onOpenHighlight ? (
              <button
                key={h.id}
                type="button"
                onClick={() => onOpenHighlight(h)}
                aria-haspopup={isUgeplanHighlight(h) ? "dialog" : undefined}
                class="hero-chip inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-1 text-left text-[11.5px] font-medium text-ink transition hover:opacity-90 active:scale-95"
              >
                {inner}
                <ChevronRightIcon class="h-3 w-3 shrink-0 text-ink-subtle" />
              </button>
            ) : (
              <span
                key={h.id}
                class="hero-chip inline-flex max-w-full items-center gap-1 rounded-full px-2.5 py-0.5 text-[11.5px] font-medium text-ink"
              >
                {inner}
              </span>
            );
          })}
        </div>
      </div>
    );
  }

  const containerClass = embedded
    ? `${showTopDivider ? "border-t border-hairline " : ""}bg-tinted px-3.5 py-2.5`
    : "rounded-[18px] border border-hairline bg-tinted/80 px-3 py-2.5";

  return (
    <div class={containerClass}>
      <p class="inline-flex items-center gap-1.5 font-display text-[12.5px] font-semibold tracking-[-0.012em] text-ink">
        <SparklesIcon class="h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
        <span>{heading}</span>
      </p>
      <ul class="mt-1.5 space-y-1">
        {highlights.map((h) => {
          const inner = embedded ? (
            <>
              <span class="shrink-0 text-[11px] font-semibold text-ink-muted tnum">
                {formatHighlightDayTag(h.date)}
              </span>
              {h.child && (
                <span class="shrink-0 font-semibold text-pine-soft-ink">
                  {h.child}
                </span>
              )}
              <span class="min-w-0 flex-1 break-words font-medium text-ink">
                {h.title}
              </span>
            </>
          ) : (
            <>
              <span class="shrink-0 rounded-md border border-hairline bg-card px-1.5 py-0.5 text-[10.5px] font-semibold text-ink-muted tnum">
                {formatHighlightDayTag(h.date)}
              </span>
              {h.child && (
                <span class="shrink-0 rounded-md bg-pine-soft px-1.5 py-0.5 text-[10.5px] font-semibold text-pine-soft-ink">
                  {h.child}
                </span>
              )}
              <span class="min-w-0 flex-1 break-words font-medium text-ink">
                {h.title}
              </span>
            </>
          );
          return onOpenHighlight ? (
            <li key={h.id}>
              <button
                type="button"
                onClick={() => onOpenHighlight(h)}
                aria-haspopup={isUgeplanHighlight(h) ? "dialog" : undefined}
                class="flex w-full items-center gap-1.5 rounded-lg px-1 py-0.5 text-left text-xs text-ink transition hover:bg-card/70 active:scale-[0.99]"
              >
                {inner}
                <ChevronRightIcon class="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
              </button>
            </li>
          ) : (
            <li
              key={h.id}
              class="flex flex-wrap items-center gap-1.5 text-xs text-ink"
            >
              {inner}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
