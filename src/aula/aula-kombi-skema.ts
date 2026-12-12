import {
  actionMatchesChild,
  addDaysIso,
  collectDocSignalsIntoSink,
  collectSkemaTextSignals,
  type ExtractedAction,
  extractExplicitDates,
  getIsoWeekForDate,
  hasSubstantiveDailyContent,
  isCancellationText,
  isThemeWeekText,
  PE_STRICT_SKEMA_RE,
  PE_UGEPLAN_PRESENCE_RE,
  parseDanishDate,
  partitionUgeplanSections,
  type UgeplanSignalSink,
} from "skole-parser";
import type {
  AulaPostItem,
  AulaThreadItem,
  UgeplanDocument,
} from "../types.ts";
import { toCopenhagenDateIso } from "./aula-text-utils.ts";

const TIME_RE =
  /^(?:kl\.?\s*)?(\d{1,2}:\d{2})(?:\s*[-–]\s*(\d{1,2}:\d{2}))?(?:\s+(.+))?$/i;
const CHANGE_CUE_RE =
  /(?:^|[^a-zæøå0-9_])(?:udgår|aflyst|erstattes|ændr[a-zæøå]*)(?=$|[^a-zæøå0-9_])/i;
const DOC_REF_RE =
  /(?:^|[^a-zæøå0-9_])(?:årgangsplan[a-zæøå]*|årsplan[a-zæøå]*|vedhæft[a-zæøå]*|bilag|dokument[a-zæøå]*|pdf)(?=$|[^a-zæøå0-9_])/i;
const NO_CHANGE_RE = /(?<![\p{L}\d])ingen\s+ændr[a-zæøå]*(?=$|[^a-zæøå0-9_])/iu;
const REP_RE =
  /(?<![\p{L}\d])([a-zæøå][a-zæøå0-9/\s-]{1,30}?)\s+i\s+stedet\s+for\s+([a-zæøå][a-zæøå0-9/\s-]{1,30}?)(?=$|[.!?\n,])/iu;
const TIMED_RE =
  /^(?:(?:mandag|tirsdag|onsdag|torsdag|fredag)\s*(?:\d{1,2}[/.]\d{1,2})?\s*[:·-]?\s*)?(?:kl\.?\s*)?(\d{1,2}[:.]\d{2})\s*[-–]\s*(\d{1,2}[:.]\d{2})\s*[:·-]?\s*(.+)$/i;
const DAY_RE =
  /^(?:(mandag|tirsdag|onsdag|torsdag|fredag)\s*(?:d\.?\s*\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?\.?)?|(\d{4}-\d{2}-\d{2}))(?:\s*[·:-]\s*(.*))?$/i;
const SUBJ_RE =
  /(?:^|[^a-zæøå0-9_])(dansk|matematik|engelsk|idræt|musik|billedkunst|kristendom|historie|svømning|udeskole|bibliotek|håndværk(?:\s+og\s+design)?|madkundskab|natur\/teknologi|børnehaveklasse|tysk|fransk|biologi|geografi|samfundsfag|fysik(?:\/kemi)?|klassens\s+tid)(?=$|[^a-zæøå0-9_])/i;
const W_THEME = "Temauge — fast skema afviger";
const W_PE = "Ingen idræt i ugeplanen";
const W_DOC = "Udgår · se årgangsplan / dokument";

export interface ParsedLessonNote {
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  isVikar: boolean;
  vikarText: string | null;
  isCancelled: boolean;
  isAllDay?: boolean;
}
export type KombiWarning = {
  kind: "theme_week" | "silent_pe" | "doc_exception";
  text: string;
};
export interface KombiLessonLike extends ParsedLessonNote {
  child?: string;
  date: string;
  subject: string;
  overriddenByUgeplan?: boolean;
  displaySubject?: string;
  overrideReason?: string;
}
type Slot = [string | undefined, string, string, string, string];
type Rep = [string | undefined, string, string, string];
type Sig = [string | undefined, string | undefined, string];

