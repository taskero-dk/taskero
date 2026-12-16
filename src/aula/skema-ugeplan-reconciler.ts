import {
  actionMatchesChild,
  collectDocSignalsIntoSink,
  collectSkemaTextSignals,
  dedupeActions,
  deriveTimetableGearFallbacks,
  type ExtractedAction,
  extractExplicitDates,
  extractUgeplanTimetableLessons,
  getIsoWeekForDate,
  hasSubstantiveDailyContent,
  isCancelledTimetableLesson,
  isDayOffText,
  isExcursionText,
  isThemeWeekText,
  PE_STRICT_SKEMA_RE,
  parseDanishDate,
  partitionUgeplanSections,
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

const EXPLICIT_PE_REPLACEMENT_RE =
  /(?:(?:^|[^a-zæøå])(?:idræt|idr|gymnastik\w*)\s+(?:udgår|erstattes|bliver\s+til|er\s+byttet|byttes\s+med)|i\s+stedet\s+for\s+(?:idræt|gymnastik\w*)|(?:udgår|erstattes\s+af|byttet\s+med)[^.!?\n]{0,30}(?:^|[^a-zæøå])(?:idræt|gymnastik\w*))/i;

export interface ReconcileSkemaParams {
  todayIso: string;
  calendarLessons: TimetableLesson[];
  calendarOffDates?: Array<{ child?: string; date: string }>;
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
    offDates: [...(params.calendarOffDates ?? [])],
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

/** Records suppressedGearKeys ONLY for explicit PE replacement phrases (not silent omissions). */
function collectExplicitPeReplacementKeys(params: {
  todayIso: string;
  calendarLessons: TimetableLesson[];
  docsByChildWeek: Map<string, UgeplanDocument[]>;
  threads?: AulaThreadItem[];
  posts?: AulaPostItem[];
  suppressedGearKeys: Set<string>;
}): void {
  const peLessons = params.calendarLessons.filter(
    (l) =>
      l.date >= params.todayIso &&
      !isCancelledTimetableLesson(l) &&
      PE_STRICT_SKEMA_RE.test(l.subject),
  );
  if (peLessons.length === 0) return;

  const explicitRepl: Array<{
    child?: string;
    date?: string;
    isoWeek?: string;
  }> = [];
  const scanText = (
    text: string,
    child: string | undefined,
    anchor: string,
    weekStartIso: string | undefined,
    baseIsoWeek: string,
    fallbackDate?: string,
  ) => {
    for (const seg of text.split(/\n+|(?<=[.!?])\s+/)) {
      if (!EXPLICIT_PE_REPLACEMENT_RE.test(seg)) continue;
      const segDate =
        extractExplicitDates(seg, anchor)[0] ??
        parseDanishDate(seg, anchor, weekStartIso) ??
        fallbackDate;
      explicitRepl.push({
        child,
        ...(segDate ? { date: segDate } : { isoWeek: baseIsoWeek }),
      });
    }
  };

  for (const docs of params.docsByChildWeek.values()) {
    for (const doc of docs) {
      const monday = getMondayOfIsoWeek(doc.isoWeek) ?? params.todayIso;
      const { introBodies, dailySections } = partitionUgeplanSections(
        doc.sections,
        doc.plainText,
      );
      for (const intro of introBodies) {
        scanText(intro, doc.childName, monday, monday, doc.isoWeek);
      }
      for (const sec of dailySections) {
        const headDate = extractExplicitDates(sec.heading, monday)[0];
        scanText(
          `${sec.heading}\n${sec.body}`,
          doc.childName,
          monday,
          monday,
          doc.isoWeek,
          headDate,
        );
      }
    }
  }
  for (const t of params.threads ?? []) {
    const pub = toCopenhagenDateIso(t.publishedAt) ?? params.todayIso;
    const wk =
      getIsoWeekForDate(pub) ?? getIsoWeekForDate(params.todayIso) ?? "";
    scanText(
      `${t.subject}\n${t.bodyText}`,
      t.childName,
      pub,
      getMondayOfIsoWeek(wk),
      wk,
    );
  }
  for (const p of params.posts ?? []) {
    const pub = toCopenhagenDateIso(p.publishedAt) ?? params.todayIso;
    const wk =
      getIsoWeekForDate(pub) ?? getIsoWeekForDate(params.todayIso) ?? "";
    scanText(
      `${p.title}\n${p.bodyText}`,
      p.childName,
      pub,
      getMondayOfIsoWeek(wk),
      wk,
    );
  }

  for (const lesson of peLessons) {
    const isoWeek = getIsoWeekForDate(lesson.date);
    const matched = explicitRepl.some(
      (r) =>
        actionMatchesChild(r.child, lesson.child) &&
        (r.date ? r.date === lesson.date : r.isoWeek === isoWeek),
    );
    if (matched) {
      const childKey = (lesson.child ?? "").trim().toLowerCase();
      params.suppressedGearKeys.add(`${childKey}|${lesson.date}|idraet`);
    }
  }
}

/** Reconciles Messages/Docs > Ugeplan + "Generelt om ugen" > Skoleskema and sorts by priority. */
export function reconcileSkemaAndUgeplan(params: ReconcileSkemaParams): {
  actions: ExtractedAction[];
  silentPeAlerts: ExtractedAction[];
  fallbacks: ExtractedAction[];
} {
  const { sink, docsByChildWeek } = collectAllSignals(params);
  const allOffDates = [
    ...sink.offDates,
    ...params.calendarLessons
      .filter((l) => isDayOffText(l.subject))
      .map((l) => ({ child: l.child, date: l.date })),
  ];
  const suppressedGearKeys = new Set<string>();
  const filteredExtracted = suppressLowerPriorityUgeGear(
    params.extractedActions,
    params.actionSourceMap,
    params.todayIso,
    allOffDates,
  );
  collectExplicitPeReplacementKeys({
    todayIso: params.todayIso,
    calendarLessons: params.calendarLessons,
    docsByChildWeek,
    threads: params.threads,
    posts: params.posts,
    suppressedGearKeys,
  });
  const silentPeAlerts: ExtractedAction[] = [];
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
    offDates: allOffDates,
    excursionDates: [
      ...sink.excursionDates,
      ...activeFixedLessons
        .filter((l) => isExcursionText(l.subject))
        .map((l) => ({ child: l.child, date: l.date })),
    ],
    suppressedGearKeys,
    cancelledRules: sink.cancelledRules,
  };
  const isSupp = (p?: string) =>
    p === "Huskelisten" || p === "EasyIQ Opgaver" ? 1 : 0;
  const orderedDocs = [...params.weekPlanDocs].sort(
    (a, b) => isSupp(a.provider) - isSupp(b.provider),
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
