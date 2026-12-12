import {
  formatDanishTimestamp,
  normalizeSourceBodyText,
  SOURCE_KIND_BADGE,
  type SourceMessageView,
} from "../aula/source-message-lookup.ts";
import { XIcon } from "./Icons.tsx";

const KIND_STYLE: Record<SourceMessageView["kind"], string> = {
  thread: "border border-brand-border bg-brand-tint text-brand-tint-ink",
  post: "border border-pine-border bg-pine-soft text-pine-soft-ink",
  ugeplan: "bg-ok-tint text-ok-ink",
  menu_note: "border border-ochre-border bg-ochre-tint text-ochre-ink",
};

/** Builds clean sender, institution, and timestamp metadata parts for a source view. */
export function buildSourceHeaderMetaParts(
  source: SourceMessageView,
): string[] {
  const formattedTime = formatDanishTimestamp(source.publishedAt);
  const normalizedSender =
    normalizeSourceBodyText(source.senderOrAuthor) || source.senderOrAuthor;
  const normalizedInst = source.institution
    ? normalizeSourceBodyText(source.institution)
    : "";
  return [
    normalizedSender,
    normalizedInst && !normalizedSender.includes(normalizedInst)
      ? normalizedInst
      : "",
    formattedTime ?? "",
  ].filter(Boolean);
}

export interface SourceMessageHeaderProps {
  source: SourceMessageView;
  normalizedTitle: string;
  activeSensitive403: boolean;
  onClose: () => void;
}

/** Renders the badges, title, sender metadata, and close button for SourceMessageModal. */
export function SourceMessageHeader({
  source,
  normalizedTitle,
  activeSensitive403,
  onClose,
}: SourceMessageHeaderProps) {
  const badge = SOURCE_KIND_BADGE[source.kind];
  const metaParts = buildSourceHeaderMetaParts(source);

  return (
    <div class="flex items-start justify-between gap-2">
      <div class="min-w-0 flex-1 space-y-2 text-left">
        <div class="flex flex-wrap items-start gap-2">
          <span
            class={`rounded-md px-2.5 py-0.5 text-xs font-semibold ${KIND_STYLE[source.kind]}`}
          >
            {badge.label}
          </span>
          <span class="rounded-md bg-pine-soft px-2.5 py-0.5 text-xs font-semibold text-pine-soft-ink">
            {source.childName ?? "Fælles"}
          </span>
          {source.cohortBadges.map((cohort) => (
            <span
              key={cohort}
              class="rounded-md border border-hairline bg-tinted px-2.5 py-0.5 text-xs font-semibold text-ink-muted"
            >
              {cohort}
            </span>
          ))}
          {activeSensitive403 && (
            <span class="rounded-md border border-ochre-border bg-ochre-tint px-2.5 py-0.5 text-xs font-semibold text-ochre-ink">
              Følsom besked
            </span>
          )}
        </div>
        <h2 class="break-words text-left font-display text-lg font-semibold leading-snug tracking-normal text-ink">
          {normalizedTitle}
        </h2>
        <div class="flex flex-wrap items-start gap-2 text-left text-sm leading-snug tracking-normal text-ink-muted">
          {metaParts.map((part, idx) => (
            <span
              key={part}
              class={`min-w-0 break-words ${idx === 0 ? "font-medium text-ink" : "tnum text-ink-subtle"}`}
            >
              {idx > 0 ? `· ${part}` : part}
            </span>
          ))}
        </div>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Luk"
        class="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-hairline bg-tinted text-ink-muted"
      >
        <XIcon class="h-4 w-4" />
      </button>
    </div>
  );
}
