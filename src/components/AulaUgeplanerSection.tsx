import type { UgeplanDocument } from "../types.ts";
import { FlagIcon } from "./Icons.tsx";
import { resolveChildDotVar } from "./SchoolHighlightsStrip.tsx";
import { HighlightedText } from "./SourceHighlightedBody.tsx";

export interface AulaUgeplanerSectionProps {
  planWeek: "denne_uge" | "naeste_uge";
  onSelectPlanWeek: (wk: "denne_uge" | "naeste_uge") => void;
  otherWeek: "denne_uge" | "naeste_uge";
  otherWeekCount: number;
  visiblePlans: UgeplanDocument[];
  childOrder: string[];
  activeUgeFocusKey: string | null;
  highlightQuery?: string;
  setCardRef: (key: string, el: HTMLElement | null) => void;
  onReportUgeplan?: (doc: UgeplanDocument) => void;
}

export function AulaUgeplanerSection({
  planWeek,
  onSelectPlanWeek,
  otherWeek,
  otherWeekCount,
  visiblePlans,
  childOrder,
  activeUgeFocusKey,
  highlightQuery,
  setCardRef,
  onReportUgeplan,
}: AulaUgeplanerSectionProps) {
  return (
    <section class="space-y-3">
      <div class="flex items-center justify-between gap-2">
        <div class="flex gap-1.5">
          {(["denne_uge", "naeste_uge"] as const).map((wk) => (
            <button
              key={wk}
              type="button"
              onClick={() => onSelectPlanWeek(wk)}
              class={`min-h-[44px] rounded-full px-3.5 py-2 text-xs font-semibold transition ${
                planWeek === wk
                  ? "bg-ink text-canvas"
                  : "border border-hairline bg-card text-ink-muted"
              }`}
            >
              {wk === "denne_uge" ? "Denne uge" : "Næste uge"}
            </button>
          ))}
        </div>
        <span class="tnum text-[11px] font-semibold text-ink-subtle">
          {visiblePlans.length} ugeplan
          {visiblePlans.length === 1 ? "" : "er"}
        </span>
      </div>

      {visiblePlans.length === 0 ? (
        <div class="paper-card space-y-2.5 rounded-[20px] border border-hairline bg-card p-4 text-xs text-ink-muted">
          <p>Ingen ugeplan fundet for denne periode endnu.</p>
          {otherWeekCount > 0 && (
            <button
              type="button"
              onClick={() => onSelectPlanWeek(otherWeek)}
              class="min-h-[44px] rounded-[13px] bg-pine px-3.5 py-2 text-xs font-semibold text-pine-ink"
            >
              {otherWeek === "naeste_uge"
                ? `Se ${otherWeekCount} ugeplan${otherWeekCount === 1 ? "" : "er"} for næste uge`
                : `Se ${otherWeekCount} ugeplan${otherWeekCount === 1 ? "" : "er"} for denne uge`}
            </button>
          )}
        </div>
      ) : (
        visiblePlans.map((doc) => {
          const ugeKey = `uge:${doc.id}`;
          const focused = ugeKey === activeUgeFocusKey;
          const hq = focused ? highlightQuery : undefined;
          const dotColor = resolveChildDotVar(doc.childName, childOrder);
          return (
            <article
              key={doc.id}
              ref={(el) => setCardRef(ugeKey, el)}
              data-focus-key={ugeKey}
              class={`paper-card overflow-hidden rounded-[20px] border bg-card transition ${
                focused
                  ? "border-pine ring-2 ring-pine/20 dark:border-ok dark:ring-ok/25"
                  : "border-hairline"
              }`}
            >
              <div class="flex items-center justify-between gap-2 border-b border-hairline bg-pine px-3.5 py-3 text-pine-ink">
                <h3 class="inline-flex min-w-0 items-center gap-2 font-display text-[15.5px] font-semibold tracking-[-0.012em] text-pine-ink tnum">
                  <span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-card">
                    <span
                      class="h-2 w-2 rounded-full"
                      style={{ backgroundColor: dotColor }}
                    />
                  </span>
                  <span class="truncate">
                    {doc.childName} · {doc.isoWeek}
                  </span>
                </h3>
                <div class="flex shrink-0 items-center gap-1.5">
                  {onReportUgeplan && (
                    <button
                      type="button"
                      onClick={() => onReportUgeplan(doc)}
                      class="inline-flex min-h-[44px] items-center gap-1 rounded-full bg-pine-ink/15 px-3 py-1.5 text-[11px] font-semibold text-pine-ink transition hover:bg-pine-ink/25"
                    >
                      <FlagIcon class="h-3.5 w-3.5 shrink-0" />
                      <span>Rapportér</span>
                    </button>
                  )}
                  <span class="rounded-full bg-pine-ink/15 px-2.5 py-0.5 text-[10.5px] font-semibold text-pine-ink">
                    {doc.provider}
                  </span>
                </div>
              </div>
              <div>
                {doc.sections.map((sec, idx) => (
                  <div
                    key={`${doc.id}-${idx}`}
                    class={`px-3.5 py-3 text-xs ${idx > 0 ? "border-t border-hairline" : ""}`}
                  >
                    {sec.heading && (
                      <p class="font-display text-[13.5px] font-semibold tracking-[-0.01em] text-ink">
                        {sec.heading}
                      </p>
                    )}
                    <p class="mt-1 whitespace-pre-line text-[13px] leading-relaxed text-ink-muted">
                      {hq ? (
                        <HighlightedText text={sec.body} focusQuote={hq} />
                      ) : (
                        sec.body
                      )}
                    </p>
                  </div>
                ))}
              </div>
            </article>
          );
        })
      )}
    </section>
  );
}
