import { parseIsoParts } from "skole-parser";
import {
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "../aula/aula-text-utils.ts";
import type { MeetingItem } from "../types.ts";
import { CheckIcon, UsersIcon } from "./Icons.tsx";

const W_DAYS = "søn,man,tir,ons,tor,fre,lør".split(",");

function formatMeetingWhen(m: MeetingItem): string {
  const dateIso = toCopenhagenDateIso(m.startIso) ?? m.startIso.slice(0, 10);
  const p = parseIsoParts(dateIso);
  const w = p
    ? (W_DAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()] ?? "")
    : "";
  const dateLabel = p
    ? `${w.charAt(0).toUpperCase()}${w.slice(1)} ${p.day}/${p.month}`
    : dateIso;
  const startT = toCopenhagenTime(m.startIso);
  const endT = toCopenhagenTime(m.endIso);
  const timeRange =
    startT && endT && endT !== startT ? `${startT}-${endT}` : startT;
  return [dateLabel, timeRange ? `kl. ${timeRange}` : ""]
    .filter(Boolean)
    .join(" ");
}

export interface SkoleHjemMeetingsCardProps {
  meetings: MeetingItem[];
}

/** Renders upcoming parent-teacher meetings with unbooked slots surfaced first. */
export function SkoleHjemMeetingsCard({
  meetings,
}: SkoleHjemMeetingsCardProps) {
  const ordered = [...meetings].sort(
    (a, b) =>
      Number(a.booked) - Number(b.booked) ||
      a.startIso.localeCompare(b.startIso),
  );
  const badgeClass = (booked: boolean) =>
    `inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
      booked ? "bg-ok-tint text-ok-ink" : "bg-clay-tint text-clay-ink"
    }`;

  return (
    <div class="paper-card rounded-[20px] border border-hairline bg-card p-3.5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="flex items-center gap-2 font-display text-base font-semibold tracking-[-0.012em] text-ink">
          <UsersIcon class="h-[18px] w-[18px] shrink-0 text-ink-muted" />
          <span>Skole-hjem samtaler</span>
        </h3>
        {ordered.length > 0 && (
          <span class="tnum text-[11px] font-semibold text-ink-subtle">
            {ordered.length} kommende
          </span>
        )}
      </div>
      {ordered.length === 0 ? (
        <p class="mt-2 text-xs text-ink-muted">
          Ingen kommende samtaler i de næste 100 dage.
        </p>
      ) : (
        <ul class="mt-2.5 space-y-2">
          {ordered.map((m) => (
            <li
              key={m.id}
              class="tnum flex items-center justify-between gap-2.5 rounded-xl bg-tinted px-3 py-2.5 text-xs"
            >
              <div class="min-w-0 flex-1">
                <p class="font-semibold text-ink">
                  {m.childName}: {m.title}
                </p>
                <p class="mt-0.5 text-[11.5px] text-ink-muted">
                  {formatMeetingWhen(m)}
                  {m.location ? ` · ${m.location}` : ""}
                </p>
              </div>
              <span class={badgeClass(m.booked)}>
                <span>{m.booked ? "Booket" : "Book tid"}</span>
                {m.booked && <CheckIcon class="h-3 w-3 shrink-0" />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
