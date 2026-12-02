import type { TimetableLesson } from "skole-parser";
import { isChildDaycare } from "../aula/daycare-mode.ts";
import { getSfoWeekWindows, type SfoWeekWindow } from "../aula/sfo-timeline.ts";
import { annotateLurTextWithDuration } from "../aula/sleep-duration.ts";
import type {
  AulaChild,
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
  UgeplanDocument,
} from "../types.ts";
import {
  CheckIcon,
  MapPinIcon,
  MoonIcon,
  SparklesIcon,
  UsersIcon,
} from "./Icons.tsx";

interface SfoWeekCardProps {
  todayIso: string;
  childrenList: AulaChild[];
  presence: ChildPresence[];
  sfoHistory?: SfoHistoryMap;
  selectedChild: string;
  lessons?: TimetableLesson[];
  ugeplaner?: UgeplanDocument[];
  hasScopePostsOrThreads?: boolean;
}

const KIND_META: Record<SfoTimelineEntry["kind"], [string, typeof CheckIcon]> =
  {
    checkin: ["bg-ok-tint text-ok-ink", CheckIcon],
    checkout: ["bg-ochre-tint text-ochre-ink", UsersIcon],
    sleep: ["bg-brand-tint text-brand-tint-ink", MoonIcon],
    activity: ["bg-pine-soft text-pine-soft-ink", SparklesIcon],
    location: ["bg-clay-tint text-clay-ink", MapPinIcon],
  };

