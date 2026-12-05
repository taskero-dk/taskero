import {
  actionMatchesChild,
  collectDocSignalsIntoSink,
  collectSkemaTextSignals,
  dedupeActions,
  deriveTimetableGearFallbacks,
  type ExtractedAction,
  extractUgeplanTimetableLessons,
  getIsoWeekForDate,
  hashContent,
  hasSubstantiveDailyContent,
  isCancelledTimetableLesson,
  isDayOffText,
  isExcursionText,
  isThemeWeekText,
  LEAD_DAYS_BY_TYPE,
  PE_STRICT_SKEMA_RE,
  PE_UGEPLAN_PRESENCE_RE,
  partitionUgeplanSections,
  shouldSkipSilentPeDate,
  sortActionsByPriority,
  suppressLowerPriorityUgeGear,
  type TimetableLesson,
  UGEPLAN_GEAR_RULES,
  type UgeplanSignalSink,
} from "skole-parser";
import type {
  AulaPostItem,
  AulaThreadItem,
  ChildPresence,
  UgeplanDocument,
} from "../types.ts";
import { getMondayOfIsoWeek, toCopenhagenDateIso } from "./aula-text-utils.ts";
import type { ActionProvenance } from "./telemetry-types.ts";

export { hasSubstantiveDailyContent as hasSubstantiveDailyUgeplan };

export interface ReconcileSkemaParams {
  todayIso: string;
  calendarLessons: TimetableLesson[];
  weekPlanDocs: UgeplanDocument[];
  extractedActions: ExtractedAction[];
  threads?: AulaThreadItem[];
  posts?: AulaPostItem[];
  presence?: ChildPresence[];
  actionSourceMap: Record<string, string>;
  actionProducedBy: Record<string, ActionProvenance>;
}

function collectAllSignals(params: ReconcileSkemaParams): {
  sink: UgeplanSignalSink;
  docsByChildWeek: Map<string, UgeplanDocument[]>;
} {
  const sink: UgeplanSignalSink = {
    themeWeeks: [],
    offDates: [],
    excursionDates: [],
    cancelledRules: [],
  };
  for (const p of params.presence ?? []) {
    if (
      p.statusCode === 1 ||
      p.statusCode === 2 ||
      isDayOffText(p.statusLabel)
    ) {
      sink.offDates.push({ child: p.childName, date: params.todayIso });
    } else if (p.statusCode === 4 || isExcursionText(p.statusLabel)) {
      sink.excursionDates.push({ child: p.childName, date: params.todayIso });
    }
  }
  const docsByChildWeek = collectDocSignalsIntoSink(
    params.weekPlanDocs,
    params.todayIso,
    sink,
  );
  const msgs = [
    ...(params.threads ?? []).map((t) => ({
      child: t.childName,
      pub: toCopenhagenDateIso(t.publishedAt) ?? params.todayIso,
      text: `${t.subject}\n${t.bodyText}`,
    })),
    ...(params.posts ?? []).map((p) => ({
      child: p.childName,
      pub: toCopenhagenDateIso(p.publishedAt) ?? params.todayIso,
      text: `${p.title}\n${p.bodyText}`,
    })),
  ];
  for (const msg of msgs) {
    const baseIsoWeek =
      getIsoWeekForDate(msg.pub) ?? getIsoWeekForDate(params.todayIso) ?? "";
    collectSkemaTextSignals(
      {
        text: msg.text,
        child: msg.child,
        anchorToday: msg.pub,
        weekStartIso: getMondayOfIsoWeek(baseIsoWeek),
        baseIsoWeek,
        allowNextShift: true,
      },
      sink,
    );
  }
  for (const a of params.extractedActions) {
    if (a.date && isThemeWeekText(`${a.title} ${a.quote}`)) {
      const isoWeek = getIsoWeekForDate(a.date);
      if (isoWeek) sink.themeWeeks.push({ child: a.child, isoWeek });
    }
  }
  return { sink, docsByChildWeek };
}

