import {
  addDaysIso,
  classifyItemType,
  type ExtractedAction,
  extractDeadlineFromText,
  extractExplicitDates,
  hashContent,
  isActionableCalendarEntry,
  LEAD_DAYS_BY_TYPE,
  type TimetableLesson,
  truncateActionTitle,
} from "skole-parser";
import type { AulaChild, MeetingItem } from "../types.ts";
import {
  classifyAndExpandAulaSubject,
  isCalendarOffDayTitle,
  isStructuralPlaceholderTitle,
  normalizeTimetableLessons,
  recordCalendarOffDaySpan,
  SKEMA_HORIZON_DAYS,
} from "./aula-skema-normalizer.ts";
import {
  getMondayOfIsoWeek,
  isAllDayTimeSpan,
  stripHtmlToText,
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "./aula-text-utils.ts";

type Rec = Record<string, unknown>;
const PREP_CUE_RE =
  /(?<![\p{L}\d])(?:udfyld\w*|forbered\w*|samtaleark|samtaleskema|spørgeskema|elevplan\w*)(?![\p{L}\d])/iu;
const HOLIDAY_CUE_RE =
  /(?<![\p{L}\d])(?:ferieregistrering|feriepasning|ferietilmelding|tilmeld\w*[^.!?\n]{0,25}ferie|pasning[^.!?\n]{0,25}ferie)(?![\p{L}\d])/iu;
const NON_LESSON_ALLDAY_RE =
  /(?<![\p{L}\d])(?:juleferie|vinterferie|efterårsferie|sommerferie|påskeferie|helligdag|lukkedag|forældremøde|bestyrelse|klassefest|auktion)(?![\p{L}\d])/iu;
const GEAR_RE = /idræt|svøm|udeskole/i;
const DEADLINE_LINE_RE =
  /(?:senest|inden|frist|deadline|udfyld|forbered|ferieregistrering|feriepasning|tilmeld)/i;
const EMPTY_LESSONS = { lessons: [], cancelledActions: [] };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const asRec = (v: unknown) => (v && typeof v === "object" ? (v as Rec) : null);
const asArr = (v: unknown) => (Array.isArray(v) ? (v as Rec[]) : []);
const readLoc = (ev: Rec): string | null =>
  str(asRec(ev.primaryResource)?.name) || str(ev.primaryResourceText) || null;

/** Returns true when an Aula calendar entry spans an entire day or is date-only. */
export function isAllDayCalendarEvent(
  ev: Rec,
  startRaw: string,
  endRaw?: string,
): boolean {
  return ev.allDay === true || isAllDayTimeSpan(startRaw, endRaw);
}

type Ctx = { all: AulaChild[]; todayIso: string; seen: Set<string> };

function mkAct(
  idKey: string,
  f: Partial<ExtractedAction> &
    Pick<ExtractedAction, "type" | "title" | "quote">,
): ExtractedAction {
  return {
    id: hashContent(idKey),
    source: "calendar",
    date: null,
    deadline: null,
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    prepLeadDays: LEAD_DAYS_BY_TYPE[f.type],
    smsRsvpHref: null,
    ...f,
    title: truncateActionTitle(f.title, 60),
  };
}

function extractPrep(
  ev: Rec,
  title: string,
  dateIso: string | null,
  targets: AulaChild[],
  todayIso: string,
): ExtractedAction[] {
  const fields = [
    title,
    ev.description,
    ev.note,
    ev.comment,
    ev.summary,
    asRec(ev.timeSlot)?.description,
  ];
  const text = fields
    .map((v) => stripHtmlToText(str(v)))
    .filter(Boolean)
    .join("\n");
  const isPrep = PREP_CUE_RE.test(text);
  const isHol = HOLIDAY_CUE_RE.test(text);
  if (!text || (!isPrep && !isHol)) return [];
  const lines = text.split(/\r?\n|(?<=[.!?])\s+/).map((s) => s.trim());
  const mon = dateIso ? getMondayOfIsoWeek(dateIso) : undefined;
  let dl =
    extractDeadlineFromText(text, todayIso) ??
    (mon ? extractDeadlineFromText(text, todayIso, mon) : null);
  if (!dl) {
    const re = isPrep ? PREP_CUE_RE : HOLIDAY_CUE_RE;
    const exp = extractExplicitDates(
      lines.find((s) => re.test(s)) ?? "",
      todayIso,
    )[0];
    if (exp && (!dateIso || exp < dateIso)) dl = exp;
  }
  if (!dl || dl < todayIso || (dateIso && dl > dateIso)) return [];
  const quote = lines.find((s) => DEADLINE_LINE_RE.test(s)) ?? title;
  const actTitle = isPrep
    ? /^udfyld|samtaleark/i.test(quote)
      ? `Udfyld samtaleark (${title})`
      : `Forbered ${title}`
    : /ferieregistrering/i.test(title)
      ? title
      : `Ferieregistrering: ${title}`;
  return (targets.length > 0 ? targets : [null]).map((c) =>
    mkAct(
      `cal-prep|${ev.id ?? title}|${dateIso ?? ""}|${c?.id ?? "all"}|${dl}`,
      {
        ...(c ? { child: c.firstName } : {}),
        date: dateIso ?? dl,
        deadline: dl,
        type: "svarfrist",
        title: actTitle,
        timePlace: readLoc(ev),
        url: "https://www.aula.dk",
        quote: quote.slice(0, 180),
      },
    ),
  );
}

function parseLessonEvent(
  ev: Rec,
  matched: AulaChild[],
  fallback: AulaChild[],
  todayIso: string,
): { lessons: TimetableLesson[]; cancelledActions: ExtractedAction[] } {
  const startRaw = str(ev.startDateTime);
  const dateIso = toCopenhagenDateIso(startRaw);
  const maxDate = addDaysIso(todayIso, SKEMA_HORIZON_DAYS);
  if (!dateIso || dateIso < todayIso || dateIso > maxDate) return EMPTY_LESSONS;
  const rawTitle = str(ev.title) || "Lektion";
  if (isStructuralPlaceholderTitle(rawTitle)) return EMPTY_LESSONS;
  const cls = classifyAndExpandAulaSubject(rawTitle);
  if (cls.kind === "drop") return EMPTY_LESSONS;
  const title = isCalendarOffDayTitle(rawTitle) ? rawTitle : cls.subject;
  const info = asRec(ev.lesson);
  const status = String(info?.lessonStatus ?? "").toLowerCase();
  const cancelled =
    ev.cancelled === true ||
    /cancel|aflyst/.test(status) ||
    cls.isCancelledHint;
  const parts = asArr(info?.participants);
  const subName = str(
    parts.find((p) => p.participantRole === "substituteTeacher")?.teacherName,
  );
  const isSub = status === "substitute" || subName.length > 0;
  const endRaw = str(ev.endDateTime);
  const allDay = isAllDayCalendarEvent(ev, startRaw, endRaw);
  const st = allDay ? null : toCopenhagenTime(startRaw);
  const et = allDay ? null : toCopenhagenTime(endRaw);
  const timeStr = allDay ? "Heldags" : st && et ? `${st}-${et}` : (st ?? "");
  const loc = readLoc(ev);
  const targets = matched.length > 0 ? matched : fallback.slice(0, 1);

  if (cancelled) {
    if (
      cls.kind === "aux_fallback" ||
      (dateIso > addDaysIso(todayIso, 7) && !GEAR_RE.test(title))
    ) {
      return EMPTY_LESSONS;
    }
    const tPart = allDay ? "Heldags" : timeStr ? `kl. ${timeStr}` : null;
    const tp = [tPart, loc].filter(Boolean).join(", ") || null;
    const q = `${title} er aflyst i skemaet${timeStr ? ` (${timeStr})` : ""}.`;
    return {
      lessons: [],
      cancelledActions: targets.map((c) =>
        mkAct(`lesson-cancel|${c.id}|${ev.id ?? title}|${dateIso}`, {
          child: c.firstName,
          date: dateIso,
          type: "aendring",
          title: `${title} aflyst`,
          timePlace: tp,
          quote: q,
        }),
      ),
    };
  }
  const vikar = isSub ? `Vikar${subName ? `: ${subName}` : ""}` : null;
  const note = [vikar, timeStr || null, loc].filter(Boolean).join(" · ");
  return {
    lessons: targets.map((c) => ({
      child: c.firstName,
      date: dateIso,
      subject: title,
      ...(note ? { note } : {}),
    })),
    cancelledActions: [],
  };
}

function parseMeetingEvent(
  ev: Rec,
  matched: AulaChild[],
  belongs: string[],
  ctx: Ctx,
): { meetings: MeetingItem[]; actions: ExtractedAction[] } {
  const { all, todayIso, seen } = ctx;
  const meetings: MeetingItem[] = [];
  const title = str(ev.title) || "Skole-hjem-samtale";
  const startRaw = str(ev.startDateTime);
  const endRaw = str(ev.endDateTime);
  const dateIso = toCopenhagenDateIso(startRaw);
  const loc = readLoc(ev);
  const teacher = str(ev.creatorName) || null;
  const ts = asRec(ev.timeSlot);
  const actions = extractPrep(ev, title, dateIso, matched, todayIso);
  const pushM = (
    key: string,
    c: AulaChild,
    booked: boolean,
    s = startRaw,
    e = endRaw || s,
  ) => {
    if (seen.has(key)) return;
    seen.add(key);
    meetings.push({
      id: key,
      title,
      childId: c.id,
      childName: c.firstName,
      booked,
      startIso: s,
      endIso: e,
      location: loc,
      teacher,
    });
  };
  if (!ts) {
    for (const c of matched)
      pushM(`${ev.id ?? title}|${c.id}|${startRaw}`, c, true);
    return { meetings, actions };
  }
  const byId = new Map(all.map((c) => [c.id, c]));
  const bookedIds = new Set<string>();
  for (const slot of asArr(ts.timeSlots)) {
    const idxList = asArr(slot.timeSlotIndexes);
    for (const ans of asArr(slot.answers)) {
      const cid = String(ans.concerningProfileId ?? "");
      const child = byId.get(cid);
      const picked = idxList[Number(ans.selectedTimeSlotIndex ?? -1)];
      if (!child || !picked) continue;
      bookedIds.add(cid);
      const s = String(picked.startTime ?? startRaw);
      const e = String(picked.endTime ?? endRaw ?? s);
      pushM(`${ev.id ?? title}|${cid}|${s}`, child, true, s, e);
    }
  }
  for (const c of matched.length > 0 ? matched : all) {
    if (
      bookedIds.has(c.id) ||
      (!belongs.includes(c.id) && !ev.requiresNewAnswer)
    )
      continue;
    pushM(`${ev.id ?? title}|${c.id}|unbooked`, c, false);
    const rawDl =
      typeof ev.responseDeadline === "string" ? ev.responseDeadline : startRaw;
    const dl = toCopenhagenDateIso(rawDl) ?? todayIso;
    if (dl >= todayIso) {
      actions.push(
        mkAct(`meeting-unbooked|${c.id}|${ev.id ?? title}`, {
          child: c.firstName,
          date: dateIso,
          deadline: dl,
          type: "svarfrist",
          title: `Book ${title}`,
          timePlace: loc,
          url: "https://www.aula.dk",
          quote: `Ikke booket endnu i Aula${teacher ? ` (${teacher})` : ""}.`,
        }),
      );
    }
  }
  return { meetings, actions };
}

export function parseCalendarEventsAndMeetings(params: {
  events: Rec[];
  children: AulaChild[];
  todayIso: string;
}): {
  lessons: TimetableLesson[];
  meetings: MeetingItem[];
  calendarActions: ExtractedAction[];
  offDates: Array<{ child?: string; date: string }>;
} {
  const { events, children, todayIso } = params;
  const lessons: TimetableLesson[] = [];
  const meetings: MeetingItem[] = [];
  const calendarActions: ExtractedAction[] = [];
  const offDates: Array<{ child?: string; date: string }> = [];
  const seenEvents = new Set<string>();
  const offDayKeys = new Set<string>();
  const byId = new Map(children.map((c) => [c.id, c]));
  const ctx: Ctx = { all: children, todayIso, seen: new Set() };
  const addOff = (s: string, e: string, m: AulaChild[]) =>
    recordCalendarOffDaySpan(s, e, m, todayIso, offDayKeys, offDates);

  for (const ev of events) {
    const type = String(ev.type ?? "");
    const title = str(ev.title);
    const startRaw = str(ev.startDateTime);
    const endRaw = str(ev.endDateTime);
    const dateIso = toCopenhagenDateIso(startRaw);
    const belongs = (
      Array.isArray(ev.belongsToProfiles) ? ev.belongsToProfiles : []
    ).map(String);
    const matched = belongs
      .map((id) => byId.get(id))
      .filter((c): c is AulaChild => Boolean(c));

    if (type === "lesson") {
      if (isCalendarOffDayTitle(title) && ev.cancelled !== true)
        addOff(startRaw, endRaw, matched);
      const r = parseLessonEvent(ev, matched, children, todayIso);
      lessons.push(...r.lessons);
      calendarActions.push(...r.cancelledActions);
      continue;
    }
    if (type === "school_home_meeting" || type === "parental_meeting") {
      const r = parseMeetingEvent(ev, matched, belongs, ctx);
      meetings.push(...r.meetings);
      calendarActions.push(...r.actions);
      continue;
    }
    if (title && isCalendarOffDayTitle(title) && ev.cancelled !== true)
      addOff(startRaw, endRaw, matched);
    const skip = !dateIso || dateIso < todayIso || !title;
    if (skip || isStructuralPlaceholderTitle(title)) continue;
    const prep = extractPrep(ev, title, dateIso, matched, todayIso);
    if (prep.length > 0) {
      calendarActions.push(...prep);
      continue;
    }
    const inHor = dateIso <= addDaysIso(todayIso, SKEMA_HORIZON_DAYS);
    const isOff =
      isCalendarOffDayTitle(title) || NON_LESSON_ALLDAY_RE.test(title);
    if (ev.allDay === true && inHor && !isOff) {
      const note = ["Heldags", readLoc(ev)].filter(Boolean).join(" · ");
      const kids = matched.length ? matched : [null];
      for (const c of kids) {
        const kid = c ? { child: c.firstName } : {};
        lessons.push({ ...kid, date: dateIso, subject: title, note });
      }
    }
    if (!isActionableCalendarEntry(title)) continue;
    const evKey = `${ev.id ?? title}|${dateIso}`;
    if (seenEvents.has(evKey)) continue;
    seenEvents.add(evKey);
    const child = matched.map((c) => c.firstName).join(" & ");
    const allDay = isAllDayCalendarEvent(ev, startRaw, endRaw);
    const st = allDay ? null : toCopenhagenTime(startRaw);
    const tp = allDay
      ? readLoc(ev) || null
      : [st ? `kl. ${st}` : null, readLoc(ev)].filter(Boolean).join(", ") ||
        null;
    const actionType = /(?<![\p{L}\d])erstatningsfri\w*/iu.test(title)
      ? "aendring"
      : classifyItemType(title);
    calendarActions.push(
      mkAct(`cal-ev|${evKey}|${child}`, {
        ...(child ? { child } : {}),
        date: dateIso,
        type: actionType,
        title,
        timePlace: tp,
        quote: title,
      }),
    );
  }
  const clean = normalizeTimetableLessons(lessons, { todayIso, offDayKeys });
  return { lessons: clean, meetings, calendarActions, offDates };
}