function TimelineRow({ entry }: { entry: SfoTimelineEntry }) {
  const [badgeStyle, Icon] = KIND_META[entry.kind] ?? KIND_META.location;
  return (
    <li class="flex items-start gap-2 text-xs">
      <span
        class={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-md ${badgeStyle}`}
      >
        <Icon class="h-3 w-3 shrink-0" />
      </span>
      <span class="tnum text-[11px] font-semibold text-ink-muted">
        {entry.time}
      </span>
      <span class="tnum min-w-0 flex-1 leading-snug text-ink">
        {annotateLurTextWithDuration(entry.label, entry.kind === "sleep")}
      </span>
    </li>
  );
}

function WeekBlock({
  title,
  window,
  dayMap,
  todayIso,
  muted,
}: {
  title: string;
  window: SfoWeekWindow;
  dayMap: Record<string, SfoTimelineEntry[]>;
  todayIso: string;
  muted?: boolean;
}) {
  return (
    <div class="space-y-2.5">
      <p
        class={`tnum text-xs font-semibold ${
          muted ? "text-ink-subtle" : "text-ink"
        }`}
      >
        {title}
      </p>
      <div class="space-y-2.5">
        {window.days.map((day) => {
          const isToday = day.iso === todayIso;
          const entries = dayMap[day.iso] ?? [];
          const emptyMsg =
            day.iso > todayIso
              ? "Ingen registreringer endnu."
              : isToday
                ? "Ingen registreringer i dag endnu."
                : "Ingen registreringer.";

          return (
            <div key={day.iso} class="space-y-1">
              <div class="flex items-center gap-1.5">
                <span
                  class={`tnum inline-block rounded-md text-xs font-semibold ${
                    isToday
                      ? "bg-brand-tint px-1.5 py-0.5 text-brand-tint-ink"
                      : "text-ink"
                  }`}
                >
                  {day.weekdayName} {day.shortDate}
                  {isToday ? " · i dag" : ""}
                </span>
              </div>
              {entries.length > 0 ? (
                <ul class="space-y-1 pl-0.5">
                  {entries.map((entry, idx) => (
                    <TimelineRow
                      key={`${day.iso}-${entry.kind}-${entry.time}-${idx}`}
                      entry={entry}
                    />
                  ))}
                </ul>
              ) : (
                <p class="pl-0.5 text-[11px] italic text-ink-subtle">
                  {emptyMsg}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function SfoWeekCard({
  todayIso,
  childrenList,
  presence,
  sfoHistory,
  selectedChild,
  lessons,
  ugeplaner,
  hasScopePostsOrThreads,
}: SfoWeekCardProps) {
  const { thisWeek, prevWeek } = getSfoWeekWindows(todayIso);
  const presenceByChild = new Map(presence.map((p) => [p.childId, p]));
  const childById = new Map(childrenList.map((c) => [c.id, c]));
  const filterLow = selectedChild.trim().toLowerCase();

  const targets: Array<{ id: string; name: string }> =
    childrenList.length > 0
      ? childrenList.map((c) => ({ id: c.id, name: c.firstName }))
      : presence.map((p) => ({ id: p.childId, name: p.childName }));

  const visible = targets.filter(
    (t) => selectedChild === "ALL" || t.name.toLowerCase() === filterLow,
  );

  if (visible.length === 0) {
    return (
      <div class="paper-card rounded-[20px] border border-hairline bg-card p-4 text-xs text-ink-muted">
        Ingen fremmøde- eller komme/gå-data fundet endnu. Synkronisér med Aula
        for at hente dagens overblik.
      </div>
    );
  }

  return (
    <section class="space-y-3">
      {visible.map((child) => {
        const p = presenceByChild.get(child.id);
        const childMeta = childById.get(child.id) ?? {
          id: child.id,
          firstName: child.name,
          institutionName: "",
          className: null,
        };
        const daycare = isChildDaycare({
          child: childMeta,
          lessons,
          ugeplaner,
          presence: p ?? presence,
          hasScopePresenceOrPosts: Boolean(
            hasScopePostsOrThreads ||
              (lessons !== undefined &&
                ugeplaner !== undefined &&
                presence.length > 0),
          ),
        });
        const dayMap = sfoHistory?.[child.id] ?? {};
        const hasPrev = prevWeek.days.some(
          (d) => (dayMap[d.iso]?.length ?? 0) > 0,
        );
        const childIdx = Math.max(
          0,
          targets.findIndex((t) => t.id === child.id),
        );
        const dotColor = `var(--child-${(childIdx % 4) + 1})`;
        const pickedUp = Boolean(
          p && (p.isPickedUp || p.statusCode === 8 || p.checkOutTime),
        );
        const planParts = [
          p?.entryTime ? `Planlagt ind ${p.entryTime}` : null,
          p?.exitTime ? `Afhentes ${p.exitTime}` : null,
          p?.exitWith ? `Henter: ${p.exitWith}` : null,
          p?.selfDeciderStartTime ? `Gå-selv ${p.selfDeciderStartTime}` : null,
          p?.spareTimeActivity
            ? `Aktivitet: ${annotateLurTextWithDuration(p.spareTimeActivity)}`
            : null,
        ].filter(Boolean);

        return (
          <article
            key={child.id}
            class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-3.5"
          >
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
                {daycare ? "Komme & Gå" : "SFO-ugen · Komme & Gå"}
              </h3>
              <span class="text-[11px] font-semibold text-ink-subtle">
                Opdateret
              </span>
            </div>

            <div class="space-y-1.5 rounded-xl bg-tinted px-3 py-2.5">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                  <span
                    class="inline-block h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span>{child.name}</span>
                </span>
                {p && (
                  <span
                    class={`tnum rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      pickedUp
                        ? "border border-hairline bg-card text-ink"
                        : "bg-ok-tint text-ok-ink"
                    }`}
                  >
                    {p.statusLabel}
                    {p.location ? ` · ${p.location}` : ""}
                  </span>
                )}
              </div>
              {planParts.length > 0 && (
                <p class="tnum text-[11.5px] text-ink-muted">
                  {planParts.join(" · ")}
                </p>
              )}
            </div>

            {p?.comment && (
              <p class="tnum rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-[11px] text-ochre-ink">
                Note fra {daycare ? "institution" : "SFO"}/forælder:{" "}
                {annotateLurTextWithDuration(p.comment)}
              </p>
            )}

            <WeekBlock
              title={`Uge ${thisWeek.weekNumber}`}
              window={thisWeek}
              dayMap={dayMap}
              todayIso={todayIso}
            />

            {hasPrev && (
              <>
                <hr class="border-hairline" />
                <WeekBlock
                  title={`Forrige uge · uge ${prevWeek.weekNumber}`}
                  window={prevWeek}
                  dayMap={dayMap}
                  todayIso={todayIso}
                  muted
                />
              </>
            )}

            <p class="tnum pt-1 text-[10.5px] text-ink-subtle">
              Opdateres automatisk hvert 15. min i åbningstiden (hverdage kl.
              07–17:45) og gemmes lokalt i 2 uger.
            </p>
          </article>
        );
      })}
    </section>
  );
}