function buildSilentPeAlerts(params: {
  todayIso: string;
  calendarLessons: TimetableLesson[];
  docsByChildWeek: Map<string, UgeplanDocument[]>;
  filteredExtracted: ExtractedAction[];
  sink: UgeplanSignalSink;
  suppressedGearKeys: Set<string>;
  actionSourceMap: Record<string, string>;
  actionProducedBy: Record<string, ActionProvenance>;
}): ExtractedAction[] {
  const peByChildWeek = new Map<string, TimetableLesson[]>();
  for (const lesson of params.calendarLessons) {
    if (
      lesson.date < params.todayIso ||
      isCancelledTimetableLesson(lesson) ||
      !PE_STRICT_SKEMA_RE.test(lesson.subject)
    ) {
      continue;
    }
    const isoWeek = getIsoWeekForDate(lesson.date);
    if (!isoWeek) continue;
    const key = `${(lesson.child ?? "").trim().toLowerCase()}|${isoWeek}`;
    const arr = peByChildWeek.get(key) ?? [];
    arr.push(lesson);
    peByChildWeek.set(key, arr);
  }
  const alerts: ExtractedAction[] = [];
  for (const [cwKey, peLessons] of peByChildWeek.entries()) {
    const [childKey = "", isoWeek = ""] = cwKey.split("|");
    const isTheme = params.sink.themeWeeks.some(
      (tw) =>
        tw.isoWeek === isoWeek &&
        actionMatchesChild(tw.child, peLessons[0]?.child),
    );
    if (isTheme) continue;
    const docs = params.docsByChildWeek.get(cwKey);
    if (!docs || !hasSubstantiveDailyContent(docs)) continue;
    const combined = docs
      .map(
        (d) =>
          partitionUgeplanSections(d.sections, d.plainText).allMeaningfulText,
      )
      .join("\n");
    if (PE_UGEPLAN_PRESENCE_RE.test(combined)) continue;
    const primaryDoc =
      docs.find((d) => d.provider !== "Huskelisten") ?? docs[0];
    const seenDates = new Set<string>();
    for (const lesson of peLessons) {
      if (seenDates.has(lesson.date)) continue;
      seenDates.add(lesson.date);
      if (
        shouldSkipSilentPeDate({
          child: lesson.child,
          date: lesson.date,
          isoWeek,
          filteredExtracted: params.filteredExtracted,
          sink: params.sink,
        })
      ) {
        continue;
      }
      params.suppressedGearKeys.add(`${childKey}|${lesson.date}|idraet`);
      const alert: ExtractedAction = {
        id: hashContent(
          `silent-pe-cancel|${lesson.child ?? ""}|${lesson.date}`,
        ),
        ...(lesson.child ? { child: lesson.child } : {}),
        source: "prose",
        date: lesson.date,
        deadline: null,
        type: "aendring",
        title: "Ingen idræt i ugeplanen (står i skemaet)",
        timePlace: lesson.note ?? null,
        rsvpPhone: null,
        mobilePayBox: null,
        amountDkk: null,
        url: null,
        quote:
          "Skoleskemaet viser idræt, men det mangler i ugeplanen — tjek ugeplanens intro (Generelt om ugen).",
        prepLeadDays: LEAD_DAYS_BY_TYPE.aendring,
        smsRsvpHref: null,
      };
      alerts.push(alert);
      params.actionSourceMap[alert.id] = primaryDoc
        ? `uge:${primaryDoc.id}`
        : "uge:reconciled";
      params.actionProducedBy[alert.id] = "heuristic";
    }
  }
  return alerts;
}

