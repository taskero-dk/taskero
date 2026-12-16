import {
  addDaysIso,
  extractExplicitDates,
  hashContent,
  isDanishSchoolHoliday,
  type TimetableLesson,
} from "skole-parser";
import type { UgeplanDocument } from "../types.ts";
import { getMondayOfIsoWeek } from "./aula-text-utils.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";
import {
  buildUgeplanView,
  normSourceText,
  type SourceLookupState,
  type SourceMessageView,
} from "./source-message-types.ts";

export interface SchoolDayHighlight {
  id: string;
  date: string;
  child?: string;
  title: string;
  source: "ugeplan" | "skema";
  ugeplanId?: string;
  quote?: string;
}

const WEEKDAYS = ["mandag", "tirsdag", "onsdag", "torsdag", "fredag"];
const WEEKDAY_G_RE =
  /(?<![\p{L}\d])(mandag|tirsdag|onsdag|torsdag|fredag)(?![\p{L}\d])/giu;
const PAST_WEEKDAY_RE =
  /(?<![\p{L}\d])i\s+(?:mandags|tirsdags|onsdags|torsdags|fredags|lørdags|søndags)(?![\p{L}\d])/iu;
const PAST_RECAP_RE =
  /(?<![\p{L}\d])(?:i\s+går|i\s+(?:mandags|tirsdags|onsdags|torsdags|fredags|lørdags|søndags)|vi\s+har\s+været|vi\s+var|vi\s+havde|har\s+haft|sidste\s+uge|forrige\s+uge|tak\s+for\s+(?:en|et|sidst))(?![\p{L}\d])/iu;
const HOMEWORK_RE =
  /(?<![\p{L}\d])(?:lektie\w*|læsebogen|læse\s+s\.?\s*\d+|side\s+\d+|opgave(?:r|bog)?\s+(?:i|til)(?![\p{L}\d])|tabeller|stavning|diktat|ugens\s+(?:bogstav|ord|tal))(?![\p{L}\d])|(?:^|\s)s\.\s*\d+(?![\p{L}\d])/iu;
const PARENT_OBLIGATION_RE =
  /(?<![\p{L}\d])(?:medbring\w*|pak\s+(?:ekstra|madpakke|regntøj|idrætstøj|svømmetøj|skøjter|drikkedunk|tøj|taske)|husk\s+(?:at\s+)?(?:medbringe|pakke|tage\s+.*med|madpakke|drikkedunk|regntøj|termotøj|gummistøvler|idrætstøj|svømmetøj|skøjter|hjelm|penge|saks|lim|bøger)|tag\s+\S+\s+med|aflever\w*|udfyld\w*|book\w*|s\.?\s*u\.?|senest\s+\d|tilmeld\w*|betal\w*|mobilepay|\d+\s*kr(?![\p{L}\d])|forældre(?:møde|kaffe|fest)|skole-?hjem-?samtale|aflyst\w*|skolefri|lukkedag|fridag|ferie|erstatningsfri)(?![\p{L}\d])/iu;
const ROUTINE_SUBJECT_RE =
  /^(?:dansk|matematik|engelsk|idræt|billedkunst|musik|kristendom(?:skundskab)?|natur\/teknologi|historie|håndværk\s+og\s+design|madkundskab|svømning|tysk|fransk|samfundsfag|geografi|biologi|fysik\/kemi|mini[-\s]?sfo|sfo|usu|understøttende\s+undervisning|børnehaveklassen?|stille\s+morgen|10(?:'er)?[-\s]?mad|12(?:'er)?[-\s]?mad|vælg\s+selv|trivsel(?:\/tirsdag\s+på\s+tværs)?|tirsdag\s+på\s+tværs|klassens\s+tid|faglig\s+fordybelse|bevægelse|pædagog|støtte|tima|vikar|lektion|bibliotek)$/i;
