import { useState } from "preact/hooks";
import {
  formatAttachmentLabel,
  type SourceMessageKind,
} from "../aula/source-message-types.ts";
import { buildSourceSegmentHighlight } from "../aula/source-segment-highlight.ts";
import type { AulaAttachment } from "../types.ts";

export const SOURCE_HIGHLIGHT_MARK_CLASS =
  "rounded bg-ochre-tint px-1 py-0.5 font-semibold text-ink underline decoration-ochre decoration-2 underline-offset-2";

/** Renders text with a single highlighted <mark> span when [start, end) is valid. */
export function HighlightSpan({
  text,
  start,
  end,
}: {
  text: string;
  start: number;
  end: number;
}) {
  if (start < 0 || end <= start || start >= text.length) return <>{text}</>;
  const safeEnd = Math.min(end, text.length);
  return (
    <>
      {text.slice(0, start)}
      <mark data-source-highlight="true" class={SOURCE_HIGHLIGHT_MARK_CLASS}>
        {text.slice(start, safeEnd)}
      </mark>
      {text.slice(safeEnd)}
    </>
  );
}

/** Matches focus context inside arbitrary text (e.g. OCR notes or Aula cards) and marks it. */
export function HighlightedText(p: {
  text: string;
  focusQuote?: string;
  focusTitle?: string;
  focusDate?: string | null;
  truncateAt?: number;
}) {
  const { text, focusQuote, focusTitle, focusDate, truncateAt } = p;
  const clip = (s: string) =>
    truncateAt && s.length > truncateAt ? `${s.slice(0, truncateAt)}…` : s;
  if (!text || (!focusQuote?.trim() && !focusTitle?.trim())) {
    return <>{clip(text)}</>;
  }
  const res = buildSourceSegmentHighlight(text, {
    focusQuote,
    focusTitle,
    focusDate,
  });
  if (res.bodyMatchStart < 0 || res.bodyMatchEnd <= res.bodyMatchStart) {
    return <>{clip(text)}</>;
  }
  const orig = res.bodyText;
  const shown = clip(orig);
  if (truncateAt && res.bodyMatchStart >= truncateAt) return <>{shown}</>;
  const end = truncateAt
    ? Math.min(res.bodyMatchEnd, truncateAt)
    : res.bodyMatchEnd;
  return <HighlightSpan text={shown} start={res.bodyMatchStart} end={end} />;
}

export interface SourceHighlightedBodyProps {
  bodyText: string;
  focusQuote?: string;
  focusTitle?: string;
  focusDate?: string | null;
  sourceKind?: SourceMessageKind;
}

/** Displays focused segment + collapsible full body for long Ugebreve/posts, or full body otherwise. */
export function SourceHighlightedBody(p: SourceHighlightedBodyProps) {
  const { bodyText, focusQuote, focusTitle, focusDate, sourceKind } = p;
  const [fullOpen, setFullOpen] = useState(false);
  const res = buildSourceSegmentHighlight(bodyText, {
    focusQuote,
    focusTitle,
    focusDate,
  });

  if (res.isLongMultiSegment && res.bestSegment) {
    const isPlan =
      sourceKind === "ugeplan" ||
      (!sourceKind &&
        res.segments.some((s) =>
          /^(Mandag|Tirsdag|Onsdag|Torsdag|Fredag|Ugeplan|Ugebrev)/i.test(
            s.heading ?? "",
          ),
        ));
    const summaryLabel = `${isPlan ? "Vis hele ugeplanen" : "Vis hele beskeden"} ${fullOpen ? "▴" : "▾"}`;

    return (
      <div class="space-y-2.5">
        <div
          data-focused-segment="true"
          class="w-full min-w-0 space-y-2 rounded-2xl border border-ochre-border bg-tinted p-4 text-left"
        >
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="rounded-md border border-ochre-border bg-ochre-tint px-2 py-0.5 text-xs font-semibold text-ochre-ink">
              Udvalgt afsnit
            </span>
            {res.bestSegment.heading && (
              <span class="rounded-md border border-hairline bg-card px-2 py-0.5 text-xs font-semibold text-ink">
                {res.bestSegment.heading}
              </span>
            )}
          </div>
          <div class="whitespace-pre-line break-words text-[15.5px] leading-relaxed tracking-normal text-ink">
            <HighlightSpan
              text={res.bestSegment.text}
              start={res.matchStart}
              end={res.matchEnd}
            />
          </div>
        </div>
        <details
          onToggle={(e) =>
            setFullOpen(Boolean((e.currentTarget as HTMLDetailsElement).open))
          }
          class="rounded-2xl border border-hairline bg-card px-3.5 py-2.5 text-left"
        >
          <summary class="cursor-pointer list-none text-sm font-semibold text-ink">
            {summaryLabel}
          </summary>
          <div class="mt-2.5 whitespace-pre-line break-words border-t border-hairline pt-2.5 text-[15px] leading-relaxed tracking-normal text-ink-muted">
            <HighlightSpan
              text={res.bodyText}
              start={res.bodyMatchStart}
              end={res.bodyMatchEnd}
            />
          </div>
        </details>
      </div>
    );
  }

  return (
    <div class="w-full min-w-0 rounded-2xl border border-hairline bg-tinted p-4 text-left text-[15.5px] leading-relaxed tracking-normal whitespace-pre-line break-words text-ink">
      {res.bodyText ? (
        <HighlightSpan
          text={res.bodyText}
          start={res.bodyMatchStart}
          end={res.bodyMatchEnd}
        />
      ) : (
        "Ingen brødtekst i den gemte besked."
      )}
    </div>
  );
}

/** Renders OCR attachment excerpts with matching focus phrase highlighted. */
export function SourceOcrNotes(p: {
  notes: Array<AulaAttachment & { cleanOcr: string }>;
  focusQuote?: string;
  focusTitle?: string;
  focusDate?: string | null;
}) {
  return (
    <>
      {p.notes.map((att) => (
        <div
          key={`ocr-${att.id}`}
          class="w-full min-w-0 rounded-2xl border border-hairline bg-tinted p-3.5 text-left"
        >
          <p class="text-sm font-semibold tracking-normal text-ink">
            OCR-uddrag ({formatAttachmentLabel(att.name)})
          </p>
          <p class="mt-1.5 text-left text-[15px] leading-relaxed tracking-normal whitespace-pre-line break-words text-ink">
            <HighlightedText
              text={att.cleanOcr}
              focusQuote={p.focusQuote}
              focusTitle={p.focusTitle}
              focusDate={p.focusDate}
            />
          </p>
        </div>
      ))}
    </>
  );
}
