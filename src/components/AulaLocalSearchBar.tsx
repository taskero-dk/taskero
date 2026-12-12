import type { LocalSearchHit } from "../aula/local-search.ts";
import {
  resolveHitSourceAndFocus,
  SearchHitRow,
} from "./AulaLocalSearchHelpers.tsx";
import { XIcon } from "./Icons.tsx";

export { resolveHitSourceAndFocus };

export interface AulaLocalSearchBarProps {
  query: string;
  hits: LocalSearchHit[];
  onChangeQuery: (next: string) => void;
  onSelectHit: (hit: LocalSearchHit) => void;
  selectedChild?: string;
  includeShared?: boolean;
  onToggleIncludeShared?: () => void;
}

/** Offline instant local search bar + ranked hit list styled in 3B Papir & Ler. */
export function AulaLocalSearchBar(p: AulaLocalSearchBarProps) {
  const { query, hits, onChangeQuery, onSelectHit, selectedChild } = p;
  const trimmed = query.trim();
  const visibleHits = hits.slice(0, 10);
  const isSingleChild = Boolean(selectedChild && selectedChild !== "ALL");
  const childTag = isSingleChild ? ` · ${selectedChild}` : "";

  return (
    <div class="space-y-2">
      <div class="paper-card flex min-h-[44px] items-center gap-2 rounded-[16px] border border-hairline bg-card px-3 py-0.5 transition focus-within:border-pine dark:focus-within:border-ok">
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
          class="min-h-[44px] min-w-0 flex-1 bg-transparent py-2 text-[13.5px] text-ink placeholder:text-ink-subtle focus:outline-none"
        />
        {query.length > 0 && (
          <button
            type="button"
            onClick={() => onChangeQuery("")}
            aria-label="Ryd søgning"
            class="-mr-1.5 flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-ink-muted transition hover:text-ink active:scale-95"
          >
            <XIcon class="h-4 w-4" />
          </button>
        )}
      </div>
      {trimmed.length > 0 && (
        <div class="paper-card space-y-2 rounded-[18px] border border-hairline bg-card p-2.5">
          <div class="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] font-semibold text-ink-subtle">
            <span class="tnum">
              {hits.length === 0
                ? "Ingen lokale træffere"
                : `${hits.length} ${hits.length === 1 ? "træffer" : "træffere"}${childTag}`}
            </span>
            <div class="flex items-center gap-1.5">
              {isSingleChild && p.onToggleIncludeShared && (
                <button
                  type="button"
                  aria-pressed={Boolean(p.includeShared)}
                  onClick={p.onToggleIncludeShared}
                  class={`inline-flex min-h-[44px] items-center rounded-full px-3 py-1.5 text-[11px] font-semibold transition ${
                    p.includeShared
                      ? "bg-ochre text-brand-ink"
                      : "border border-ochre-border bg-ochre-tint text-ochre-ink"
                  }`}
                >
                  Inkl. fælles
                </button>
              )}
              <span>Kun på enheden</span>
            </div>
          </div>
          {visibleHits.length === 0 ? (
            <p class="px-1 pb-0.5 text-xs text-ink-muted">
              Ingen beskeder, opslag, ugeplaner eller vedhæftninger matcher “
              {trimmed}”.
            </p>
          ) : (
            <ul class="space-y-1.5">
              {visibleHits.map((hit) => (
                <SearchHitRow key={hit.id} hit={hit} onSelect={onSelectHit} />
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