const SPECIAL_HIGHLIGHT_RE =
  /(?<![\p{L}\d])(?:(?:musik)?koncert\w*|juleværksted\w*|julemorgensang|julehygge|julegudstjeneste|julebag\w*|bagning\s+af\s+(?:pebernødder|småkager|julekager|boller)|adventssamling|adventshygge|fed\s+fredag|trivselsdag|motionsdag|emnedag|temadag|fagdag|projekt(?:dag|uge)|skolefest|nisserunde|nissefest|luciaoptog\w*|gå\s+lucia|biblioteksbesøg\w*|bibliotek\s+og\s+mini-?bib\w*|(?:gå|går|skal(?:\s+vi)?)\s+(?:på|i)\s+(?:skole)?biblioteket|teater(?:forestilling|besøg|stykke)?|skolebio(?![\p{L}\d])|biograf(?:tur|en)?|bio(?=\s|$|[·:-])|besøg\s+(?:i|på|af|fra)\s+(?!forældre)[a-zæøå0-9.-]+)(?![\p{L}\d])/iu;

const TITLE_DROP_RES: readonly RegExp[] = [
  /^(?:mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag)(?:\s+d\.?\s*\d{1,2}[./]\d{1,2})?\s*[:\-–]?\s*/i,
  /^(?:i\s+(?:januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december)|i\s+denne\s+uge|denne\s+uge|næste\s+uge)\s+/i,
  /^(?:skal\s+vi\s+(?:til|på|have|gå|se|lave)|vi\s+skal\s+(?:til|på|have|gå|se|lave)|går\s+vi\s+(?:på|til)|vi\s+går\s+(?:på|til)|er\s+(?:det|der)\s+|har\s+vi\s+|får\s+vi\s+)/i,
  /\s*kl\.?\s*\d{1,2}[.:]\d{2}(?:\s*[-–]\s*\d{1,2}[.:]\d{2})?\s*\.?$/i,
  /\s*(?:hver\s+)?(?:mandag|tirsdag|onsdag|torsdag|fredag)(?:\s*(?:,|og|samt)\s*(?:mandag|tirsdag|onsdag|torsdag|fredag))*\s*[.!…]*$/i,
  /\s*kl\.?\s*\d{1,2}[.:]\d{2}(?:\s*[-–]\s*\d{1,2}[.:]\d{2})?\s*$/i,
];

const TOPIC_MAP: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?<![\p{L}\d])(?:musik)?koncert(?![\p{L}\d])/u, "koncert"],
  [/(?<![\p{L}\d])lucia\w*/u, "lucia"],
  [/(?<![\p{L}\d])(?:jule)?morgensang(?![\p{L}\d])/u, "julemorgensang"],
  [/(?<![\p{L}\d])bibliotek\w*|mini-?bib(?![\p{L}\d])/u, "bibliotek"],
  [/(?<![\p{L}\d])juleværksted\w*/u, "julevaerksted"],
  [/(?<![\p{L}\d])juleklip\w*/u, "juleklip"],
  [
    /(?<![\p{L}\d])(?:julebag\w*|bagning\s+af\s+(?:pebernødder|småkager|julekager|boller))(?![\p{L}\d])/u,
    "julebag",
  ],
  [/(?<![\p{L}\d])fed\s+fredag(?![\p{L}\d])/u, "fed-fredag"],
  [/(?<![\p{L}\d])trivselsdag(?![\p{L}\d])/u, "trivselsdag"],
  [/(?<![\p{L}\d])motionsdag(?![\p{L}\d])/u, "motionsdag"],
  [/(?<![\p{L}\d])teater\w*/u, "teater"],
  [/(?<![\p{L}\d])(?:bio|biograf\w*|skolebio)(?![\p{L}\d])/u, "bio"],
];

const DOT_PH = "\uE000";

const splitDanishSentences = (text: string) =>
  text
    .replace(/(?<![\p{L}\d])(kl|d|nr|s|ca|m)\./giu, `$1${DOT_PH}`)
    .replace(
      /(?<=\d)\.(?=\s*(?:klasse\w*|[a-zæøå](?![\p{L}\d])|\d))/giu,
      DOT_PH,
    )
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((s) =>
      s
        .replaceAll(DOT_PH, ".")
        .replace(/^[-•*]\s*/, "")
        .trim(),
    )
    .filter(Boolean);

function stripRoutineSubjectPrefix(subject: string): string {
  const parts = subject.split(/\s*·\s*/).map((p) => p.trim());
  return parts.length > 1 && parts[0] && ROUTINE_SUBJECT_RE.test(parts[0])
    ? parts.slice(1).join(" · ").trim()
    : subject.trim();
}