const ck = (c?: string) => (c ?? "").trim().toLowerCase();
const ns = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
export const padHm = (hm: string) => {
  const [h = "0", m = "0"] = hm.split(/[:.]/);
  return `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
};
export const toMinutes = (hm: string) => {
  const [h = "0", m = "0"] = hm.split(":");
  return Number(h) * 60 + Number(m);
};

/** Extracts time range, room/location, substitute flag, cancellation, and all-day flag from `lesson.note`. */
export function parseLessonNote(note?: string): ParsedLessonNote {
  const out: ParsedLessonNote = {
    startTime: null,
    endTime: null,
    location: null,
    isVikar: false,
    vikarText: null,
    isCancelled: false,
  };
  const locs: string[] = [];
  for (const raw of (note ?? "").split("·")) {
    const seg = raw.trim();
    if (!seg) continue;
    if (/^(?:aflyst|cancelled)$/i.test(seg)) out.isCancelled = true;
    else if (/^(?:heldags|hele\s+dagen|all[- ]?day)$/i.test(seg))
      out.isAllDay = true;
    else if (/^vikar(?:\s*:.*)?$/i.test(seg)) {
      out.isVikar = true;
      out.vikarText = seg;
    } else {
      const tm = TIME_RE.exec(seg);
      if (tm?.[1]) {
        out.startTime = padHm(tm[1]);
        out.endTime = tm[2] ? padHm(tm[2]) : null;
        if (out.startTime === "00:00" && out.endTime && out.endTime >= "23:00")
          out.isAllDay = true;
        if (tm[3]?.trim()) locs.push(tm[3].trim());
      } else locs.push(seg);
    }
  }
  out.location = locs.join(" · ") || null;
  return out;
}

const getDate = (t: string, mon: string) =>
  extractExplicitDates(t, mon)[0] ?? parseDanishDate(t, mon, mon);
const hitSig = (s: Sig, subj: string, d: string) =>
  (!s[1] || s[1] === d) &&
  (s[2].toLowerCase().includes(ns(subj)) || !SUBJ_RE.test(s[2]));
const hitDocEx = (s: Sig, subj: string, d: string) =>
  s[1] === d && SUBJ_RE.test(s[2]) && s[2].toLowerCase().includes(ns(subj));
const isDocExceptionLine = (seg: string) =>
  CHANGE_CUE_RE.test(seg) && DOC_REF_RE.test(seg) && !NO_CHANGE_RE.test(seg);

function splitSentences(line: string): string[] {
  const dot = "\uE000";
  const masked = line
    .replace(/(?<![\p{L}\d])(d|kl|nr|su|ca|fx|evt|pga)\./giu, `$1${dot}`)
    .replace(
      /(?<=\d)\.(?=\s*(?:jan|feb|mar|apr|maj|jun|jul|aug|sep|okt|nov|dec|\d))/gi,
      dot,
    )
    .replace(/(?<=\d)\.(?=\d)/g, dot);
  return masked
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replaceAll(dot, ".").trim())
    .filter(Boolean);
}

function pushLineDocEx(
  t: string,
  d: string | null,
  child: string | undefined,
  mon: string,
  sun: string | null,
  docsEx: Sig[],
) {
  for (const seg of splitSentences(t)) {
    if (!isDocExceptionLine(seg)) continue;
    const sd = getDate(seg, mon) ?? d ?? undefined;
    if (!sun || !sd || (sd >= mon && sd <= sun)) docsEx.push([child, sd, seg]);
  }
}

function scanDoc(
  doc: UgeplanDocument,
  mon: string,
  exp: (s: string) => string,
  slots: Slot[],
  reps: Rep[],
  docsEx: Sig[],
) {
  const part = partitionUgeplanSections(doc.sections, doc.plainText);
  const c = doc.childName;
  const secs = [
    ...part.introBodies.map((b) => ({ h: "", b })),
    ...part.dailySections.map((s) => ({
      h: s.heading,
      b: `${s.heading}\n${s.body}`,
    })),
  ];
  for (const { h, b } of secs) {
    let cur = h ? getDate(h, mon) : null;
    for (const raw of b.split(/\r?\n/)) {
      const t = raw.trim();
      if (!t) continue;
      const dm = DAY_RE.exec(t);
      if (dm && !TIMED_RE.test(t)) {
        cur = getDate(t, mon) ?? cur;
        if (!dm[3]?.trim()) continue;
      }
      const d = getDate(t, mon) ?? cur;
      pushLineDocEx(t, d, c, mon, null, docsEx);
      if (!d) continue;
      const rm = REP_RE.exec(t);
      if (rm?.[1] && rm[2]) reps.push([c, d, exp(rm[2]), exp(rm[1])]);
      const tm = TIMED_RE.exec(t);
      if (tm?.[1] && tm[2] && tm[3])
        slots.push([
          c,
          d,
          padHm(tm[1]),
          padHm(tm[2]),
          exp(tm[3].replace(/\s+i\s+stedet\s+for\s+.+$/i, "")),
        ]);
    }
  }
}

function isSilentDocSet(cDocs: UgeplanDocument[]): boolean {
  if (
    !cDocs.some(
      (d) => d.provider !== "Huskelisten" && d.provider !== "EasyIQ Opgaver",
    )
  )
    return false;
  const txt = cDocs
    .map(
      (d) =>
        partitionUgeplanSections(d.sections, d.plainText).allMeaningfulText,
    )
    .join("\n");
  const wdN = (
    txt.match(
      /(?<![\p{L}\d])(mandag|tirsdag|onsdag|torsdag|fredag)(?![\p{L}\d])/giu,
    ) ?? []
  ).length;
  return (
    (hasSubstantiveDailyContent(cDocs) || (wdN >= 2 && txt.length >= 25)) &&
    !PE_UGEPLAN_PRESENCE_RE.test(txt)
  );
}

function pushMsg(
  it: AulaThreadItem | AulaPostItem,
  mon: string,
  sun: string,
  isoWeek: string,
  sink: UgeplanSignalSink,
  docsEx: Sig[],
) {
  const txt =
    "subject" in it
      ? `${it.subject}\n${it.bodyText}`
      : `${it.title}\n${it.bodyText}`;
  const anchor = toCopenhagenDateIso(it.publishedAt) ?? mon;
  collectSkemaTextSignals(
    {
      text: txt,
      child: it.childName,
      anchorToday: anchor,
      weekStartIso: mon,
      baseIsoWeek: getIsoWeekForDate(anchor) ?? isoWeek,
      allowNextShift: true,
    },
    sink,
  );
  const msgDates = extractExplicitDates(txt, mon);
  if (msgDates.length > 0 && msgDates.every((x) => x < mon || x > sun)) return;
  let cur: string | null = null;
  for (const raw of txt.split(/\r?\n/)) {
    const t = raw.trim();
    if (!t) continue;
    if (DAY_RE.test(t) && !TIMED_RE.test(t)) cur = getDate(t, mon) ?? cur;
    pushLineDocEx(t, getDate(t, mon) ?? cur, it.childName, mon, sun, docsEx);
  }
}

export function applyKombiSkemaOverlay<
  T extends KombiLessonLike,
  D extends { date: string; banners: T[]; lessons: T[] },
>(params: {
  days: D[];
  isoWeek: string;
  mondayIso: string;
  ugeplaner?: UgeplanDocument[];
  actions?: ExtractedAction[];
  threads?: AulaThreadItem[];
  posts?: AulaPostItem[];
  expandSubject: (raw: string) => string;
}): { days: D[]; warnings: KombiWarning[]; deviationCount: number } {
  const { days, isoWeek, mondayIso: mon, expandSubject: exp } = params;
  const sun = addDaysIso(mon, 6);
  const sink: UgeplanSignalSink = {
    themeWeeks: [],
    offDates: [],
    excursionDates: [],
    cancelledRules: [],
  };
  const docs = (params.ugeplaner ?? []).filter(
    (d) =>
      d.isoWeek === isoWeek ||
      d.sections.some(
        (s) => getIsoWeekForDate(s.heading.slice(0, 10)) === isoWeek,
      ),
  );
  const byCW = collectDocSignalsIntoSink(docs, mon, sink);
  const [slots, reps, docsEx, cancels, peActs]: [
    Slot[],
    Rep[],
    Sig[],
    Sig[],
    Sig[],
  ] = [[], [], [], [], []];
  for (const doc of docs) scanDoc(doc, mon, exp, slots, reps, docsEx);
  for (const a of params.actions ?? []) {
    const d = a.date && a.date >= mon && a.date <= sun ? a.date : a.deadline;
    if (!d || d < mon || d > sun) continue;
    const txt = `${a.title} ${a.quote}`;
    if (isThemeWeekText(txt)) sink.themeWeeks.push({ child: a.child, isoWeek });
    if (isDocExceptionLine(txt)) docsEx.push([a.child, d, txt]);
    if (/ingen idræt i ugeplanen/i.test(a.title))
      peActs.push([a.child, d, txt]);
    if (a.type === "tur" || (a.type === "aendring" && isCancellationText(txt)))
      cancels.push([a.child, d, txt]);
  }
  for (const it of [...(params.threads ?? []), ...(params.posts ?? [])])
    pushMsg(it, mon, sun, isoWeek, sink, docsEx);
  for (const c of sink.cancelledRules)
    if (!c.isoWeek || c.isoWeek === isoWeek)
      cancels.push([c.child, c.date, c.text]);
  const silentKids = new Set(
    [...byCW.entries()]
      .filter(([k, v]) => k.endsWith(`|${isoWeek}`) && isSilentDocSet(v))
      .map(([k]) => k.split("|")[0] ?? ""),
  );
  const themes = sink.themeWeeks.filter((t) => t.isoWeek === isoWeek);
  let deviationCount = 0;
  let hasSilentPe = peActs.length > 0;
  const annotate = (l: T, date: string): T => {
    const mc = (c?: string) => actionMatchesChild(c, l.child);
    const mark = (displaySubject: string, overrideReason: string): T => {
      deviationCount += 1;
      return {
        ...l,
        overriddenByUgeplan: true,
        displaySubject,
        overrideReason,
      };
    };
    const isTheme = themes.some((t) => mc(t.child));
    const [lEnd, lSt] = [
      toMinutes(l.endTime ?? l.startTime ?? "00:00"),
      toMinutes(l.startTime ?? "00:00"),
    ];
    const timed = l.startTime
      ? slots.find(
          (s) =>
            s[1] === date &&
            mc(s[0]) &&
            toMinutes(s[2]) < lEnd &&
            lSt < toMinutes(s[3]) &&
            ns(s[4]) !== ns(l.subject),
        )
      : undefined;
    if (timed) return mark(timed[4], `Ugeplan (fast: ${l.subject})`);
    const rep = reps.find(
      (r) => r[1] === date && mc(r[0]) && ns(l.subject).includes(ns(r[2])),
    );
    if (rep) return mark(rep[3], `Ugeplan (fast: ${l.subject})`);
    const silent =
      silentKids.has(ck(l.child)) ||
      peActs.some((p) => p[1] === date && mc(p[0]));
    if (
      !isTheme &&
      !l.isCancelled &&
      PE_STRICT_SKEMA_RE.test(l.subject) &&
      silent
    ) {
      hasSilentPe = true;
      return mark(l.subject, W_PE);
    }
    if (docsEx.some((d) => mc(d[0]) && hitDocEx(d, l.subject, date)))
      return mark(l.subject, W_DOC);
    if (isTheme) return mark(l.subject, W_THEME);
    return cancels.some((c) => mc(c[0]) && hitSig(c, l.subject, date))
      ? mark(l.subject, "Ændret ifølge ugeplan/besked")
      : l;
  };
  const mappedDays = days.map((d) => ({
    ...d,
    banners: d.banners.map((b) => annotate(b, d.date)),
    lessons: d.lessons.map((l) => annotate(l, d.date)),
  }));
  const warnings: KombiWarning[] = [];
  if (themes.length) warnings.push({ kind: "theme_week", text: W_THEME });
  if (hasSilentPe) warnings.push({ kind: "silent_pe", text: W_PE });
  if (docsEx.length) warnings.push({ kind: "doc_exception", text: W_DOC });
  return { days: mappedDays, warnings, deviationCount };
}
