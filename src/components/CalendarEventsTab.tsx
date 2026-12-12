import { addDaysIso, type ExtractedAction } from "skole-parser";
import { useState } from "preact/hooks";
import {
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "../aula/aula-text-utils.ts";
import {
  buildCalendarSlimEvents,
  buildMonthCalendarGrid,
  type CalendarSlimEvent,
  formatDanishMonthYear,
  shiftYearMonth,
} from "../aula/calendar-events-model.ts";
import type { ChildWeekScheduleMap } from "../aula/samvaer-schedule.ts";
import type { HoldsportState } from "../holdsport/holdsport-types.ts";
import type { ManualReminderRule } from "../manual/manual-reminders-types.ts";
import type {
  ClassmateBirthday,
  MeetingItem,
  UserNoiseProfile,
} from "../types.ts";
import {
  BDAY_PREF_KEY,
  CAL_CLASSES as C,
  formatAgendaHeader,
  formatCalendarEventDetail,
  KIND_STYLE,
  readSyncBanner,
  WEEKDAYS,
} from "./calendar-events-helpers.ts";
import { CalendarIcon } from "./Icons.tsx";

export interface CalendarEventsTabProps {
  todayIso: string;
  actions: ExtractedAction[];
  manualReminders?: readonly ManualReminderRule[];
  childWeekSchedules?: ChildWeekScheduleMap;
  checkedActionIds?: string[];
  meetings?: MeetingItem[];
  birthdays?: ClassmateBirthday[];
  holdsportState?: HoldsportState | null;
  noiseProfile?: UserNoiseProfile;
  selectedChild: string;
  autoCalendarSync?: boolean;
  selectedCalendarId?: string | null;
  lastCalendarSyncResult?: string | null;
  onOpenActionSource?: (action: ExtractedAction) => void;
  canOpenActionSource?: (action: ExtractedAction) => boolean;
  onOpenCalendarSettings?: () => void;
}

export function CalendarEventsTab(props: CalendarEventsTabProps) {
  const { todayIso, onOpenActionSource, canOpenActionSource } = props;
  const todayYm = todayIso.slice(0, 7);
  const [monthYm, setMonthYm] = useState(todayYm);
  const [selectedDateIso, setSelectedDateIso] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [showBday, setShowBday] = useState(() => {
    try {
      return globalThis.localStorage?.getItem(BDAY_PREF_KEY) !== "0";
    } catch {
      return true;
    }
  });
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const [syncActive, syncLabel] = readSyncBanner(props);
  const allEvents = buildCalendarSlimEvents(props).map((ev) => {
    if (!ev.meeting) return ev;
    const s = toCopenhagenTime(ev.meeting.startIso);
    const e = toCopenhagenTime(ev.meeting.endIso);
    return {
      ...ev,
      dateIso: toCopenhagenDateIso(ev.meeting.startIso) ?? ev.dateIso,
      timeLabel: s && e && e !== s ? `${s}–${e}` : s,
    };
  });
  const bdayCount = allEvents.filter((ev) => ev.birthday).length;
  const visibleEvents = showAll
    ? allEvents
    : allEvents.filter((ev) => !ev.isRoutine && (showBday || !ev.birthday));
  const cells = buildMonthCalendarGrid(monthYm, todayIso, visibleEvents).flat();
  const end45 = addDaysIso(todayIso, 45);
  const agendaList = visibleEvents.filter((e) =>
    selectedDateIso
      ? e.dateIso === selectedDateIso
      : monthYm === todayYm
        ? e.dateIso >= todayIso && e.dateIso <= end45
        : e.dateIso.slice(0, 7) === monthYm,
  );
  const groups = Array.from(
    agendaList.reduce((m, ev) => {
      const arr = m.get(ev.dateIso) ?? [];
      arr.push(ev);
      return m.set(ev.dateIso, arr);
    }, new Map<string, CalendarSlimEvent[]>()),
    ([dateIso, items]) => ({ dateIso, items }),
  );
  const agendaTitle = selectedDateIso
    ? formatAgendaHeader(selectedDateIso, todayIso)
    : monthYm === todayYm
      ? "Kommende aftaler"
      : formatDanishMonthYear(monthYm);
  const pickMonth = (ym: string) => {
    setMonthYm(ym);
    setSelectedDateIso(null);
  };
  const onBarTap = (ev: CalendarSlimEvent) => {
    if (
      ev.action &&
      onOpenActionSource &&
      (!canOpenActionSource || canOpenActionSource(ev.action))
    ) {
      const a =
        ev.kind === "deadline" && ev.action.deadline
          ? { ...ev.action, date: null }
          : ev.action;
      onOpenActionSource(a);
      return;
    }
    setExpandedId((p) => (p === ev.id ? null : ev.id));
  };
  const segBtn = (val: boolean, label: string) => (
    <button
      type="button"
      aria-pressed={showAll === val}
      onClick={() => setShowAll(val)}
      class={`inline-flex min-h-[40px] items-center rounded-[9px] px-3 py-1.5 text-[11px] font-semibold transition ${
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
      onClick={() => pickMonth(shiftYearMonth(monthYm, d))}
      class={C.nav}
    >
      {sym}
    </button>
  );

  return (
    <div class="space-y-4 pb-8">
      <div
        class={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-xs ${
          syncActive
            ? "border-pine-border bg-ok-tint text-ok-ink"
            : "border-ochre-border bg-ochre-tint text-ochre-ink"
        }`}
      >
        <span class="min-w-0 font-semibold">{syncLabel}</span>
        <button
          type="button"
          onClick={() => props.onOpenCalendarSettings?.()}
          class="inline-flex min-h-[44px] shrink-0 items-center rounded-xl border border-hairline bg-card px-3 py-1.5 text-[11px] font-semibold text-ink hover:bg-tinted"
        >
          Kalender-synk →
        </button>
      </div>

      <section class={C.card}>
        <div class="flex flex-wrap items-center justify-between gap-2 pb-2">
          <div class="flex items-center gap-1">
            {navBtn(-1, "Forrige måned", "<")}
            <h2 class="tnum min-w-[118px] text-center font-display text-base font-semibold tracking-[-0.012em] text-ink">
              {formatDanishMonthYear(monthYm)}
            </h2>
            {navBtn(1, "Næste måned", ">")}
            {(monthYm !== todayYm || selectedDateIso !== null) && (
              <button
                type="button"
                onClick={() => pickMonth(todayYm)}
                class="ml-1 inline-flex min-h-[44px] items-center rounded-xl border border-brand-border bg-brand-tint px-3 py-1.5 text-[11px] font-semibold text-brand-tint-ink"
              >
                I dag
              </button>
            )}
          </div>
          <div class="inline-flex rounded-[12px] border border-hairline bg-tinted p-0.5">
            {segBtn(false, "Vigtige")}
            {segBtn(true, "Alle")}
          </div>
        </div>
        {!showAll && bdayCount > 0 && (
          <div class="pb-2">
            <button
              type="button"
              aria-pressed={showBday}
              onClick={() => {
                const next = !showBday;
                setShowBday(next);
                try {
                  globalThis.localStorage?.setItem(
                    BDAY_PREF_KEY,
                    next ? "1" : "0",
                  );
                } catch {}
              }}
              class={`inline-flex min-h-[44px] items-center rounded-full border px-3 py-1.5 text-[11px] font-semibold transition ${
                showBday
                  ? "border-ochre-border bg-ochre-tint text-ochre-ink"
                  : "border-hairline bg-tinted text-ink-muted"
              }`}
            >
              Klassekammerat-fødselsdage ({bdayCount})
              {showBday ? " ✓" : " (skjult)"}
            </button>
          </div>
        )}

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

      <section class="paper-card overflow-hidden rounded-[20px] border border-hairline bg-card">
        <div class="flex items-center justify-between gap-2 border-b border-hairline bg-pine px-3.5 py-3 text-pine-ink">
          <h3 class="inline-flex min-w-0 items-center gap-2 font-display text-[15.5px] font-semibold tracking-[-0.012em] text-pine-ink tnum">
            <CalendarIcon class="h-4 w-4 shrink-0 text-pine-ink" />
            <span class="truncate">{agendaTitle}</span>
          </h3>
          <span class="inline-flex shrink-0 items-center rounded-full bg-pine-ink/15 px-2.5 py-0.5 text-xs font-semibold text-pine-ink tnum">
            {agendaList.length}
          </span>
        </div>
        {groups.length === 0 ? (
          <div class="px-3.5 py-4 text-xs text-ink-muted">
            {selectedDateIso
              ? `Ingen aftaler den ${formatAgendaHeader(selectedDateIso, todayIso)}.`
              : showAll
                ? "Ingen datoer fundet i denne visning."
                : "Ingen vigtige datoer i denne periode."}
          </div>
        ) : (
          <div>
            {groups.map((g, dayIdx) => (
              <div
                key={g.dateIso}
                class={dayIdx ? "border-t border-hairline" : ""}
              >
                {!selectedDateIso && (
                  <h4 class="tnum px-3.5 pt-2.5 pb-1 text-xs font-semibold tracking-[0.01em] text-ink-muted">
                    {formatAgendaHeader(g.dateIso, todayIso)}
                  </h4>
                )}
                {g.items.map((ev, evIdx) => {
                  const detail = formatCalendarEventDetail(
                    ev,
                    todayIso,
                    syncActive,
                  );
                  return (
                    <div
                      key={ev.id}
                      class={evIdx ? "border-t border-hairline/60" : ""}
                    >
                      <button
                        type="button"
                        onClick={() => onBarTap(ev)}
                        class={`flex w-full items-center gap-2 border-l-[3.5px] bg-card px-3.5 py-2.5 text-left transition hover:bg-tinted/50 active:bg-tinted/70 ${KIND_STYLE[ev.kind][1]}`}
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
                      {expandedId === ev.id && detail && (
                        <div class="mx-3.5 mb-2.5 rounded-xl border border-hairline bg-tinted px-3 py-2 text-[11.5px] text-ink-muted">
                          {detail}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
