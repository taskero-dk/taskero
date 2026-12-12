import { parseIsoParts } from "skole-parser";
import type {
  CalendarSlimEvent,
  CalendarSlimKind,
} from "../aula/calendar-events-model.ts";

export const BDAY_PREF_KEY = "taskero-cal-show-birthdays";
export const WEEKDAYS = "Man,Tir,Ons,Tor,Fre,Lør,Søn".split(",");
const W_DAYS = "søn,man,tir,ons,tor,fre,lør".split(",");

export const KIND_STYLE: Record<CalendarSlimKind, [string, string]> = {
  aendring: ["bg-clay-tint text-clay-ink border-clay", "border-l-clay"],
  deadline: ["bg-clay-tint text-clay-ink border-clay", "border-l-clay"],
  tur: ["bg-pine-soft text-pine-soft-ink border-pine", "border-l-pine"],
  meeting: ["bg-pine-soft text-pine-soft-ink border-pine", "border-l-pine"],
  foedselsdag: ["bg-ochre-tint text-ochre-ink border-ochre", "border-l-ochre"],
  husk: ["bg-brand-tint text-brand-tint-ink border-brand", "border-l-brand"],
};

export const CAL_CLASSES = {
  card: "paper-card rounded-[20px] border border-hairline bg-card p-3",
  nav: "flex h-11 w-11 items-center justify-center rounded-xl border border-hairline bg-tinted text-xs font-semibold text-ink transition hover:bg-card",
  cell: "flex min-h-[62px] min-w-0 flex-col items-stretch gap-0.5 border-r border-b border-hairline p-0.5 text-left transition",
  slim: "h-[15px] w-full truncate rounded-[4px] border-l-2 px-1 text-[9px] font-semibold leading-[15px]",
  chip: "shrink-0 rounded-md bg-tinted px-1.5 py-0.5 text-[10px] font-semibold text-ink",
};

export function readSyncBanner(p: {
  autoCalendarSync?: boolean;
  selectedCalendarId?: string | null;
  lastCalendarSyncResult?: string | null;
}): [boolean, string] {
  let st: Record<string, unknown> = {};
  try {
    const raw = globalThis.localStorage?.getItem("taskero_mobile_state_v1");
    if (raw) st = JSON.parse(raw) || {};
  } catch {}
  const cal =
    p.selectedCalendarId === undefined
      ? st.selectedCalendarId
      : p.selectedCalendarId;
  const auto =
    p.autoCalendarSync === undefined ? st.autoCalendarSync : p.autoCalendarSync;
  const res =
    p.lastCalendarSyncResult === undefined
      ? st.lastCalendarSyncResult
      : p.lastCalendarSyncResult;
  const ok = Boolean(auto && cal);
  let extra = "";
  if (ok && typeof res === "string" && res) extra = ` · ${res}`;
  else if (!ok && cal) extra = " (kun manuel synk)";
  return [
    ok,
    `Google/Apple-kalendersynk: ${ok ? "Aktiv ✓" : "Slået fra"}${extra}`,
  ];
}

export function formatAgendaHeader(dateIso: string, todayIso: string): string {
  const p = parseIsoParts(dateIso);
  if (!p) return dateIso;
  const w =
    W_DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()] ?? "";
  if (dateIso === todayIso) return `I dag · ${w} ${p.day}/${p.month}`;
  const yr = todayIso.startsWith(String(p.year)) ? "" : ` ${p.year}`;
  return `${w.charAt(0).toUpperCase()}${w.slice(1)} ${p.day}/${p.month}${yr}`;
}

export function formatCalendarEventDetail(
  ev: CalendarSlimEvent,
  todayIso: string,
  syncOn: boolean,
): string | null {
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
