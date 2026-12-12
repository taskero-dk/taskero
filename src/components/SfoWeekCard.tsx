import {
  formatPickedUpShort,
  type TimetableLesson,
} from "skole-parser";
import { toCopenhagenDateIso } from "../aula/aula-text-utils.ts";
import { isChildDaycare } from "../aula/daycare-mode.ts";
import { getSfoWeekWindows, type SfoWeekWindow } from "../aula/sfo-timeline.ts";
import {
  nowTimeCopenhagen,
  sanitizeDayEntries,
} from "../aula/sfo-timeline-helpers.ts";
import {
  annotateLurTextWithDuration,
  formatPastOngoingNapLabel,
} from "../aula/sleep-duration.ts";
import type {
  AulaChild,
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
  UgeplanDocument,
} from "../types.ts";
import {
  AlertTriangleIcon,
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
  nowTimeHHMM?: string;
}

const KIND_META: Record<SfoTimelineEntry["kind"], [string, typeof CheckIcon]> =
  {
    checkin: ["bg-ok-tint text-ok-ink", CheckIcon],
    checkout: ["bg-ochre-tint text-ochre-ink", UsersIcon],
    sleep: ["bg-brand-tint text-brand-tint-ink", MoonIcon],
    activity: ["bg-pine-soft text-pine-soft-ink", SparklesIcon],
    location: ["bg-clay-tint text-clay-ink", MapPinIcon],
    status: ["bg-ochre-tint text-ochre-ink", AlertTriangleIcon],
  };

function formatTimelineLabel(
  entry: SfoTimelineEntry,
  isToday: boolean,
  isActiveChild: boolean,
  nowTimeHHMM?: string,
): string {
  if (entry.kind === "location") {
    return entry.label.startsWith("Sidst set")
      ? entry.label
      : `Sidst set på ${entry.label} (kl. ${entry.time})`;
  }
  if (entry.kind === "sleep") {
    if (!isToday) {
      return formatPastOngoingNapLabel(
        annotateLurTextWithDuration(entry.label, true),
      );
    }
    const useNow = isActiveChild
      ? (nowTimeHHMM ??
        (entry.label.includes("Sover nu (startet")
          ? undefined
          : nowTimeCopenhagen()))
      : undefined;
    return annotateLurTextWithDuration(entry.label, true, useNow);
  }
  return entry.label;
}

function TimelineRow({
  entry,
  isToday,
  isActiveChild,
  nowTimeHHMM,
}: {
  entry: SfoTimelineEntry;
  isToday: boolean;
  isActiveChild: boolean;
  nowTimeHHMM?: string;
}) {
  const [badgeStyle, Icon] = KIND_META[entry.kind] ?? KIND_META.location;
  const label = formatTimelineLabel(entry, isToday, isActiveChild, nowTimeHHMM);
  return (
    <li class="flex items-start gap-2 text-xs">
      <span
        class={`mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-md ${badgeStyle}`}
      >
        <Icon class="h-3 w-3 shrink-0" />
      </span>
      {entry.kind !== "location" && (
        <span class="tnum text-[11px] font-semibold text-ink-muted">
          {entry.time}
        </span>
      )}
      <span class="tnum min-w-0 flex-1 leading-snug text-ink">{label}</span>
    </li>
  );
}

