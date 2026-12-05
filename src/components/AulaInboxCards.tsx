import { formatDanishTimestamp } from "../aula/source-message-types.ts";
import type { AulaAttachment, AulaPostItem, AulaThreadItem } from "../types.ts";
import {
  CheckIcon,
  ExternalLinkIcon,
  FlagIcon,
  PaperclipIcon,
} from "./Icons.tsx";
import { HighlightedText } from "./SourceHighlightedBody.tsx";

function isInteractiveTarget(target: EventTarget | null): boolean {
  let n = target as {
    tagName?: string;
    closest?: (sel: string) => unknown;
    parentElement?: unknown;
    parentNode?: unknown;
  } | null;
  while (n && typeof n === "object") {
    if (typeof n.closest === "function") return Boolean(n.closest("a, button"));
    if (/^(A|BUTTON)$/i.test(String(n.tagName ?? ""))) return true;
    n = (n.parentElement ?? n.parentNode ?? null) as typeof n;
  }
  return false;
}

function ExpandableInboxBody({
  text,
  expanded,
  highlightQuery,
  onToggle,
}: {
  text: string;
  expanded: boolean;
  highlightQuery?: string;
  onToggle: () => void;
}) {
  const isTruncatable = text.length > 320;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: full-body tap wrapper ignores nested interactive links/buttons
    // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard toggle is provided by the adjacent button inside
    <div
      data-inbox-body={isTruncatable ? "true" : undefined}
      onClick={
        isTruncatable
          ? (e) => {
              if (!isInteractiveTarget(e.target)) onToggle();
            }
          : undefined
      }
      class={isTruncatable ? "mt-2 cursor-pointer" : "mt-2"}
    >
      <p class="whitespace-pre-line break-words text-xs leading-relaxed text-ink-muted">
        {highlightQuery ? (
          <HighlightedText
            text={text}
            focusQuote={highlightQuery}
            truncateAt={expanded || !isTruncatable ? undefined : 320}
          />
        ) : expanded || !isTruncatable ? (
          text
        ) : (
          `${text.slice(0, 320)}…`
        )}
      </p>
      {isTruncatable && (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          class="mt-1 text-[11px] font-semibold text-pine underline-offset-2 hover:underline dark:text-ok"
        >
          {expanded ? "Vis mindre" : "Læs mere"}
        </button>
      )}
    </div>
  );
}

function CardHeaderActions({
  onReport,
  onMarkSeen,
  isSeen,
}: {
  onReport?: () => void;
  onMarkSeen: () => void;
  isSeen?: boolean;
}) {
  return (
    <div class="flex shrink-0 items-center gap-1">
      {onReport && (
        <button
          type="button"
          onClick={onReport}
          class="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-clay-border bg-clay-tint px-2 py-1 text-[11px] font-semibold text-clay-ink"
        >
          <FlagIcon class="h-3.5 w-3.5 shrink-0" />
          <span>Rapportér</span>
        </button>
      )}
      {isSeen ? (
        <span class="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-pine-border bg-pine-soft px-2.5 py-1 text-[11px] font-semibold text-pine-soft-ink">
          <span>Set</span>
          <CheckIcon class="h-3.5 w-3.5 shrink-0" />
        </span>
      ) : (
        <button
          type="button"
          onClick={onMarkSeen}
          class="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-hairline bg-tinted px-2.5 py-1 text-[11px] font-semibold text-ink"
        >
          <span>Set</span>
          <CheckIcon class="h-3.5 w-3.5 shrink-0" />
        </button>
      )}
    </div>
  );
}

function cardClass(focused: boolean): string {
  return `paper-card rounded-[20px] border bg-card p-3.5 transition ${
    focused
      ? "border-pine ring-2 ring-pine/20 dark:border-ok dark:ring-ok/25"
      : "border-hairline"
  }`;
}

function AttachmentScanPills({
  attachments,
  childName,
  scanningId,
  onScanAtt,
  googleDocLinks = [],
  onOpenUrl,
}: {
  attachments: AulaAttachment[];
  childName?: string;
  scanningId?: string | null;
  onScanAtt?: (att: AulaAttachment, child?: string) => void;
  googleDocLinks?: string[];
  onOpenUrl?: (url: string) => void;
}) {
  if (attachments.length === 0 && googleDocLinks.length === 0) return null;
  return (
    <div class="mt-2.5 flex flex-wrap gap-1.5">
      {attachments.map((att) => (
        <button
          key={att.id}
          type="button"
          disabled={scanningId === att.id}
          onClick={() => onScanAtt?.(att, childName)}
          class="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-hairline bg-tinted px-2.5 py-1 text-[11px] font-semibold text-ink"
        >
          <PaperclipIcon class="h-4 w-4 shrink-0" />
          <span>
            {scanningId === att.id
              ? "Scanner lokalt…"
              : `Scan ${att.name.slice(0, 24)}`}
          </span>
        </button>
      ))}
      {googleDocLinks.map((link) => (
        <button
          key={link}
          type="button"
          onClick={() => onOpenUrl?.(link)}
          class="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-pine-border bg-pine-soft px-2.5 py-1 text-[11px] font-semibold text-pine-soft-ink"
        >
          <span>Åbn Google Doc</span>
          <ExternalLinkIcon class="h-3.5 w-3.5 shrink-0" />
        </button>
      ))}
    </div>
  );
}