function formatHighlightTitle(raw: string): string {
  let clean = raw;
  for (const re of TITLE_DROP_RES) clean = clean.replace(re, "");
  clean = clean
    .replace(/(?<![\p{L}\d])med\s+de\s+andre(?![\p{L}\d])/giu, "m.")
    .replace(/\s+/g, " ")
    .replace(/^[,:;\-–\s]+|[,:;\-–.\s]+$/g, "")
    .trim();
  if (!clean) return "";
  if (clean.length > 48) {
    const t = clean.replace(/\s+i\s+[^,]{8,}$/i, "").trim();
    clean =
      t.length >= 16 && t.length <= 48 ? t : `${clean.slice(0, 45).trimEnd()}…`;
  }
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}

function resolveTopicKey(title: string): string {
  const low = title.toLowerCase();
  const hit = TOPIC_MAP.find(([re]) => re.test(low));
  if (hit) return hit[1];
  return low
    .replace(
      /(?<![\p{L}\d])(?:i|på|med|m\.|til|og|de|andre|vi|skal|er|det|den|et|en)(?![\p{L}\d])/gu,
      " ",
    )
    .replace(/[^a-zæøå0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .slice(0, 4)
    .join("-");
}

const scoreHighlight = (h: SchoolDayHighlight) =>
  (h.source === "skema" ? 4 : 2) +
  (/(?<![\p{L}\d])med\s+\p{Lu}/u.test(h.title) ? 4 : 0) +
  (!/^musikkoncert(?![\p{L}\d])/iu.test(h.title) ? 2 : 0) +
  (h.title.length >= 14 && h.title.length <= 42 ? 2 : 0);

function resolveSectionDate(
  heading: string,
  weekMonday: string,
): string | null {
  const explicit = extractExplicitDates(heading, weekMonday)[0];
  if (explicit) return explicit;
  const wd =
    /(?<![\p{L}\d])(mandag|tirsdag|onsdag|torsdag|fredag)(?![\p{L}\d])/iu.exec(
      heading,
    )?.[1];
  const off = wd ? WEEKDAYS.indexOf(wd.toLowerCase()) : -1;
  return off >= 0 ? addDaysIso(weekMonday, off) : null;
}

function resolveSentenceDates(
  sentence: string,
  weekMonday: string,
  sectionDate: string | null,
): string[] {
  const wdSet = new Set<number>();
  for (const m of sentence
    .replace(PAST_WEEKDAY_RE, " ")
    .matchAll(WEEKDAY_G_RE)) {
    const off = m[1] ? WEEKDAYS.indexOf(m[1].toLowerCase()) : -1;
    if (off >= 0) wdSet.add(off);
  }
  const explicit = extractExplicitDates(sentence, weekMonday)[0];
  if (wdSet.size >= 2) {
    return [...wdSet].sort().map((off) => addDaysIso(weekMonday, off));
  }
  if (explicit) return [explicit];
  const only = wdSet.size === 1 ? [...wdSet][0] : undefined;
  return only !== undefined
    ? [addDaysIso(weekMonday, only)]
    : sectionDate
      ? [sectionDate]
      : [];
}

/** Extracts passive in-school highlights (no checkboxes/parent obligations) for `date >= todayIso`. */
export function extractSchoolDayHighlights(params: {
  ugeplaner: UgeplanDocument[];
  lessons: TimetableLesson[];
  todayIso: string;
}): SchoolDayHighlight[] {
  const raw: SchoolDayHighlight[] = [];
  for (const doc of params.ugeplaner) {
    const weekMonday = getMondayOfIsoWeek(doc.isoWeek);
    const sections =
      doc.sections.length > 0
        ? doc.sections
        : [{ heading: "", body: doc.plainText }];
    for (const sec of sections) {
      const sectionDate = resolveSectionDate(sec.heading, weekMonday);
      for (const s of splitDanishSentences(sec.body)) {
        if (
          PAST_RECAP_RE.test(s) ||
          HOMEWORK_RE.test(s) ||
          PARENT_OBLIGATION_RE.test(s) ||
          !SPECIAL_HIGHLIGHT_RE.test(s)
        ) {
          continue;
        }
        const title = formatHighlightTitle(s);
        if (!title || ROUTINE_SUBJECT_RE.test(title)) continue;
        for (const date of resolveSentenceDates(s, weekMonday, sectionDate)) {
          if (date < params.todayIso || isDanishSchoolHoliday(date)) continue;
          raw.push({
            id: hashContent(`hl|${doc.childName}|${date}|${title}`),
            date,
            ...(doc.childName ? { child: doc.childName } : {}),
            title,
            source: "ugeplan",
            ugeplanId: doc.id,
            quote: s,
          });
        }
      }
    }
  }
  for (const l of params.lessons) {
    if (
      l.date < params.todayIso ||
      isDanishSchoolHoliday(l.date) ||
      /(?<![\p{L}\d])aflyst(?![\p{L}\d])/iu.test(l.note ?? "")
    ) {
      continue;
    }
    const stripped = stripRoutineSubjectPrefix(l.subject);
    if (
      !stripped ||
      /^biologi(?![\p{L}\d])/iu.test(stripped) ||
      ROUTINE_SUBJECT_RE.test(stripped) ||
      PARENT_OBLIGATION_RE.test(stripped) ||
      !SPECIAL_HIGHLIGHT_RE.test(stripped)
    ) {
      continue;
    }
    const title = formatHighlightTitle(stripped);
    if (!title) continue;
    raw.push({
      id: hashContent(`hl-skema|${l.child ?? ""}|${l.date}|${title}`),
      date: l.date,
      ...(l.child ? { child: l.child } : {}),
      title,
      source: "skema",
      quote: l.note ? `${l.subject} (${l.note})` : l.subject,
    });
  }
  const deduped = new Map<string, SchoolDayHighlight>();
  for (const item of raw) {
    const key = `${(item.child ?? "").trim().toLowerCase()}|${item.date}|${resolveTopicKey(item.title)}`;
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, item);
    } else if (scoreHighlight(item) > scoreHighlight(prev)) {
      deduped.set(key, {
        ...item,
        ...(prev.ugeplanId
          ? { ugeplanId: prev.ugeplanId, quote: prev.quote ?? item.quote }
          : {}),
      });
    } else if (!prev.ugeplanId && item.ugeplanId) {
      deduped.set(key, {
        ...prev,
        ugeplanId: item.ugeplanId,
        quote: item.quote ?? prev.quote,
      });
    }
  }
  return [...deduped.values()].sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      (a.child ?? "").localeCompare(b.child ?? "", "da") ||
      a.title.localeCompare(b.title, "da"),
  );
}

