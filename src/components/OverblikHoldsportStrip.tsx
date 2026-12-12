import { getChildrenWithUpcomingSport7Days } from "../holdsport/holdsport-mapper.ts";
import type {
  HoldsportActionButton,
  HoldsportActivity,
  HoldsportAttendanceStatus,
  HoldsportState,
} from "../holdsport/holdsport-types.ts";
import { formatShortDate } from "./week-grouping.ts";

export interface OverblikHoldsportStripProps {
  holdsportState: HoldsportState | null | undefined;
  todayIso: string;
  selectedChild: string;
  onRespond?: (
    activity: HoldsportActivity,
    action: HoldsportActionButton,
  ) => void;
}

const CATEGORY_BADGE: Record<
  HoldsportActivity["category"],
  { label: string; cls: string }
> = {
  traening: {
    label: "Træning",
    cls: "bg-tinted text-ink-muted border-hairline",
  },
  kamp: {
    label: "Kamp",
    cls: "bg-pine-soft text-pine-soft-ink border-pine-border",
  },
  staevne: {
    label: "Stævne",
    cls: "bg-ochre-tint text-ochre-ink border-ochre-border",
  },
  social: {
    label: "Arrangement",
    cls: "bg-brand-tint text-brand-tint-ink border-brand-border",
  },
  aflyst: {
    label: "Aflyst",
    cls: "bg-clay-tint text-clay-ink border-clay-border",
  },
};

function attendanceBadge(
  status: HoldsportAttendanceStatus,
): { label: string; cls: string } | null {
  switch (status) {
    case "attending":
      return { label: "Tilmeldt ✓", cls: "bg-ok-tint text-ok-ink" };
    case "declined":
      return { label: "Kan ikke", cls: "bg-tinted text-ink-muted" };
    case "available":
      return {
        label: "Til rådighed",
        cls: "bg-brand-tint text-brand-tint-ink",
      };
    case "picked_unanswered":
      return {
        label: "Udtaget · svar mangler",
        cls: "bg-clay-tint text-clay-ink",
      };
    default:
      return null;
  }
}

export function OverblikHoldsportStrip({
  holdsportState,
  todayIso,
  selectedChild,
  onRespond,
}: OverblikHoldsportStripProps) {
  const groups = getChildrenWithUpcomingSport7Days(
    holdsportState,
    todayIso,
    selectedChild,
  );
  // Ferie-stilhed (SPEC §2.3): hide completely when 0 activities in the next 7 days
  if (groups.length === 0) return null;

  return (
    <section
      aria-label="Fritid og sport (Holdsport)"
      class="paper-card space-y-2.5 rounded-[20px] border border-hairline bg-card p-3.5 text-ink"
    >
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <span class="inline-flex h-5 items-center rounded-md bg-pine-soft px-1.5 text-[10px] font-bold text-pine-soft-ink">
            Sport
          </span>
          <h3 class="font-display text-sm font-semibold tracking-[-0.012em] text-ink">
            Holdsport (næste 7 dage)
          </h3>
        </div>
        {holdsportState?.mode === "demo" && (
          <span class="rounded-full bg-ochre-tint px-2 py-0.5 text-[10px] font-semibold text-ochre-ink">
            Demo
          </span>
        )}
      </div>

      <div class="space-y-3">
        {groups.map((group) => (
          <div key={group.childName} class="space-y-1.5">
            <p class="text-[11px] font-semibold uppercase tracking-[0.03em] text-ink-subtle">
              {group.childName}
            </p>
            <div class="space-y-2">
              {group.activities.map((act) => {
                const badge = CATEGORY_BADGE[act.category];
                const att = attendanceBadge(act.attendanceStatus);
                const myTasks = act.tasks.filter((t) => t.assignedToProfile);
                const timeStr = act.pickupTime
                  ? `Mødetid ${act.pickupTime}`
                  : act.startTime
                    ? act.endTime
                      ? `${act.startTime}-${act.endTime}`
                      : act.startTime
                    : null;

                return (
                  <div
                    key={act.id}
                    class={`space-y-1.5 rounded-2xl border p-2.5 ${
                      act.cancelled
                        ? "border-clay-border bg-clay-tint/50"
                        : "border-hairline bg-tinted/60"
                    }`}
                  >
                    <div class="flex flex-wrap items-center justify-between gap-1.5">
                      <div class="flex min-w-0 items-center gap-1.5">
                        <span
                          class={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] font-semibold ${badge.cls}`}
                        >
                          {badge.label}
                        </span>
                        <span
                          class={`truncate text-xs font-semibold text-ink ${
                            act.cancelled ? "line-through opacity-75" : ""
                          }`}
                        >
                          {act.title}
                        </span>
                      </div>
                      <span class="tnum shrink-0 text-[11px] font-semibold text-ink-muted">
                        {formatShortDate(act.dateIso) ?? act.dateIso}
                      </span>
                    </div>

                    <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-ink-muted">
                      {timeStr && (
                        <span class="tnum font-medium">{timeStr}</span>
                      )}
                      {act.place && <span class="truncate">{act.place}</span>}
                      {att && (
                        <span
                          class={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${att.cls}`}
                        >
                          {att.label}
                        </span>
                      )}
                    </div>

                    {act.gearHint && (
                      <p class="text-[11px] text-ink-muted">{act.gearHint}</p>
                    )}

                    {myTasks.length > 0 && (
                      <p class="inline-flex items-center rounded-md bg-ochre-tint px-2 py-0.5 text-[10.5px] font-semibold text-ochre-ink">
                        Opgave: {myTasks.map((t) => t.title).join(", ")}
                      </p>
                    )}

                    {act.canRespond && act.actions.length > 0 && onRespond && (
                      <div class="flex flex-wrap gap-1.5 pt-1">
                        {act.actions.map((btn) => {
                          const isSelected =
                            (btn.kind === "attend" &&
                              act.attendanceStatus === "attending") ||
                            (btn.kind === "decline" &&
                              act.attendanceStatus === "declined") ||
                            (btn.kind === "available" &&
                              act.attendanceStatus === "available");
                          return (
                            <button
                              key={`${act.id}:${btn.kind}:${btn.label}`}
                              type="button"
                              onClick={() => onRespond(act, btn)}
                              class={`min-h-[32px] rounded-xl border px-2.5 py-1 text-[11px] font-semibold transition active:scale-95 ${
                                btn.isPayment
                                  ? "border-ochre-border bg-ochre-tint text-ochre-ink"
                                  : isSelected
                                    ? "border-pine bg-pine text-pine-ink"
                                    : "border-hairline bg-card text-ink hover:bg-tinted"
                              }`}
                            >
                              {btn.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
