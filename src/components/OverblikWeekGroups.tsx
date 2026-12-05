import type {
  ActionCompletionKind,
  ExtractedAction,
} from "skole-parser";
import type { ComponentChildren } from "preact";
import type { SchoolDayHighlight } from "../aula/school-highlights.ts";
import type { ActionCardRenderOptions } from "./action-card-meta.ts";
import { CalendarIcon, ChevronDownIcon, ChevronUpIcon } from "./Icons.tsx";
import { SchoolHighlightsStrip } from "./SchoolHighlightsStrip.tsx";
import {
  groupWeekItemsByDay,
  isoDateToIsoWeek,
  type WeekActionGroup,
} from "./week-grouping.ts";

export function groupHighlightsByWeek(
  highlights: SchoolDayHighlight[],
): Map<string, SchoolDayHighlight[]> {
  const map = new Map<string, SchoolDayHighlight[]>();
  for (const h of highlights) {
    const wk = isoDateToIsoWeek(h.date);
    const list = map.get(wk);
    if (list) list.push(h);
    else map.set(wk, [h]);
  }
  return map;
}

export function OverblikWeekGroups({
  groups,
  highlightsByWeek,
  collapsedWeeks,
  onToggleWeek,
  renderCard,
  onOpenHighlight,
  isDaycareOnly,
  todayIso,
}: {
  groups: WeekActionGroup[];
  highlightsByWeek: Map<string, SchoolDayHighlight[]>;
  collapsedWeeks: Record<string, boolean>;
  onToggleWeek: (key: string, nextCollapsed: boolean) => void;
  renderCard: (
    action: ExtractedAction,
    opts?: ActionCardRenderOptions,
  ) => ComponentChildren;
  onOpenHighlight?: (highlight: SchoolDayHighlight) => void;
  isDaycareOnly?: boolean;
  todayIso?: string;
}) {
  return (
    <>
      {groups.map((group) => {
        const isCollapsed = collapsedWeeks[group.key] ?? group.defaultCollapsed;
        const Chevron = isCollapsed ? ChevronDownIcon : ChevronUpIcon;
        const weekHighlights = highlightsByWeek.get(group.key) ?? [];
        const hasBody = group.items.length > 0 || weekHighlights.length > 0;
        const dayGroups = groupWeekItemsByDay(group.items, todayIso);
        const badgeCount =
          group.items.length > 0
            ? String(group.items.length)
            : `${weekHighlights.length} ${isDaycareOnly ? "i institutionen" : "i skolen"}`;
        return (
          <section
            key={group.key}
            class="paper-card overflow-hidden rounded-[20px] border border-hairline bg-card"
          >
            <button
              type="button"
              aria-expanded={!isCollapsed}
              onClick={() => onToggleWeek(group.key, !isCollapsed)}
              class={`flex w-full items-center justify-between gap-2 bg-pine px-3.5 py-3 text-left text-pine-ink transition active:opacity-90 ${
                !isCollapsed && hasBody ? "border-b border-hairline" : ""
              }`}
            >
              <span class="inline-flex min-w-0 flex-wrap items-center gap-2 font-display text-[15.5px] font-semibold tracking-[-0.012em] text-pine-ink tnum">
                <CalendarIcon class="h-4 w-4 shrink-0 text-pine-ink" />
                <span>{group.label}</span>
                {group.rangeLabel && (
                  <span class="font-sans text-xs font-medium text-pine-ink/85 tnum">
                    {group.rangeLabel}
                  </span>
                )}
              </span>
              <span class="inline-flex shrink-0 items-center gap-1 rounded-full bg-pine-ink/15 px-2.5 py-0.5 text-xs font-semibold text-pine-ink tnum">
                <span>{badgeCount}</span>
                <Chevron class="h-3.5 w-3.5 shrink-0" />
              </span>
            </button>
            {!isCollapsed && hasBody && (
              <div>
                {dayGroups.map((dayGroup, dayIdx) => (
                  <div
                    key={dayGroup.date ?? "no-date"}
                    class={dayIdx > 0 ? "border-t border-hairline" : undefined}
                  >
                    {dayGroup.dayLabel && (
                      <div class="px-3.5 pt-2.5 pb-1">
                        <span class="text-xs font-semibold tracking-[0.01em] text-ink-muted tnum">
                          {dayGroup.dayLabel}
                        </span>
                      </div>
                    )}
                    {dayGroup.items.map((action, itemIdx) => (
                      <div
                        key={action.id}
                        class={
                          itemIdx > 0
                            ? "border-t border-hairline/60"
                            : undefined
                        }
                      >
                        {renderCard(action, {
                          embedded: true,
                          hideDateInPill: Boolean(dayGroup.date),
                        })}
                      </div>
                    ))}
                  </div>
                ))}
                <SchoolHighlightsStrip
                  highlights={weekHighlights}
                  variant="week"
                  embedded
                  showTopDivider={group.items.length > 0}
                  onOpenHighlight={onOpenHighlight}
                  isDaycareOnly={isDaycareOnly}
                />
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

export function OverblikAllWeeksSection({
  activePendingCount,
  kindCounts,
  streamFilter,
  onSelectStreamFilter,
  weekGroups,
  highlightsByWeek,
  collapsedWeeks,
  onToggleWeek,
  passedToday,
  showPassedToday,
  onTogglePassedToday,
  renderCard,
  onOpenHighlight,
  isDaycareOnly,
  todayIso,
}: {
  activePendingCount: number;
  kindCounts: Record<ActionCompletionKind, number>;
  streamFilter: "all" | ActionCompletionKind;
  onSelectStreamFilter: (next: "all" | ActionCompletionKind) => void;
  weekGroups: WeekActionGroup[];
  highlightsByWeek: Map<string, SchoolDayHighlight[]>;
  collapsedWeeks: Record<string, boolean>;
  onToggleWeek: (key: string, nextCollapsed: boolean) => void;
  passedToday: ExtractedAction[];
  showPassedToday: boolean;
  onTogglePassedToday: () => void;
  renderCard: (
    action: ExtractedAction,
    opts?: ActionCardRenderOptions,
  ) => ComponentChildren;
  onOpenHighlight?: (highlight: SchoolDayHighlight) => void;
  isDaycareOnly?: boolean;
  todayIso?: string;
}) {
  return (
    <div class="space-y-3">
      {activePendingCount > 0 && (
        <div class="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
          {(
            [
              ["all", `Alle (${activePendingCount})`],
              ["pakket", `Taske (${kindCounts.pakket})`],
              ["udfoert", `Opgaver (${kindCounts.udfoert})`],
              ["set", `Info (${kindCounts.set})`],
            ] as const
          ).map(([id, lbl]) => (
            <button
              key={id}
              type="button"
              onClick={() => onSelectStreamFilter(id)}
              class={`inline-flex min-h-[36px] shrink-0 whitespace-nowrap items-center rounded-full px-3 py-1 text-[13px] font-semibold transition tnum ${
                streamFilter === id
                  ? "bg-ink text-canvas"
                  : "border border-hairline bg-card text-ink-muted"
              }`}
            >
              <span>{lbl}</span>
            </button>
          ))}
        </div>
      )}

      {weekGroups.length === 0 && activePendingCount > 0 ? (
        <p class="paper-card rounded-[20px] border border-hairline bg-card p-3.5 text-xs text-ink-muted">
          Ingen punkter i dette filter lige nu.
        </p>
      ) : (
        <OverblikWeekGroups
          groups={weekGroups}
          highlightsByWeek={highlightsByWeek}
          collapsedWeeks={collapsedWeeks}
          onToggleWeek={onToggleWeek}
          renderCard={renderCard}
          onOpenHighlight={onOpenHighlight}
          isDaycareOnly={isDaycareOnly}
          todayIso={todayIso}
        />
      )}

      {passedToday.length > 0 && (
        <section class="space-y-2.5 pt-1">
          <button
            type="button"
            aria-expanded={showPassedToday}
            onClick={onTogglePassedToday}
            class="flex w-full items-center justify-between gap-2 rounded-[18px] border border-hairline bg-tinted px-3.5 py-2 text-left text-xs font-semibold text-ink-muted tnum"
          >
            <span>I dag (overstået) · {passedToday.length}</span>
            {showPassedToday ? (
              <ChevronUpIcon class="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDownIcon class="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
          {showPassedToday && (
            <div class="space-y-2.5 opacity-80">
              {passedToday.map((action) => renderCard(action))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