export function InboxThreadCard({
  th,
  focused,
  expanded,
  isSeen,
  highlightQuery,
  scanningId,
  setCardRef,
  onToggleExpand,
  onMarkSeen,
  onReport,
  onScanAtt,
}: {
  th: AulaThreadItem;
  focused: boolean;
  expanded: boolean;
  isSeen?: boolean;
  highlightQuery?: string;
  scanningId?: string | null;
  setCardRef: (el: HTMLElement | null) => void;
  onToggleExpand: () => void;
  onMarkSeen: () => void;
  onReport?: () => void;
  onScanAtt?: (att: AulaAttachment, child?: string) => void;
}) {
  const timeLabel = formatDanishTimestamp(th.publishedAt);
  return (
    <article
      ref={setCardRef}
      data-focus-key={`th:${th.threadId}`}
      class={cardClass(focused)}
    >
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="rounded-md bg-brand-tint px-2 py-0.5 text-[10px] font-semibold text-brand-tint-ink">
              Besked
            </span>
            <span class="rounded-md bg-tinted px-2 py-0.5 text-[10px] font-semibold text-ink">
              {th.childName ?? "Fælles"}
            </span>
            <span
              class={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                th.actionable
                  ? "bg-clay-tint text-clay-ink"
                  : "bg-tinted text-ink-muted"
              }`}
            >
              {th.takeaway}
            </span>
          </div>
          <h4 class="break-words font-display text-base font-semibold leading-snug tracking-[-0.012em] text-ink">
            {th.subject}
          </h4>
          <p class="tnum text-[11px] text-ink-subtle">
            Fra {th.sender}
            {timeLabel ? ` · ${timeLabel}` : ""}
          </p>
        </div>
        <CardHeaderActions
          onReport={onReport}
          onMarkSeen={onMarkSeen}
          isSeen={isSeen}
        />
      </div>
      <ExpandableInboxBody
        text={th.bodyText}
        expanded={expanded}
        highlightQuery={highlightQuery}
        onToggle={onToggleExpand}
      />
      <AttachmentScanPills
        attachments={th.attachments}
        childName={th.childName}
        scanningId={scanningId}
        onScanAtt={onScanAtt}
      />
    </article>
  );
}

export function InboxPostCard({
  post,
  focused,
  expanded,
  isSeen,
  highlightQuery,
  scanningId,
  setCardRef,
  onToggleExpand,
  onMarkSeen,
  onReport,
  onScanAtt,
  onOpenUrl,
}: {
  post: AulaPostItem;
  focused: boolean;
  expanded: boolean;
  isSeen?: boolean;
  highlightQuery?: string;
  scanningId: string | null;
  setCardRef: (el: HTMLElement | null) => void;
  onToggleExpand: () => void;
  onMarkSeen: () => void;
  onReport?: () => void;
  onScanAtt: (att: AulaAttachment, child?: string) => void;
  onOpenUrl: (url: string) => void;
}) {
  const timeLabel = formatDanishTimestamp(post.publishedAt);
  return (
    <article
      ref={setCardRef}
      data-focus-key={`post:${post.postId}`}
      class={cardClass(focused)}
    >
      <div class="flex items-start justify-between gap-2">
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex flex-wrap items-center gap-1.5">
            <span class="rounded-md bg-pine-soft px-2 py-0.5 text-[10px] font-semibold text-pine-soft-ink">
              Opslag
            </span>
            <span class="rounded-md bg-tinted px-2 py-0.5 text-[10px] font-semibold text-ink">
              {post.childName ?? "Fælles"}
            </span>
            <span
              class={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                post.actionable
                  ? "bg-clay-tint text-clay-ink"
                  : "bg-tinted text-ink-muted"
              }`}
            >
              {post.takeaway}
            </span>
          </div>
          <h4 class="break-words font-display text-base font-semibold leading-snug tracking-[-0.012em] text-ink">
            {post.title}
          </h4>
          <p class="tnum text-[11px] text-ink-subtle">
            {post.author}
            {post.institution ? ` · ${post.institution}` : ""}
            {timeLabel ? ` · ${timeLabel}` : ""}
          </p>
        </div>
        <CardHeaderActions
          onReport={onReport}
          onMarkSeen={onMarkSeen}
          isSeen={isSeen}
        />
      </div>
      <ExpandableInboxBody
        text={post.bodyText}
        expanded={expanded}
        highlightQuery={highlightQuery}
        onToggle={onToggleExpand}
      />
      <AttachmentScanPills
        attachments={post.attachments}
        childName={post.childName}
        scanningId={scanningId}
        onScanAtt={onScanAtt}
        googleDocLinks={post.googleDocLinks}
        onOpenUrl={onOpenUrl}
      />
    </article>
  );
}
