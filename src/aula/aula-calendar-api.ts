import { addDaysIso, dedupeActions } from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  AulaChild,
  ClassmateBirthday,
  TaskeroAppState,
} from "../types.ts";
import { parseCalendarEventsAndMeetings } from "./aula-calendar-parser.ts";
import {
  computeUpcomingBirthdays,
  parseVacationRegistrations,
} from "./aula-presence-bday-parser.ts";
import { inspectAulaHttpResponse } from "./sync-diagnostics.ts";

export async function fetchCalendarData(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  children: AulaChild[];
  todayIso: string;
}) {
  const childIdsNum = params.children
    .map((c) => Number(c.id))
    .filter((n) => Number.isFinite(n));
  const allEvents: Array<Record<string, unknown>> = [];
  const warnings = new Set<string>();
  let eventsDegraded = false;
  let importantDegraded = false;
  let meetingsDegraded = false;
  let vacationDegraded = false;

  if (childIdsNum.length > 0) {
    const chunks = [
      { start: params.todayIso, end: addDaysIso(params.todayIso, 48) },
      {
        start: addDaysIso(params.todayIso, 48),
        end: addDaysIso(params.todayIso, 96),
      },
    ];
    for (const chunk of chunks) {
      const res = await params.bridge.aulaHttpRequest({
        url: `${params.apiUrl}/?method=calendar.getEventsByProfileIdsAndResourceIds`,
        method: "POST",
        attachAulaToken: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          instProfileIds: childIdsNum,
          resourceIds: [],
          start: `${chunk.start} 00:00:00.0000+0000`,
          end: `${chunk.end} 00:00:00.0000+0000`,
        }),
      });
      const check = inspectAulaHttpResponse(res, "Skema");
      if (!check.ok) {
        eventsDegraded = true;
        if (check.warning) warnings.add(check.warning);
        continue;
      }
      if (Array.isArray(check.json?.data)) {
        for (const item of check.json.data) {
          if (item && typeof item === "object") {
            allEvents.push(item as Record<string, unknown>);
          }
        }
      }
    }
  }

  const impRes = await params.bridge.aulaHttpRequest({
    url: `${params.apiUrl}/?method=calendar.getImportantDates&limit=30&includeToday=true`,
    method: "GET",
    attachAulaToken: true,
  });
  const impCheck = inspectAulaHttpResponse(impRes, "Vigtige datoer");
  if (!impCheck.ok) {
    importantDegraded = true;
    if (impCheck.warning) warnings.add(impCheck.warning);
  }
  const impList = Array.isArray(impCheck.json?.data)
    ? (impCheck.json.data as Array<Record<string, unknown>>)
    : [];
  const meetingIds = new Set<string>();
  for (const item of impList) {
    allEvents.push(item);
    if (
      (item.type === "school_home_meeting" ||
        item.type === "parental_meeting") &&
      item.id
    ) {
      meetingIds.add(String(item.id));
    }
  }

  for (const eid of [...meetingIds].slice(0, 5)) {
    const evRes = await params.bridge.aulaHttpRequest({
      url: `${params.apiUrl}/?method=calendar.getEventById&eventId=${encodeURIComponent(eid)}`,
      method: "GET",
      attachAulaToken: true,
    });
    const evCheck = inspectAulaHttpResponse(evRes, "Samtaledetaljer");
    if (!evCheck.ok) {
      meetingsDegraded = true;
      if (evCheck.warning) warnings.add(evCheck.warning);
      continue;
    }
    if (evCheck.json?.data && typeof evCheck.json.data === "object") {
      allEvents.push(evCheck.json.data as Record<string, unknown>);
    }
  }

  const vacQuery = params.children
    .map((c) => `childIds[]=${encodeURIComponent(c.id)}`)
    .join("&");
  let vacActions: ReturnType<typeof parseVacationRegistrations> = [];
  if (vacQuery) {
    const vacRes = await params.bridge.aulaHttpRequest({
      url: `${params.apiUrl}/?method=presence.getVacationRegistrationsByChildren&${vacQuery}`,
      method: "GET",
      attachAulaToken: true,
    });
    const vacCheck = inspectAulaHttpResponse(vacRes, "Ferieregistrering");
    if (!vacCheck.ok) {
      vacationDegraded = true;
      if (vacCheck.warning) warnings.add(vacCheck.warning);
    } else {
      vacActions = parseVacationRegistrations(
        vacCheck.json?.data,
        params.children,
        params.todayIso,
      );
    }
  }

  const parsed = parseCalendarEventsAndMeetings({
    events: allEvents,
    children: params.children,
    todayIso: params.todayIso,
  });
  const degraded =
    eventsDegraded || importantDegraded || meetingsDegraded || vacationDegraded;
  return {
    ...parsed,
    calendarActions: [...parsed.calendarActions, ...vacActions],
    degraded,
    eventsDegraded,
    meetingsDegraded,
    vacationDegraded,
    warnings: [...warnings],
  };
}

const compareBirthdays = (a: ClassmateBirthday, b: ClassmateBirthday) =>
  a.daysUntil - b.daysUntil ||
  a.nextDateIso.localeCompare(b.nextDateIso) ||
  a.name.localeCompare(b.name);

function rebuildCachedBirthdays(
  items: ClassmateBirthday[],
  childName: string,
  todayIso: string,
) {
  return computeUpcomingBirthdays({
    contacts: items.map((b) => {
      const yr = Number(b.nextDateIso.slice(0, 4));
      const birthYear =
        b.turningAge && b.turningAge > 0 && Number.isFinite(yr)
          ? yr - b.turningAge
          : 1900;
      return {
        name: b.name,
        birthday: `${birthYear}${b.nextDateIso.slice(4)}`,
        profileId: b.profileId,
      };
    }),
    childName,
    todayIso,
  });
}

