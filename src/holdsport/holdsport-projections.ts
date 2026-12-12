import {
  addDaysIso,
  type ExtractedAction,
  extractHeuristicActions,
  hashContent,
} from "skole-parser";
import type { CalendarSlimEvent } from "../aula/calendar-events-model.ts";
import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import type { CalendarUpsertItem } from "../types.ts";
import type { HoldsportActivity, HoldsportState } from "./holdsport-types.ts";

function diffDaysIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T12:00:00Z`);
  const b = Date.parse(`${toIso}T12:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 999;
  return Math.round((b - a) / 86_400_000);
}

/** Noise hierarchy (SPEC §2.2): routine training stays calm unless cancelled, RSVP due, or task assigned. */
export function shouldPromoteActivityToOverblik(
  act: HoldsportActivity,
  todayIso: string,
): { promote: boolean; type: ExtractedAction["type"]; reason: string } {
  const daysUntil = diffDaysIso(todayIso, act.dateIso);
  if (daysUntil < 0) return { promote: false, type: "husk", reason: "past" };
  if (act.cancelled || act.category === "aflyst") {
    return { promote: true, type: "aendring", reason: "cancelled" };
  }
  const needsAnswer =
    act.canRespond &&
    (act.attendanceStatus === "unknown" ||
      act.attendanceStatus === "picked_unanswered");
  const isMajor =
    act.category === "kamp" ||
    act.category === "staevne" ||
    act.category === "social";
  if (needsAnswer && isMajor) {
    return { promote: true, type: "svarfrist", reason: "major_rsvp" };
  }
  if (needsAnswer && daysUntil <= 3) {
    return { promote: true, type: "svarfrist", reason: "training_rsvp_72h" };
  }
  if (act.tasks.some((t) => t.assignedToProfile) && daysUntil <= 7) {
    return { promote: true, type: "husk", reason: "volunteer_task" };
  }
  if (isMajor && daysUntil <= 4) {
    return {
      promote: true,
      type:
        act.category === "staevne" || act.category === "social"
          ? "tur"
          : "husk",
      reason: "major_upcoming",
    };
  }
  return { promote: false, type: "husk", reason: "routine_calm" };
}