/** Reconciles Messages/Docs > Ugeplan + "Generelt om ugen" > Skoleskema and sorts by priority. */
export function reconcileSkemaAndUgeplan(params: ReconcileSkemaParams): {
  actions: ExtractedAction[];
  silentPeAlerts: ExtractedAction[];
  fallbacks: ExtractedAction[];
} {
  const { sink, docsByChildWeek } = collectAllSignals(params);
  const suppressedGearKeys = new Set<string>();
  const filteredExtracted = suppressLowerPriorityUgeGear(
    params.extractedActions,
    params.actionSourceMap,
    params.todayIso,
  );
  const silentPeAlerts = buildSilentPeAlerts({
    todayIso: params.todayIso,
    calendarLessons: params.calendarLessons,
    docsByChildWeek,
    filteredExtracted,
    sink,
    suppressedGearKeys,
    actionSourceMap: params.actionSourceMap,
    actionProducedBy: params.actionProducedBy,
  });
  const activeFixedLessons = params.calendarLessons.filter((lesson) => {
    if (isCancelledTimetableLesson(lesson)) return false;
    const isoWeek = getIsoWeekForDate(lesson.date);
    if (!isoWeek) return true;
    return !sink.themeWeeks.some(
      (tw) =>
        tw.isoWeek === isoWeek && actionMatchesChild(tw.child, lesson.child),
    );
  });
  const sharedFallbackOpts = {
    offDates: [
      ...sink.offDates,
      ...params.calendarLessons
        .filter((l) => isDayOffText(l.subject))
        .map((l) => ({ child: l.child, date: l.date })),
    ],
    excursionDates: [
      ...sink.excursionDates,
      ...activeFixedLessons
        .filter((l) => isExcursionText(l.subject))
        .map((l) => ({ child: l.child, date: l.date })),
    ],
    suppressedGearKeys,
    cancelledRules: sink.cancelledRules,
  };
  const orderedDocs = [...params.weekPlanDocs].sort(
    (a, b) =>
      (a.provider === "Huskelisten" ? 1 : 0) -
      (b.provider === "Huskelisten" ? 1 : 0),
  );
  const ugeplanFallbacks: ExtractedAction[] = [];
  for (const doc of orderedDocs) {
    const docLessons = extractUgeplanTimetableLessons(
      doc.plainText,
      getMondayOfIsoWeek(doc.isoWeek) ?? params.todayIso,
      doc.childName,
      doc.id,
    ).filter((l) => l.date >= params.todayIso);
    if (docLessons.length === 0) continue;
    const docFallbacks = deriveTimetableGearFallbacks(
      docLessons,
      [...filteredExtracted, ...silentPeAlerts, ...ugeplanFallbacks],
      {
        ...sharedFallbackOpts,
        source: "prose",
        gearRules: UGEPLAN_GEAR_RULES,
      },
    );
    for (const fb of docFallbacks) {
      ugeplanFallbacks.push(fb);
      params.actionSourceMap[fb.id] = `uge:${doc.id}`;
      params.actionProducedBy[fb.id] = "heuristic";
    }
  }
  const fixedFallbacks = deriveTimetableGearFallbacks(
    activeFixedLessons,
    [...filteredExtracted, ...silentPeAlerts, ...ugeplanFallbacks],
    sharedFallbackOpts,
  );
  for (const fb of fixedFallbacks) {
    params.actionSourceMap[fb.id] = "timetable";
    params.actionProducedBy[fb.id] = "timetable";
  }
  const fallbacks = [...ugeplanFallbacks, ...fixedFallbacks];
  const sourceContextByKey: Record<string, string> = {};
  for (const t of params.threads ?? []) {
    sourceContextByKey[`th:${t.threadId}`] =
      `${t.subject} ${t.bodyText.slice(0, 400)}`.trim();
  }
  for (const p of params.posts ?? []) {
    sourceContextByKey[`post:${p.postId}`] =
      `${p.title} ${p.bodyText.slice(0, 400)}`.trim();
  }
  const baseItems = dedupeActions(
    [...filteredExtracted, ...silentPeAlerts],
    undefined,
    {
      actionSourceMap: params.actionSourceMap,
      sourceContextByKey,
    },
  );
  const consumedBaseIdx = new Set<number>();
  const mergedFallbacks: ExtractedAction[] = [];
  for (const fb of fallbacks) {
    const hitIdx = baseItems.findIndex(
      (b, idx) =>
        !consumedBaseIdx.has(idx) && dedupeActions([b, fb]).length === 1,
    );
    if (hitIdx >= 0) {
      const baseItem = baseItems[hitIdx];
      consumedBaseIdx.add(hitIdx);
      mergedFallbacks.push(
        ...(baseItem ? dedupeActions([baseItem, fb]) : [fb]),
      );
    } else {
      mergedFallbacks.push(fb);
    }
  }
  const deduped = [
    ...baseItems.filter((_, idx) => !consumedBaseIdx.has(idx)),
    ...mergedFallbacks,
  ];
  return {
    actions: sortActionsByPriority(deduped, params.todayIso),
    silentPeAlerts,
    fallbacks,
  };
}