function WeekBlock({
  title,
  window,
  dayMap,
  todayIso,
  isActiveChild,
  hasLivePresence,
  nowTimeHHMM,
  muted,
}: {
  title: string;
  window: SfoWeekWindow;
  dayMap: Record<string, SfoTimelineEntry[]>;
  todayIso: string;
  isActiveChild: boolean;
  hasLivePresence: boolean;
  nowTimeHHMM?: string;
  muted?: boolean;
}) {
  const realTodayIso = toCopenhagenDateIso(new Date().toISOString());
  const effectiveTodayNow =
    nowTimeHHMM ??
    (todayIso === realTodayIso ? nowTimeCopenhagen() : undefined);
  return (
    <div>
      <div class="border-b border-hairline bg-tinted/60 px-3.5 py-1.5">
        <p
          class={`tnum text-[11.5px] font-semibold ${
            muted ? "text-ink-subtle" : "text-ink"
          }`}
        >
          {title}
        </p>
      </div>
      <div>
        {window.days.map((day, dayIdx) => {
          const isToday = day.iso === todayIso;
          const entries = sanitizeDayEntries(dayMap[day.iso] ?? [], {
            isToday,
            nowTimeHHMM: isToday ? effectiveTodayNow : undefined,
            suppressCheckout: Boolean(
              isToday && hasLivePresence && isActiveChild,
            ),
          });
          const emptyMsg =
            day.iso > todayIso
              ? "Ingen registreringer endnu."
              : isToday
                ? "Ingen registreringer i dag endnu."
                : "Ingen registreringer.";

          return (
            <div
              key={day.iso}
              class={`space-y-1.5 px-3.5 py-2.5 ${dayIdx > 0 ? "border-t border-hairline" : ""}`}
            >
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
                      isToday={isToday}
                      isActiveChild={isActiveChild}
                      nowTimeHHMM={nowTimeHHMM}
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
  nowTimeHHMM,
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
        const isAbsent = Boolean(
          p &&
            (p.statusCode === 0 ||
              p.statusCode === 1 ||
              p.statusCode === 2 ||
              p.statusCode === 9),
        );
        const pickedUp = Boolean(
          p &&
            !isAbsent &&
            (p.isPickedUp || p.statusCode === 8 || p.checkOutTime),
        );
        const isSickOrVacation = Boolean(
          p && (p.statusCode === 1 || p.statusCode === 2),
        );
        const shortExitWith = formatPickedUpShort(p?.exitWith);
        const planParts =
          isSickOrVacation || pickedUp
            ? []
            : [
                p?.entryTime ? `Planlagt ind ${p.entryTime}` : null,
                p?.exitTime ? `Afhentes ${p.exitTime}` : null,
                shortExitWith ? `Henter: ${shortExitWith}` : null,
                p?.selfDeciderStartTime
                  ? `Gå-selv ${p.selfDeciderStartTime}`
                  : null,
                p?.spareTimeActivity
                  ? `Aktivitet: ${annotateLurTextWithDuration(p.spareTimeActivity)}`
                  : null,
              ].filter(Boolean);
        const isActiveChild = !isAbsent && !pickedUp;

        return (
          <article
            key={child.id}
            class="paper-card overflow-hidden rounded-[20px] border border-hairline bg-card"
          >
            <div class="flex items-center justify-between gap-2 border-b border-hairline bg-pine px-3.5 py-3 text-pine-ink">
              <h3 class="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 font-display text-[15.5px] font-semibold tracking-[-0.012em] text-pine-ink">
                <span class="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-card">
                  <span
                    class="h-2 w-2 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                </span>
                <span>{child.name}</span>
                <span class="font-sans text-xs font-medium text-pine-ink/85">
                  {daycare ? "Komme & Gå" : "SFO-ugen · Komme & Gå"}
                </span>
              </h3>
              {p ? (
                <span
                  class={`tnum inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    pickedUp || isAbsent
                      ? "bg-pine-ink/15 text-pine-ink"
                      : "bg-pine-ink text-pine"
                  }`}
                >
                  {p.statusLabel}
                  {!isAbsent && p.location ? ` · ${p.location}` : ""}
                </span>
              ) : (
                <span class="shrink-0 text-[11px] font-medium text-pine-ink/80">
                  Opdateret
                </span>
              )}
            </div>

            {planParts.length > 0 && (
              <div class="border-b border-hairline bg-tinted px-3.5 py-2 text-[11.5px] text-ink-muted tnum">
                {planParts.join(" · ")}
              </div>
            )}

            {p?.comment && (
              <div class="border-b border-ochre-border bg-ochre-tint px-3.5 py-2 text-[11.5px] text-ochre-ink tnum">
                Note fra {daycare ? "institution" : "SFO"}/forælder:{" "}
                {annotateLurTextWithDuration(p.comment)}
              </div>
            )}

            <WeekBlock
              title={`Uge ${thisWeek.weekNumber}`}
              window={thisWeek}
              dayMap={dayMap}
              todayIso={todayIso}
              isActiveChild={isActiveChild}
              hasLivePresence={Boolean(p)}
              nowTimeHHMM={nowTimeHHMM}
            />

            {hasPrev && (
              <div class="border-t border-hairline">
                <WeekBlock
                  title={`Forrige uge · uge ${prevWeek.weekNumber}`}
                  window={prevWeek}
                  dayMap={dayMap}
                  todayIso={todayIso}
                  isActiveChild={isActiveChild}
                  hasLivePresence={Boolean(p)}
                  nowTimeHHMM={nowTimeHHMM}
                  muted
                />
              </div>
            )}

            <div class="space-y-1 border-t border-hairline bg-tinted px-3.5 py-2.5">
              <p class="tnum text-[10.5px] leading-snug text-ink-subtle">
                {daycare
                  ? "Opdateres automatisk i åbningstiden (hverdage kl. 07-17:45) og gemmes lokalt i 2 uger. Telefonens strømstyring kan dog springe korte skift over i dvale."
                  : "Opdateres automatisk i åbningstiden (hverdage kl. 07-17:45, hyppigst kl. 12-17:30) og gemmes lokalt i 2 uger. Telefonens strømstyring kan dog springe korte skift over i dvale."}
              </p>
              <p class="text-[10.5px] leading-snug text-ink-subtle">
                Sygemelding og henteaftaler ændres i Aula.
              </p>
            </div>
          </article>
        );
      })}
    </section>
  );
}
