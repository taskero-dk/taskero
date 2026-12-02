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
import { ChevronRightIcon, XIcon } from "./Icons.tsx";

export interface AulaLocalSearchBarProps {
  query: string;
  hits: LocalSearchHit[];
  onChangeQuery: (next: string) => void;
  onSelectHit: (hit: LocalSearchHit) => void;
  selectedChild?: string;
}

const BADGE_CLS: Record<LocalSearchHitKind, string> = {
  thread: "bg-brand-tint text-brand-tint-ink",
  post: "bg-pine-soft text-pine-soft-ink",
  ugeplan: "bg-ok-tint text-ok-ink",
  action: "bg-ochre-tint text-ochre-ink",
};

/** Resolves a hit's SourceMessageView and internal Aula focus jump request. */
export function resolveHitSourceAndFocus(
  state: LocalSearchState,
  hit: LocalSearchHit,
  child: string,
  seq: number,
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
  const b = src?.aulaTarget;
  const inb = b?.subTab === "indbakke";
  return {
    src,
    focus: b
      ? { ...b, includeAllInInbox: inb, includeSharedInInbox: inb, seq }
      : null,
  };
}

/** Offline instant local search bar + ranked hit list styled in 3B Papir & Ler. */
export function AulaLocalSearchBar(p: AulaLocalSearchBarProps) {
  const { query, hits, onChangeQuery, onSelectHit, selectedChild } = p;
  const trimmed = query.trim();
  const visibleHits = hits.slice(0, 10);
  const childTag =
    selectedChild && selectedChild !== "ALL" ? ` · ${selectedChild}` : "";

  return (
    <div class="space-y-2">
      <div class="paper-card flex items-center gap-2 rounded-[16px] border border-hairline bg-card px-3 py-2 transition focus-within:border-pine dark:focus-within:border-ok">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          class="h-4 w-4 shrink-0 text-ink-subtle"
        >
          <path d="M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm10 16-3.5-3.5" />
        </svg>
        <input
          type="text"
          inputMode="search"
          enterKeyHint="search"
          value={query}
          onInput={(e) =>
            onChangeQuery((e.currentTarget as HTMLInputElement).value)
          }
          placeholder="Søg lokalt i beskeder, opslag og ugeplaner…"
          aria-label="Søg i Aula lokalt"
          class="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink placeholder:text-ink-subtle focus:outline-none"
        />
        {query.length > 0 && (
          <button
            type="button"
            onClick={() => onChangeQuery("")}
            aria-label="Ryd søgning"
            class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-hairline bg-tinted text-ink-muted transition hover:text-ink active:scale-95"
          >
            <XIcon class="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {trimmed.length > 0 && (
        <div class="paper-card space-y-2 rounded-[18px] border border-hairline bg-card p-2.5">
          <div class="flex items-center justify-between gap-2 px-1 text-[11px] font-semibold text-ink-subtle">
            <span class="tnum">
              {hits.length === 0
                ? "Ingen lokale træffere"
                : `${hits.length} ${hits.length === 1 ? "træffer" : "træffere"}${childTag}`}
            </span>
            <span>Kun på enheden</span>
          </div>
          {visibleHits.length === 0 ? (
            <p class="px-1 pb-0.5 text-xs text-ink-muted">
              Ingen beskeder, opslag, ugeplaner eller vedhæftninger matcher “
              {trimmed}”.
            </p>
          ) : (
            <ul class="space-y-1.5">
              {visibleHits.map((hit) => (
                <li key={hit.id}>
                  <button
                    type="button"
                    onClick={() => onSelectHit(hit)}
                    class="flex w-full items-center justify-between gap-2.5 rounded-xl border border-hairline bg-tinted/70 px-3 py-2 text-left transition hover:bg-tinted active:scale-[0.99]"
                  >
                    <div class="min-w-0 flex-1 space-y-0.5">
                      <div class="flex flex-wrap items-center gap-1.5">
                        <span
                          class={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${BADGE_CLS[hit.kind]}`}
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
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
