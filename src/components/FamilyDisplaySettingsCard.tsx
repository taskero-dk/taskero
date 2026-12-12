import {
  type ChildWeekSchedule,
  type ChildWeekScheduleMap,
  formatIsoWeekParityLabel,
  getChildWeekSchedule,
  normalizeSamvaerChildKey,
} from "../aula/samvaer-schedule.ts";
import { areAllActiveChildrenUdskoling } from "../aula/udskoling-sfo.ts";
import type { AulaChild, TaskeroAppState } from "../types.ts";

export interface FamilyDisplaySettingsCardProps {
  todayIso: string;
  childrenList: readonly AulaChild[];
  childWeekSchedules?: ChildWeekScheduleMap;
  onSetChildWeekSchedule?: (
    childKey: string,
    schedule: ChildWeekSchedule,
  ) => void;
  forceShowSfoTab?: boolean;
  onToggleForceShowSfoTab?: (next: boolean) => void;
}

/** Builds FamilyDisplaySettingsCard props from controller state and updateState. */
export function buildFamilyDisplayProps(c: {
  todayIso: string;
  state: TaskeroAppState;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
}): FamilyDisplaySettingsCardProps {
  return {
    todayIso: c.todayIso,
    childrenList: c.state.children,
    childWeekSchedules: c.state.childWeekSchedules,
    onSetChildWeekSchedule: (childKey, schedule) =>
      c.updateState((prev) => {
        const next = { ...(prev.childWeekSchedules ?? {}) };
        if (schedule === "all") delete next[childKey];
        else next[childKey] = schedule;
        return { ...prev, childWeekSchedules: next };
      }),
    forceShowSfoTab: Boolean(c.state.forceShowSfoTab),
    onToggleForceShowSfoTab: (next) =>
      c.updateState((prev) => ({ ...prev, forceShowSfoTab: next })),
  };
}

/** Scrolls to and opens the Calendar settings foldout inside the Settings tab. */
export function openCalendarSettingsTab(
  setTab: (tab: "overblik" | "aula" | "kalender" | "privatliv") => void,
): void {
  setTab("privatliv");
  const focusEl = () => {
    const el = document.getElementById(
      "taskero-calendar-settings",
    ) as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView?.({ behavior: "smooth", block: "start" });
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => setTimeout(focusEl, 0));
  } else {
    setTimeout(focusEl, 0);
  }
}

const SCHEDULE_OPTIONS: ReadonlyArray<readonly [ChildWeekSchedule, string]> = [
  ["all", "Alle uger"],
  ["even", "Lige uger"],
  ["odd", "Ulige uger"],
];

/** Per-child 7/7 samvær week-pause controls and Udskoling SFO tab override toggle. */
export function FamilyDisplaySettingsCard({
  todayIso,
  childrenList,
  childWeekSchedules,
  onSetChildWeekSchedule,
  forceShowSfoTab = false,
  onToggleForceShowSfoTab,
}: FamilyDisplaySettingsCardProps) {
  if (!onSetChildWeekSchedule && !onToggleForceShowSfoTab) return null;
  const allUdskoling = areAllActiveChildrenUdskoling(childrenList, "ALL");
  const weekLabel = formatIsoWeekParityLabel(todayIso);

  return (
    <section class="paper-card space-y-3.5 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
          Børn, Samvær &amp; Visning
        </p>
        <span class="tnum rounded-full border border-hairline bg-tinted px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
          {weekLabel}
        </span>
      </div>

      {onSetChildWeekSchedule && childrenList.length > 0 && (
        <div class="space-y-2.5">
          <div class="space-y-0.5">
            <h3 class="font-display text-sm font-semibold tracking-[-0.012em] text-ink">
              7/7 Samvær / Delebarn
            </h3>
            <p class="text-xs leading-relaxed text-ink-muted">
              Sæt et barn til lige eller ulige ISO-uger. I pauseuger skjules
              barnets opgaver på Overblik, og du kan altid trykke &quot;Vis
              alligevel&quot;.
            </p>
          </div>
          <div class="space-y-2">
            {childrenList.map((child) => {
              const current = getChildWeekSchedule(
                childWeekSchedules,
                child.firstName,
                child.id,
              );
              const childKey = normalizeSamvaerChildKey(child.firstName);
              return (
                <div
                  key={child.id}
                  class="space-y-1.5 rounded-2xl border border-hairline bg-tinted p-2.5"
                >
                  <div class="flex items-center justify-between gap-2 px-0.5">
                    <span class="text-xs font-semibold text-ink">
                      {child.firstName}
                    </span>
                    {child.className && (
                      <span class="tnum text-[11px] text-ink-muted">
                        {child.className}
                      </span>
                    )}
                  </div>
                  <fieldset
                    aria-label={`Ugeplan for ${child.firstName}`}
                    class="grid grid-cols-3 gap-1 border-0 p-0"
                  >
                    {SCHEDULE_OPTIONS.map(([val, label]) => {
                      const active = current === val;
                      return (
                        <button
                          key={val}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onSetChildWeekSchedule(childKey, val)}
                          class={`flex min-h-[44px] items-center justify-center rounded-xl px-2 py-1.5 text-xs font-semibold transition active:scale-95 ${
                            active
                              ? "bg-pine text-pine-ink"
                              : "border border-hairline bg-card text-ink-muted"
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </fieldset>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {onToggleForceShowSfoTab && (
        <div
          class={
            onSetChildWeekSchedule && childrenList.length > 0
              ? "border-t border-hairline pt-3"
              : ""
          }
        >
          <label class="flex min-h-[44px] cursor-pointer items-start gap-2.5 rounded-2xl border border-hairline bg-tinted px-3 py-2.5 text-xs text-ink">
            <input
              type="checkbox"
              checked={forceShowSfoTab}
              onChange={(e) =>
                onToggleForceShowSfoTab(
                  (e.currentTarget as HTMLInputElement).checked,
                )
              }
              class="mt-0.5 h-4 w-4 shrink-0 rounded accent-pine dark:accent-ok"
            />
            <span class="space-y-0.5">
              <span class="block font-semibold text-ink">
                Vis altid SFO-fanen (også i 7.-9. kl.)
              </span>
              <span class="block text-[11px] leading-snug text-ink-muted">
                {allUdskoling
                  ? "Alle aktive børn går i 7.-9. kl., så SFO-fanen skjules automatisk. Slå til for at vise den alligevel."
                  : "Skjuler automatisk SFO-fanen i Aula, når alle aktive børn går i 7.-9. kl. Slå til for altid at vise den."}
              </span>
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
