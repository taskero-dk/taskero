import {
  addDaysIso,
  type ExtractedAction,
  parseIsoParts,
} from "skole-parser";
import { useState } from "preact/hooks";
import {
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "../aula/aula-text-utils.ts";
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
import { CalendarIcon } from "./Icons.tsx";

export interface CalendarEventsTabProps {
  todayIso: string;
  actions: ExtractedAction[];
  checkedActionIds?: string[];
  meetings?: MeetingItem[];
  birthdays?: ClassmateBirthday[];
  noiseProfile?: UserNoiseProfile;
  selectedChild: string;
  autoCalendarSync?: boolean;
  selectedCalendarId?: string | null;
  lastCalendarSyncResult?: string | null;
  onOpenActionSource?: (action: ExtractedAction) => void;
  canOpenActionSource?: (action: ExtractedAction) => boolean;
  onOpenCalendarSettings?: () => void;
}

const BDAY_PREF_KEY = "taskero-cal-show-birthdays";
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
  chip: "shrink-0 rounded-md bg-tinted px-1.5 py-0.5 text-[10px] font-semibold text-ink",
};

function readSyncBanner(p: CalendarEventsTabProps): [boolean, string] {
  let st: Record<string, unknown> = {};
  try {
    const raw = globalThis.localStorage?.getItem("taskero_mobile_state_v1");
    if (raw) st = JSON.parse(raw) || {};
  } catch {}
  const pick = <K extends keyof CalendarEventsTabProps>(k: K) =>
    p[k] === undefined ? st[k] : p[k];
  const cal = pick("selectedCalendarId");
  const ok = Boolean(pick("autoCalendarSync") && cal);
  const res = pick("lastCalendarSyncResult");
  let extra = "";
  if (ok && typeof res === "string" && res) extra = ` · ${res}`;
  else if (!ok && cal) extra = " (kun manuel synk)";
  return [
    ok,
    `Google/Apple-kalendersynk: ${ok ? "Aktiv ✓" : "Slået fra"}${extra}`,
  ];
}

function formatAgendaHeader(dateIso: string, todayIso: string): string {
  const p = parseIsoParts(dateIso);
  if (!p) return dateIso;
  const w =
    W_DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()] ?? "";
  if (dateIso === todayIso) return `I dag · ${w} ${p.day}/${p.month}`;
  const yr = todayIso.startsWith(String(p.year)) ? "" : ` ${p.year}`;
  return `${w.charAt(0).toUpperCase()}${w.slice(1)} ${p.day}/${p.month}${yr}`;
}

function evDetail(ev: CalendarSlimEvent, todayIso: string, syncOn: boolean) {
  const strip = ev.action?.quote || ev.subtitle;
  if (!ev.meeting) return ev.action?.quote ? `“${ev.action.quote}”` : strip;
  const t = ev.timeLabel ? ` kl. ${ev.timeLabel}` : "";
  const extra = [
    strip,
    ev.meeting.booked && syncOn ? "Synkes til kalender" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return `${formatAgendaHeader(ev.dateIso, todayIso)}${t}${extra ? ` · ${extra}` : ""}`;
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
          class="shrink-0 rounded-xl border border-hairline bg-card px-2.5 py-1 text-[11px] font-semibold text-ink hover:bg-tinted"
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
                class="ml-1 rounded-xl border border-brand-border bg-brand-tint px-2.5 py-1 text-[11px] font-semibold text-brand-tint-ink"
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
              class={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition ${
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
                {g.items.map((ev, evIdx) => (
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
                    {expandedId === ev.id &&
                      evDetail(ev, todayIso, syncActive) && (
                        <div class="mx-3.5 mb-2.5 rounded-xl border border-hairline bg-tinted px-3 py-2 text-[11.5px] text-ink-muted">
                          {evDetail(ev, todayIso, syncActive)}
                        </div>
                      )}
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
