import {
  addDaysIso,
  type ExtractedAction,
  parseIsoParts,
} from "skole-parser";
import { useMemo, useState } from "preact/hooks";
import {
  buildCalendarSlimEvents,
  buildMonthCalendarGrid,
  type CalendarSlimEvent,
  type CalendarSlimKind,
  formatDanishMonthYear,
  shiftYearMonth,
} from "../aula/calendar-events-model.ts";
import type {
  ClassmateBirthday,
  MeetingItem,
  UserNoiseProfile,
} from "../types.ts";

export interface CalendarEventsTabProps {
  todayIso: string;
  actions: ExtractedAction[];
  checkedActionIds?: string[];
  meetings?: MeetingItem[];
  birthdays?: ClassmateBirthday[];
  noiseProfile?: UserNoiseProfile;
  selectedChild: string;
  onOpenActionSource?: (action: ExtractedAction) => void;
  canOpenActionSource?: (action: ExtractedAction) => boolean;
  onOpenCalendarSettings?: () => void;
}

const WEEKDAYS = "Man,Tir,Ons,Tor,Fre,Lør,Søn".split(",");
const W_DAYS = "søn,man,tir,ons,tor,fre,lør".split(",");

const KIND_STYLE: Record<CalendarSlimKind, [string, string]> = {
  aendring: ["bg-clay-tint text-clay-ink border-clay", "border-l-clay"],
  deadline: ["bg-clay-tint text-clay-ink border-clay", "border-l-clay"],
  tur: ["bg-pine-soft text-pine-soft-ink border-pine", "border-l-pine"],
  meeting: ["bg-pine-soft text-pine-soft-ink border-pine", "border-l-pine"],
  foedselsdag: ["bg-ochre-tint text-ochre-ink border-ochre", "border-l-ochre"],
  husk: ["bg-brand-tint text-brand-tint-ink border-brand", "border-l-brand"],
};

const C = {
  card: "paper-card rounded-[20px] border border-hairline bg-card p-3",
  nav: "flex h-8 w-8 items-center justify-center rounded-xl border border-hairline bg-tinted text-xs font-semibold text-ink transition hover:bg-card",
  cell: "flex min-h-[62px] min-w-0 flex-col items-stretch gap-0.5 border-r border-b border-hairline p-0.5 text-left transition",
  slim: "h-[15px] w-full truncate rounded-[4px] border-l-2 px-1 text-[9px] font-semibold leading-[15px]",
  row: "flex w-full items-center gap-2 rounded-xl border border-hairline border-l-4 bg-card px-3 py-2 text-left transition hover:bg-tinted/60",
  chip: "shrink-0 rounded-md bg-tinted px-1.5 py-0.5 text-[10px] font-semibold text-ink",
  quote:
    "mt-1 rounded-xl border border-hairline bg-tinted px-3 py-1.5 text-[11px] text-ink-muted",
};

function formatAgendaHeader(dateIso: string, todayIso: string): string {
  const p = parseIsoParts(dateIso);
  if (!p) return dateIso;
  const w =
    W_DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()] ?? "";
  const dm = `${p.day}/${p.month}`;
  if (dateIso === todayIso) return `I dag · ${w} ${dm}`;
  const yr = todayIso.slice(0, 4);
  const cap = `${w.charAt(0).toUpperCase()}${w.slice(1)}`;
  return `${cap} ${dm}${yr && String(p.year) !== yr ? ` ${p.year}` : ""}`;
}

function groupAgenda(
  events: CalendarSlimEvent[],
  selDate: string | null,
  monthYm: string,
  todayIso: string,
) {
  const todayYm = todayIso.slice(0, 7);
  const end = addDaysIso(todayIso, 45);
  const list = selDate
    ? events.filter((e) => e.dateIso === selDate)
    : monthYm === todayYm
      ? events.filter((e) => e.dateIso >= todayIso && e.dateIso <= end)
      : events.filter((e) => e.dateIso.slice(0, 7) === monthYm);
  const groups: Array<{ dateIso: string; items: CalendarSlimEvent[] }> = [];
  for (const ev of list) {
    const last = groups[groups.length - 1];
    if (last?.dateIso === ev.dateIso) last.items.push(ev);
    else groups.push({ dateIso: ev.dateIso, items: [ev] });
  }
  return groups;
}