function formatActivityTimePlace(act: HoldsportActivity): string | null {
  const parts: string[] = [];
  if (act.pickupTime) parts.push(`Mødetid ${act.pickupTime}`);
  else if (act.startTime) {
    parts.push(act.endTime ? `${act.startTime}-${act.endTime}` : act.startTime);
  }
  if (act.place) parts.push(act.place);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Projects active Holdsport events + volunteer tasks + sanitized notes into ExtractedAction[]. */
export function mapHoldsportToActions(
  state: HoldsportState | null | undefined,
  todayIso: string,
): ExtractedAction[] {
  if (!state || state.mode === "off") return [];
  const enabledProfiles = new Set(
    state.profiles.filter((p) => p.enabled).map((p) => p.profileId),
  );
  const actions: ExtractedAction[] = [];

  for (const act of state.activities) {
    if (enabledProfiles.size > 0 && !enabledProfiles.has(act.profileId)) {
      continue;
    }
    const decision = shouldPromoteActivityToOverblik(act, todayIso);
    if (!decision.promote) continue;
    const assignedTasks = act.tasks.filter((t) => t.assignedToProfile);
    const quoteParts = [
      act.teamName,
      act.gearHint,
      assignedTasks.length > 0
        ? `Opgave: ${assignedTasks.map((t) => t.title).join(", ")}`
        : null,
      act.comment,
    ].filter(Boolean);
    const titlePrefix =
      decision.reason === "cancelled"
        ? "Aflyst: "
        : decision.reason === "major_rsvp" ||
            decision.reason === "training_rsvp_72h"
          ? "Svar i Holdsport: "
          : decision.reason === "volunteer_task" && assignedTasks[0]
            ? `${assignedTasks[0].title}: `
            : "";

    actions.push({
      id: `hsact:${act.id}:${decision.reason}`,
      child: act.childName,
      source: "calendar",
      date: act.dateIso,
      deadline: decision.type === "svarfrist" ? act.dateIso : null,
      type: decision.type,
      title: `${titlePrefix}${act.title}`,
      timePlace: formatActivityTimePlace(act),
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      quote: quoteParts.join(" · ") || `Holdsport · ${act.teamName}`,
      prepLeadDays: act.category === "staevne" ? 3 : 1,
      smsRsvpHref: null,
    });
  }

  for (const note of state.notes) {
    if (enabledProfiles.size > 0 && !enabledProfiles.has(note.profileId)) {
      continue;
    }
    const extracted = extractHeuristicActions(
      `${note.title}\n${note.cleanText}`,
      {
        today: todayIso,
        child: note.childName ?? undefined,
        source: "post",
      },
    );
    for (const item of extracted) {
      actions.push({
        ...item,
        id: `hsnoteact:${hashContent(`${note.id}|${item.title}|${item.date ?? ""}`)}`,
      });
    }
  }
  return actions;
}

/** Converts Holdsport activities into slim calendar bars (routine + major) for CalendarEventsTab. */
export function mapHoldsportToCalendarEvents(
  state: HoldsportState | null | undefined,
  selectedChild = "ALL",
): CalendarSlimEvent[] {
  if (!state || state.mode === "off") return [];
  const enabledProfiles = new Set(
    state.profiles.filter((p) => p.enabled).map((p) => p.profileId),
  );
  const events: CalendarSlimEvent[] = [];
  for (const act of state.activities) {
    if (enabledProfiles.size > 0 && !enabledProfiles.has(act.profileId)) {
      continue;
    }
    if (!doesChildFilterMatch(act.childName, selectedChild, true)) continue;
    const kind: CalendarSlimEvent["kind"] = act.cancelled
      ? "aendring"
      : act.canRespond &&
          (act.attendanceStatus === "unknown" ||
            act.attendanceStatus === "picked_unanswered")
        ? "deadline"
        : act.category === "kamp" || act.category === "staevne"
          ? "tur"
          : "husk";
    const timeLabel = act.pickupTime
      ? `Mødetid ${act.pickupTime}`
      : act.startTime
        ? act.endTime
          ? `${act.startTime}-${act.endTime}`
          : act.startTime
        : null;
    const subtitleParts = [
      act.teamName,
      act.place,
      act.gearHint,
      act.attendanceStatus === "attending"
        ? "Tilmeldt"
        : act.attendanceStatus === "declined"
          ? "Kan ikke"
          : act.canRespond
            ? "Mangler svar"
            : null,
    ].filter(Boolean);

    events.push({
      id: `hscal:${act.id}`,
      dateIso: act.dateIso,
      kind,
      title: act.cancelled ? `Aflyst: ${act.title}` : act.title,
      child: act.childName,
      timeLabel,
      subtitle: subtitleParts.join(" · ") || "Holdsport",
      isRoutine: false,
      checked: act.attendanceStatus === "declined",
    });
  }
  return events;
}

export interface ChildUpcomingSportGroup {
  childName: string;
  activities: HoldsportActivity[];
}

/** Returns 7-day sport overview per child; hides children with 0 activities (ferie-stilhed, SPEC §2.3). */
export function getChildrenWithUpcomingSport7Days(
  state: HoldsportState | null | undefined,
  todayIso: string,
  selectedChild = "ALL",
): ChildUpcomingSportGroup[] {
  if (!state || state.mode === "off") return [];
  const endIso = addDaysIso(todayIso, 7);
  const enabledProfiles = new Set(
    state.profiles.filter((p) => p.enabled).map((p) => p.profileId),
  );
  const byChild = new Map<string, HoldsportActivity[]>();
  for (const act of state.activities) {
    if (enabledProfiles.size > 0 && !enabledProfiles.has(act.profileId)) {
      continue;
    }
    if (act.dateIso < todayIso || act.dateIso > endIso) continue;
    if (!doesChildFilterMatch(act.childName, selectedChild, true)) continue;
    const list = byChild.get(act.childName) ?? [];
    list.push(act);
    byChild.set(act.childName, list);
  }
  return Array.from(byChild.entries())
    .filter(([, acts]) => acts.length > 0)
    .map(([childName, activities]) => ({
      childName,
      activities: [...activities].sort(
        (a, b) =>
          a.dateIso.localeCompare(b.dateIso) ||
          (a.startTime ?? "99:99").localeCompare(b.startTime ?? "99:99"),
      ),
    }));
}

/** Maps Holdsport activities to phone calendar upserts ONLY when user opted in (default OFF, SPEC §2.5). */
export function mapHoldsportToPhoneCalendarUpserts(
  state: HoldsportState | null | undefined,
): CalendarUpsertItem[] {
  if (!state || state.mode === "off" || !state.syncToPhoneCalendar) return [];
  const enabledProfiles = new Set(
    state.profiles.filter((p) => p.enabled).map((p) => p.profileId),
  );
  return state.activities
    .filter(
      (a) =>
        !a.cancelled &&
        (enabledProfiles.size === 0 || enabledProfiles.has(a.profileId)),
    )
    .map((a) => ({
      externalId: `taskero-holdsport-${a.id}`,
      title: `[${a.childName}] ${a.title}`,
      description: [
        a.teamName,
        a.pickupTime ? `Mødetid: ${a.pickupTime}` : null,
        a.gearHint,
        a.comment,
      ]
        .filter(Boolean)
        .join("\n"),
      location: a.place,
      startIso: a.startTime ? `${a.dateIso}T${a.startTime}:00` : a.dateIso,
      endIso: a.endTime ? `${a.dateIso}T${a.endTime}:00` : null,
      allDay: !a.startTime,
      reminderDaysBefore:
        a.category === "kamp" || a.category === "staevne" ? 1 : 0,
    }));
}
