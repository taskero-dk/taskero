import {
  type LocalSearchHit,
  type LocalSearchHitKind,
  type LocalSearchState,
  toSourceLookup,
} from "../aula/local-search.ts";
import { resolveActionSource } from "../aula/source-message-lookup.ts";
import {
  type AulaFocusRequest,
  buildPostView,
  buildThreadView,
  buildUgeplanView,
  type SourceMessageView,
} from "../aula/source-message-types.ts";
import { ChevronRightIcon } from "./Icons.tsx";

export const SEARCH_BADGE_CLS: Record<LocalSearchHitKind, string> = {
  thread: "bg-brand-tint text-brand-tint-ink",
  post: "bg-pine-soft text-pine-soft-ink",
  ugeplan: "bg-ok-tint text-ok-ink",
  action: "bg-ochre-tint text-ochre-ink",
};

/** Resolves a hit's SourceMessageView (enriched with search highlightQuery) and focus jump. */
export function resolveHitSourceAndFocus(
  state: LocalSearchState,
  hit: LocalSearchHit,
  child: string,
  seq: number,
  highlightQuery?: string,
): { src: SourceMessageView | null; focus: AulaFocusRequest | null } {
  const lk = toSourceLookup(state);
  const { children: ch, attachmentTextCache: c } = lk;
  const { sourceKind: sk, sourceId: sid, action } = hit;
  let src: SourceMessageView | null = null;
  if (sk === "thread") {
    const th = lk.threads.find((t) => t.threadId === sid);
    if (th) src = buildThreadView(th, ch, "id", child, undefined, c);
  } else if (sk === "post") {
    const po = lk.posts.find((x) => x.postId === sid);
    if (po) src = buildPostView(po, ch, "id", child, c);
  } else if (sk === "ugeplan") {
    const ug = lk.ugeplaner.find((u) => u.id === sid);
    if (ug) src = buildUgeplanView(ug, ch, "id", child);
  } else if (action) src = resolveActionSource(lk, action, child);

  const hq = highlightQuery?.trim() || undefined;
  if (src && hq) {
    const ocrJoined = src.attachments.map((a) => a.ocrText ?? "").join("\n");
    const hay = `${src.title}\n${src.bodyText}\n${ocrJoined}`.toLowerCase();
    const bestQuote =
      !src.focusQuote || hay.includes(hq.toLowerCase()) ? hq : src.focusQuote;
    src = {
      ...src,
      focusQuote: bestQuote,
      focusTitle: src.focusTitle ?? hit.title,
      aulaTarget: src.aulaTarget
        ? { ...src.aulaTarget, highlightQuery: bestQuote }
        : null,
    };
  }

  const b = src?.aulaTarget;
  const inb = b?.subTab === "indbakke";
  return {
    src,
    focus: b
      ? {
          ...b,
          includeAllInInbox: inb,
          includeSharedInInbox: inb,
          ...(hq ? { highlightQuery: b.highlightQuery ?? hq } : {}),
          seq,
        }
      : null,
  };
}

/** Single search result row in AulaLocalSearchBar. */
export function SearchHitRow({
  hit,
  onSelect,
}: {
  hit: LocalSearchHit;
  onSelect: (hit: LocalSearchHit) => void;
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onSelect(hit)}
        class="flex w-full items-center justify-between gap-2.5 rounded-xl border border-hairline bg-tinted/70 px-3 py-2 text-left transition hover:bg-tinted active:scale-[0.99]"
      >
        <div class="min-w-0 flex-1 space-y-0.5">
          <div class="flex flex-wrap items-center gap-1.5">
            <span
              class={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${SEARCH_BADGE_CLS[hit.kind]}`}
            >
              {hit.kindLabel}
            </span>
            {hit.child && (
              <span class="rounded-md border border-hairline bg-card px-1.5 py-0.5 text-[10px] font-semibold text-ink">
                {hit.child}
              </span>
            )}
            {hit.dateLabel && (
              <span class="tnum text-[10px] font-medium text-ink-subtle">
                {hit.dateLabel}
              </span>
            )}
          </div>
          <p class="line-clamp-1 text-[13px] font-semibold leading-snug text-ink">
            {hit.title}
          </p>
          {hit.snippet && (
            <p class="line-clamp-2 text-[11.5px] leading-snug text-ink-muted">
              {hit.snippet}
            </p>
          )}
        </div>
        {hit.sourceKind && hit.sourceId && (
          <ChevronRightIcon class="h-4 w-4 shrink-0 text-ink-subtle" />
        )}
      </button>
    </li>
  );
}
