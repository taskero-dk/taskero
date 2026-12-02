import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import { normalizeSourceBodyText } from "../aula/source-message-lookup.ts";
import type { LunchMenuNote } from "../types.ts";
import { ChevronRightIcon, UtensilsIcon } from "./Icons.tsx";

/** Filters lunch menus by child attribution (keeping unassigned menus) and caps at 2 unique entries. */
export function selectVisibleLunchMenus(
  lunchMenus: LunchMenuNote[],
  selectedChild = "ALL",
): LunchMenuNote[] {
  const visible: LunchMenuNote[] = [];
  const seenInst = new Set<string>();
  for (const menu of lunchMenus) {
    if (!doesChildFilterMatch(menu.childName, selectedChild, true)) continue;
    const k = `${menu.institution}|${menu.title}`.toLowerCase();
    if (seenInst.has(k)) continue;
    seenInst.add(k);
    visible.push(menu);
    if (visible.length >= 2) break;
  }
  return visible;
}

export function LunchMenusList({
  lunchMenus,
  onOpenMenu,
}: {
  lunchMenus: LunchMenuNote[];
  onOpenMenu?: (menu: LunchMenuNote) => void;
}) {
  const visible = selectVisibleLunchMenus(lunchMenus);

  return (
    <>
      {visible.map((menu) => {
        const cleanTitle = normalizeSourceBodyText(menu.title) || menu.title;
        const cleanInstitution =
          normalizeSourceBodyText(menu.institution) || menu.institution;
        const cleanSummary = normalizeSourceBodyText(menu.summary);
        const redundantSummary =
          !cleanSummary ||
          cleanSummary.toLowerCase() === cleanTitle.toLowerCase();
        const cardInner = (
          <>
            <span class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-ochre-tint text-ochre-ink">
              <UtensilsIcon class="h-5 w-5" />
            </span>
            <div class="min-w-0 flex-1 text-left">
              <div class="flex flex-wrap items-start justify-between gap-2">
                <p class="min-w-0 flex-1 break-words font-display text-[13.5px] font-semibold leading-snug tracking-normal text-ink tnum">
                  {cleanTitle} ({cleanInstitution})
                </p>
                {onOpenMenu && (
                  <span class="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-ochre-tint px-2.5 py-0.5 text-xs font-semibold text-ochre-ink">
                    <span>Vis besked</span>
                    <ChevronRightIcon class="h-3.5 w-3.5 shrink-0" />
                  </span>
                )}
              </div>
              {!redundantSummary && (
                <p class="mt-1 break-words text-left text-sm leading-relaxed tracking-normal text-ink-muted">
                  {cleanSummary}
                </p>
              )}
            </div>
          </>
        );
        const key = `${menu.institution}-${menu.title}`;
        return onOpenMenu ? (
          <button
            key={key}
            type="button"
            onClick={() => onOpenMenu(menu)}
            class="paper-card flex w-full items-start gap-3 rounded-[20px] border border-hairline bg-card p-3.5 text-left text-ink transition hover:border-ochre-border active:scale-[0.99]"
          >
            {cardInner}
          </button>
        ) : (
          <section
            key={key}
            class="paper-card flex items-start gap-3 rounded-[20px] border border-hairline bg-card p-3.5 text-left text-ink"
          >
            {cardInner}
          </section>
        );
      })}
    </>
  );
}