/** Resolves a school-day highlight to its backing Ugeplan SourceMessageView when available. */
export function resolveHighlightSource(
  state: Pick<SourceLookupState, "ugeplaner" | "children">,
  highlight: SchoolDayHighlight,
  currentSelectedChild = "ALL",
): SourceMessageView | null {
  const byId = highlight.ugeplanId
    ? state.ugeplaner.find((u) => u.id === highlight.ugeplanId)
    : undefined;
  let matched: UgeplanDocument | undefined = byId;
  if (!matched) {
    const qNorm = normSourceText(highlight.quote ?? "");
    const tNorm = normSourceText(highlight.title);
    if (qNorm.length >= 10 || tNorm.length >= 8) {
      matched = state.ugeplaner.find((doc) => {
        if (
          highlight.child &&
          doc.childName &&
          !doesChildFilterMatch(doc.childName, highlight.child, false)
        ) {
          return false;
        }
        const haystack = normSourceText(
          `${doc.plainText}\n${doc.sections.map((s) => `${s.heading}\n${s.body}`).join("\n")}`,
        );
        return (
          (qNorm.length >= 10 && haystack.includes(qNorm)) ||
          (tNorm.length >= 8 && haystack.includes(tNorm))
        );
      });
    }
  }
  if (!matched) return null;
  return {
    ...buildUgeplanView(
      matched,
      state.children,
      byId ? "id" : "quote_match",
      currentSelectedChild,
    ),
    focusQuote: highlight.quote || highlight.title,
    focusTitle: highlight.title,
    focusDate: highlight.date,
  };
}