export function CalendarEventsTab(props: CalendarEventsTabProps) {
  const { todayIso, selectedChild, onOpenActionSource, canOpenActionSource } =
    props;
  const todayYm = todayIso.slice(0, 7);
  const [monthYm, setMonthYm] = useState(todayYm);
  const [selectedDateIso, setSelectedDateIso] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const allEvents = useMemo(
    () => buildCalendarSlimEvents(props),
    [
      props.actions,
      props.meetings,
      props.birthdays,
      props.checkedActionIds,
      props.noiseProfile,
      selectedChild,
    ],
  );
  const visibleEvents = showAll
    ? allEvents
    : allEvents.filter((ev) => !ev.isRoutine);
  const cells = buildMonthCalendarGrid(monthYm, todayIso, visibleEvents).flat();
  const groups = groupAgenda(visibleEvents, selectedDateIso, monthYm, todayIso);
  const shiftMonth = (d: number) => {
    setMonthYm((m) => shiftYearMonth(m, d));
    setSelectedDateIso(null);
  };
  const resetToday = () => {
    setMonthYm(todayYm);
    setSelectedDateIso(null);
  };
  const onBarTap = (ev: CalendarSlimEvent) => {
    if (
      ev.action &&
      onOpenActionSource &&
      (!canOpenActionSource || canOpenActionSource(ev.action))
    ) {
      onOpenActionSource(ev.action);
      return;
    }
    setExpandedId((p) => (p === ev.id ? null : ev.id));
  };
  const segBtn = (val: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={showAll === val}
      onClick={() => setShowAll(val)}
      class={`rounded-[9px] px-2.5 py-1 text-[11px] font-semibold transition ${
        showAll === val ? "bg-card text-ink shadow-xs" : "text-ink-muted"
      }`}
    >
      {label}
    </button>
  );

  const navBtn = (d: -1 | 1, aria: string, sym: string) => (
    <button
      type="button"
      aria-label={aria}
      onClick={() => shiftMonth(d)}
      class={C.nav}
    >
      {sym}
    </button>
  );

  return (
    <div class="space-y-4 pb-8">
      <section class={C.card}>
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2.5">
          <div class="flex items-center gap-1">
            {navBtn(-1, "Forrige måned", "<")}
            <h2 class="tnum min-w-[118px] text-center font-display text-base font-semibold tracking-[-0.012em] text-ink">
              {formatDanishMonthYear(monthYm)}
            </h2>
            {navBtn(1, "Næste måned", ">")}
            {(monthYm !== todayYm || selectedDateIso !== null) && (
              <button
                type="button"
                onClick={resetToday}
                class="ml-1 rounded-xl border border-brand-border bg-brand-tint px-2.5 py-1 text-[11px] font-semibold text-brand-tint-ink"
              >
                I dag
              </button>
            )}
          </div>
          <div class="flex items-center gap-1.5">
            <div class="inline-flex rounded-[12px] border border-hairline bg-tinted p-0.5">
              {segBtn(false, "Vigtige")}
              {segBtn(true, "Alle")}
            </div>
            <button
              type="button"
              onClick={() => props.onOpenCalendarSettings?.()}
              class="rounded-xl border border-hairline bg-tinted px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-card"
            >
              Kalender-synk →
            </button>
          </div>
        </div>

        <div class="grid grid-cols-7 border-b border-hairline pb-1.5 text-center text-[10px] font-semibold uppercase tracking-wide text-ink-subtle">
          {WEEKDAYS.map((wd) => (
            <div key={wd}>{wd}</div>
          ))}
        </div>

        <div class="grid grid-cols-7 overflow-hidden rounded-b-2xl border-l border-hairline">
          {cells.map((cell) => {
            const isSel = selectedDateIso === cell.isoDate;
            const over = cell.events.length - 3;
            const dayCls = cell.isToday
              ? "bg-brand text-brand-ink"
              : cell.inMonth
                ? "text-ink"
                : "text-ink-subtle";
            return (
              <button
                key={cell.isoDate}
                type="button"
                data-date={cell.isoDate}
                aria-pressed={isSel}
                onClick={() =>
                  setSelectedDateIso((p) =>
                    p === cell.isoDate ? null : cell.isoDate,
                  )
                }
                class={`${C.cell} ${cell.inMonth ? "bg-card" : "bg-tinted/50"} ${isSel ? "ring-2 ring-inset ring-pine dark:ring-ok" : ""}`}
              >
                <span
                  class={`tnum inline-flex h-4 min-w-[16px] items-center justify-center self-start rounded-full px-1 text-[10px] font-semibold ${dayCls}`}
                >
                  {cell.dayOfMonth}
                </span>
                {cell.events.slice(0, 3).map((ev) => (
                  <div
                    key={ev.id}
                    class={`${C.slim} ${KIND_STYLE[ev.kind][0]} ${ev.checked ? "opacity-55 line-through" : ""}`}
                  >
                    {ev.title}
                  </div>
                ))}
                {over > 0 && (
                  <span class="tnum px-0.5 text-[9px] font-semibold leading-tight text-ink-subtle">
                    +{over}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </section>

      <section class="space-y-3">
        {groups.length === 0 ? (
          <div class="paper-card rounded-[20px] border border-hairline bg-card p-4 text-xs text-ink-muted">
            {selectedDateIso
              ? `Ingen aftaler den ${formatAgendaHeader(selectedDateIso, todayIso)}.`
              : showAll
                ? "Ingen datoer fundet i denne visning."
                : "Ingen vigtige datoer i denne periode."}
          </div>
        ) : (
          groups.map((g) => (
            <div key={g.dateIso} class="space-y-1.5">
              <h3 class="tnum px-1 text-[11.5px] font-semibold tracking-wide text-ink-subtle">
                {formatAgendaHeader(g.dateIso, todayIso)}
              </h3>
              <div class="space-y-1.5">
                {g.items.map((ev) => {
                  const strip = ev.action?.quote || ev.subtitle;
                  return (
                    <div key={ev.id}>
                      <button
                        type="button"
                        onClick={() => onBarTap(ev)}
                        class={`${C.row} ${KIND_STYLE[ev.kind][1]}`}
                      >
                        <span class={C.chip}>{ev.child ?? "Fælles"}</span>
                        {ev.timeLabel && (
                          <span class="tnum shrink-0 text-[11px] font-semibold text-ink-muted">
                            {ev.timeLabel}
                          </span>
                        )}
                        <span
                          class={`tnum min-w-0 flex-1 truncate text-xs font-semibold text-ink ${ev.checked ? "opacity-60 line-through" : ""}`}
                        >
                          {ev.title}
                        </span>
                        {ev.checked && (
                          <span class="shrink-0 rounded-md bg-ok-tint px-1.5 py-0.5 text-[10px] font-semibold text-ok-ink">
                            ✓
                          </span>
                        )}
                      </button>
                      {expandedId === ev.id && strip && (
                        <div class={C.quote}>
                          {ev.action?.quote ? `“${ev.action.quote}”` : strip}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