export async function fetchBirthdaysForChildren(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  children: AulaChild[];
  todayIso: string;
  cache: Record<string, { fetchedAt: number; items: ClassmateBirthday[] }>;
}) {
  const allBirthdays: ClassmateBirthday[] = [];
  const allActions: ReturnType<typeof computeUpcomingBirthdays>["actions"] = [];
  const nextCache = { ...params.cache };
  const warnings = new Set<string>();
  let degraded = false;
  const now = Date.now();

  for (const child of params.children) {
    if (!child.classGroupId) continue;
    const cached = nextCache[child.classGroupId];
    if (cached && now - cached.fetchedAt < 24 * 3600_000) {
      const rebuilt = rebuildCachedBirthdays(
        cached.items,
        child.firstName,
        params.todayIso,
      );
      allBirthdays.push(...rebuilt.birthdays);
      allActions.push(...rebuilt.actions);
      continue;
    }

    const contacts: Array<{
      name: string;
      birthday: string;
      profileId: string;
    }> = [];
    const seenProfiles = new Set<string>();
    let childFailed = false;
    for (let page = 1; page <= 25; page += 1) {
      const res = await params.bridge.aulaHttpRequest({
        url:
          `${params.apiUrl}/?method=profiles.getContactlist&groupId=${encodeURIComponent(child.classGroupId)}` +
          `&filter=child&field=name&page=${page}&order=asc`,
        method: "GET",
        attachAulaToken: true,
      });
      const check = inspectAulaHttpResponse(res, "Fødselsdage");
      if (!check.ok) {
        childFailed = true;
        degraded = true;
        if (check.warning) warnings.add(check.warning);
        break;
      }
      const list = Array.isArray(check.json?.data)
        ? (check.json.data as Array<Record<string, unknown>>)
        : [];
      if (list.length === 0) break;
      let addedOnPage = 0;
      for (const c of list) {
        if (c.role !== "child" || !c.birthday || !c.fullName) continue;
        const profileId = String(c.profileId ?? c.fullName);
        if (seenProfiles.has(profileId)) continue;
        seenProfiles.add(profileId);
        addedOnPage += 1;
        contacts.push({
          profileId,
          name: String(c.fullName),
          birthday: String(c.birthday),
        });
      }
      if (addedOnPage === 0) break;
    }

    if (childFailed) {
      if (cached) {
        const rebuilt = rebuildCachedBirthdays(
          cached.items,
          child.firstName,
          params.todayIso,
        );
        allBirthdays.push(...rebuilt.birthdays);
        allActions.push(...rebuilt.actions);
      }
      continue;
    }

    const computed = computeUpcomingBirthdays({
      contacts,
      childName: child.firstName,
      todayIso: params.todayIso,
    });
    nextCache[child.classGroupId] = {
      fetchedAt: now,
      items: computed.birthdays,
    };
    allBirthdays.push(...computed.birthdays);
    allActions.push(...computed.actions);
  }

  allBirthdays.sort(compareBirthdays);
  return {
    birthdays: allBirthdays,
    actions: allActions,
    birthdayCache: nextCache,
    degraded,
    warnings: [...warnings],
  };
}

/** Preserves cached live lessons, meetings, birthdays, and calendar actions on transient Aula glitches. */
export function resolveCalendarAndBirthdayFallback(params: {
  canPreserveLive: boolean;
  todayIso: string;
  prevState: TaskeroAppState;
  calData: Awaited<ReturnType<typeof fetchCalendarData>>;
  bdayData: Awaited<ReturnType<typeof fetchBirthdaysForChildren>>;
}) {
  const { canPreserveLive, todayIso, prevState, calData, bdayData } = params;
  const freshDates = new Set(calData.lessons.map((l) => l.date));
  const cachedFutureLessons = prevState.lessons.filter(
    (l) => l.date >= todayIso && !freshDates.has(l.date),
  );
  const lessons =
    calData.eventsDegraded && canPreserveLive
      ? calData.lessons.length === 0
        ? prevState.lessons.filter((l) => l.date >= todayIso)
        : [...calData.lessons, ...cachedFutureLessons]
      : calData.lessons;
  const meetings =
    (calData.eventsDegraded || calData.meetingsDegraded) &&
    canPreserveLive &&
    calData.meetings.length === 0 &&
    prevState.meetings.length > 0
      ? prevState.meetings
      : calData.meetings;
  const birthdays = (
    bdayData.degraded &&
    canPreserveLive &&
    bdayData.birthdays.length === 0 &&
    prevState.birthdays.length > 0
      ? prevState.birthdays
      : bdayData.birthdays
  )
    .slice()
    .sort(compareBirthdays);
  const cachedCalActions = canPreserveLive
    ? prevState.actions.filter((a) => {
        if (a.source !== "calendar") return false;
        const latest =
          a.deadline && (!a.date || a.deadline > a.date) ? a.deadline : a.date;
        if (latest && latest < todayIso) return false;
        if (a.type === "foedselsdag") {
          return bdayData.degraded && bdayData.actions.length === 0;
        }
        return calData.eventsDegraded || calData.vacationDegraded;
      })
    : [];
  return {
    lessons,
    meetings,
    birthdays,
    offDates: calData.offDates,
    calendarActions: dedupeActions([
      ...calData.calendarActions,
      ...bdayData.actions,
      ...cachedCalActions,
    ]),
    degraded: (calData.degraded || bdayData.degraded) && canPreserveLive,
  };
}
