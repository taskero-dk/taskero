import {
  parseJsonObject,
  parseJsonUnknown,
  stripHtmlToText,
  toCopenhagenDateIso,
} from "./aula-text-utils.ts";

export interface EasyIqParseOptions {
  isAssignmentsWidget?: boolean;
}
type Sec = { heading: string; body: string };
type Obj = Record<string, unknown>;

export function isEasyIqVisible(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === "boolean") return val;
  const s = String(val).trim().toLowerCase();
  return s !== "false" && s !== "0" && s !== "no";
}

export function findJsonString(data: unknown, keys: string[]): string {
  const lowered = keys.map((k) => k.toLowerCase());
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findJsonString(item, keys);
      if (found) return found;
    }
    return "";
  }
  if (!data || typeof data !== "object") return "";
  for (const [k, v] of Object.entries(data as Obj)) {
    if (lowered.includes(k.toLowerCase()) && v !== undefined && v !== null) {
      const str = String(v).trim();
      if (str) return str;
    }
    const nested = findJsonString(v, keys);
    if (nested) return nested;
  }
  return "";
}

export function normalizeUtcIso(raw: unknown): string {
  const str = typeof raw === "string" ? raw.trim() : "";
  if (!str) return "";
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return `${str}Z`;
  return str;
}

const SKEMA_SIGNAL_TITLE_RE =
  /(?<![\p{L}\d])(?:idræt\w*|idr|gymnastik\w*|svøm\w*|udeskole\w*|bibliotek\w*|mini-?bib\w*|lejrskole\w*|skovtur\w*|udflugt\w*|ekskursion\w*|fagdag\w*|temadag\w*|temauge\w*|emnedag\w*|emneuge\w*|motionsdag\w*|juleklip\w*|aflyst|fri|ferie|lukket|syg|bio(?:graf\w*)?|teater\w*|museum\w*)(?![\p{L}\d])|\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}/iu;
const BARE_BHK_RE = /^(?:børnehaveklassen?|bh\.?\s*klasse|bhk)$/i;
const BARE_SUBJECT_RE =
  /^(?:dansk|matematik|engelsk|historie|tysk|fransk|natur(?:\s*\/\s*|\s+og\s+)teknologi|naturfag|kristendom(?:skundskab)?|samfundsfag|geografi|biologi|fysik(?:\s*\/\s*kemi)?|kemi|idræt|musik|billedkunst|madkundskab|håndværk\s+og\s+design)$/i;
const ASSIGNMENT_CUE_RE =
  /(?<![\p{L}\d])(?:aflevering\w*|afleveres|assignment|hand-?in|submission|månedsopgave\w*|projekt(?:opgave)?\w*|fremlæggelse\w*|boganmeldelse\w*|stil|essay|rapport\w*|synopsis\w*|årsopgave\w*|terminsprøve\w*|tilmelding\w*)(?![\p{L}\d])/iu;
const ASSIGNMENT_TYPE_RE =
  /(?<![\p{L}\d])(?:aflevering\w*|assignment|hand-?in|submission|projekt(?:opgave)?\w*|fremlæggelse\w*|månedsopgave\w*|tilmelding\w*)(?![\p{L}\d])/iu;
const FORMAL_DL_CUE_RE =
  /(?<![\p{L}\d])(?:afleveres\s+(?:senest|inden)|deadline|sidste\s+frist|frist\s+er|afleveringsfrist|afleveringsdato|tilmelding\w*)(?![\p{L}\d])/iu;
const EXPLICIT_DL_DATE_RE =
  /(?<![\p{L}\d])(?:afleveres\s+(?:senest|inden)|deadline|sidste\s+frist|senest|inden)\s*(?:d\.?\s*)?(?:\d{1,2}[/.]\d{1,2}|\d{4}-\d{2}-\d{2}|(?:man|tirs|ons|tors|fre)dag)(?![\p{L}\d])/iu;
const ROUTINE_HW_RE =
  /(?<![\p{L}\d])(?:lektie\w*|hjemmelektie\w*|læsebogen|arbejdsbog\w*|workbook\w*|opgavebog\w*|opgavehæfte\w*|regnehæfte\w*|staveord|diktat|læsetræning|læses?\s+hjemmefra|laves\s+(?:hjemme|på\s+klassen)|(?:side|s\.)\s*\d+(?:\s*[-–]\s*\d+)?)(?![\p{L}\d])/iu;
const IN_CLASS_RE =
  /(?<![\p{L}\d])(?:på\s+klassen|i\s+timen|på\s+skolen)(?![\p{L}\d])/iu;
const HW_TYPE_RE = /(?<![\p{L}\d])(?:lektie\w*|homework)(?![\p{L}\d])/iu;
const TILMELDING_RE = /(?<![\p{L}\d])tilmeld\w*(?![\p{L}\d])/iu;
const DONE_STATUS_RE =
  /^(?:afleveret|færdig|completed|done|submitted|handed\s*in)$/i;

const K_TITLE = "Title,Headline,AssignmentTitle,Name";
const K_SUBJ =
  "Subject,CourseName,CoursesDisplay,Courses,Course,Fag,ActivityName";
const K_DESC = "Description,Text,Content,AssignmentText,Body,Instructions,Note";
const K_HW = "Homework,Lektie,Lektier";
const K_TYPE = "Type,AssignmentType,EventType,Category,ItemType";
const K_START = "StartTime,Start,StartDate,StartDateTime,Date,Dato";
const K_DL =
  "Deadline,DueDate,DeadlineDate,Afleveringsdato,Afleveringsfrist,HandInDate,SubmissionDate,EndDate";
const K_DONE =
  "IsDone,IsCompleted,Completed,HandedIn,IsHandedIn,ErAfleveret,ErFaerdig";

const fmtDm = (iso: string) =>
  `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
const toKeys = (k: string): [string, string] => [
  k,
  k.charAt(0).toLowerCase() + k.slice(1),
];

function cleanEasyIqField(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  let s = "";
  if (typeof raw === "string") s = stripHtmlToText(raw);
  else if (typeof raw === "number" || typeof raw === "boolean")
    s = String(raw).trim();
  else if (Array.isArray(raw))
    s = raw.map(cleanEasyIqField).filter(Boolean).join(", ");
  else if (typeof raw === "object") {
    const o = raw as Obj;
    s = cleanEasyIqField(
      o.Name ?? o.name ?? o.Title ?? o.title ?? o.Text ?? o.text,
    );
  }
  const c = s
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .replace(/(?:\r?\n[ \t]*børnehaveklassen?[ \t]*)+$/iu, "")
    .trim();
  return /^(?:null|undefined)$/i.test(c) ? "" : c;
}

/** Parses EasyIQ ISO/Danish dates while preserving local wall-clock YYYY-MM-DDTHH:MM:SS dates. */
export function parseEasyIqDateIso(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    return /Z$|[+-]\d{2}:?\d{2}$/.test(s)
      ? (toCopenhagenDateIso(s) ?? s.slice(0, 10))
      : s.slice(0, 10);
  }
  const dm = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(s);
  if (dm?.[1] && dm[2] && dm[3]) {
    const [d, m] = [Number(dm[1]), Number(dm[2])];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${dm[3]}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return toCopenhagenDateIso(s) ?? "";
}

function firstField(
  item: Obj,
  keysCsv: string,
  map: (v: unknown) => string = cleanEasyIqField,
): string {
  for (const key of keysCsv.split(",")) {
    for (const k of toKeys(key)) {
      const val = map(item[k]);
      if (val) return val;
    }
  }
  return "";
}

const hasAny = (o: Obj, csv: string, fn: (v: unknown) => boolean) =>
  csv.split(",").some((k) => toKeys(k).some((ck) => fn(o[ck])));

const isVis = (o?: Obj | null) => isEasyIqVisible(o?.IsVisible ?? o?.isVisible);

function isFormal(
  t: string,
  s: string,
  d: string,
  typ: string,
  dl: boolean,
  asg: boolean,
  fromAsg: boolean,
): boolean {
  const c = `${t} ${d}`.trim();
  if (!c || (IN_CLASS_RE.test(d) && !dl)) return false;
  if (ASSIGNMENT_TYPE_RE.test(typ)) return true;
  if (dl && !ROUTINE_HW_RE.test(c) && !BARE_SUBJECT_RE.test(c)) return true;
  if (!asg && !fromAsg && !dl) return false;
  if (FORMAL_DL_CUE_RE.test(c)) return true;
  return ASSIGNMENT_CUE_RE.test(c) && !(ROUTINE_HW_RE.test(c) && !s && !t);
}

function buildHeadline(s: string, t: string, typ = ""): string {
  const addTyp =
    typ &&
    ASSIGNMENT_TYPE_RE.test(typ) &&
    !t.toLowerCase().includes(typ.toLowerCase());
  const typed = addTyp ? (t ? `${typ}: ${t}` : typ) : t;
  if (s && typed && !typed.toLowerCase().includes(s.toLowerCase())) {
    return `${s}: ${typed}`;
  }
  return typed || s;
}

const joinDesc = (h: string, b: string, suf = "") =>
  `${h}${suf}${b && b.toLowerCase() !== h.toLowerCase() ? ` — ${b}` : ""}`;

const headTag = (a: boolean, s: string, t: string, dl: string, tag: string) => {
  const pfx = dl ? `${dl} · ` : "";
  return a ? `${pfx}${s ? `${s} · ${tag}` : tag}` : `${pfx}${s || t || tag}`;
};

function appendItemSection(
  secs: Sec[],
  item: Obj,
  asg: boolean,
  fromHw: boolean,
  fromAsg = false,
): void {
  if (!isVis(item)) return;
  const [rt, rs] = [firstField(item, K_TITLE), firstField(item, K_SUBJ)];
  const [title, subj] = [rt || rs, rt ? rs : ""];
  const [d1, d2] = [firstField(item, K_DESC), firstField(item, K_HW)];
  const rawD =
    d1 && d2 && !d1.toLowerCase().includes(d2.toLowerCase())
      ? `${d1}\n${d2}`
      : d1 || d2;
  const desc =
    BARE_BHK_RE.test(title) && rawD.toLowerCase() === title.toLowerCase()
      ? ""
      : rawD;
  const hasT = Boolean(title) && !/^(?:ugeplan|[\p{P}\p{S}\s]+)$/iu.test(title);
  if (!hasT && !desc) return;

  const typ = firstField(item, K_TYPE);
  const done =
    hasAny(item, K_DONE, (v) => v === true) ||
    DONE_STATUS_RE.test(firstField(item, "Status,State"));
  const startIso = firstField(item, K_START, parseEasyIqDateIso);
  const dlIso = firstField(item, K_DL, parseEasyIqDateIso);
  const dateIso =
    startIso || (!dlIso ? firstField(item, "EndTime", parseEasyIqDateIso) : "");
  const dl = dlIso || dateIso;

  if (isFormal(title, subj, desc, typ, Boolean(dlIso), asg, fromAsg)) {
    if (done) {
      secs.push({
        heading: headTag(asg, subj, title, dl, "Færdig"),
        body: `${buildHeadline(subj, title) || "Opgave"} - Færdig`,
      });
      return;
    }
    const hl = buildHeadline(subj, title, typ) || "Opgave";
    const dm = dl ? fmtDm(dl) : "";
    const dlTag = TILMELDING_RE.test(`${hl} ${desc}`)
      ? "senest"
      : "afleveres senest";
    const suf =
      dm && !EXPLICIT_DL_DATE_RE.test(`${hl} ${desc}`)
        ? ` (${dlTag} ${dm})`
        : "";
    const body = joinDesc(hl, desc, suf);
    const kind = TILMELDING_RE.test(body) ? "Tilmelding" : "Aflevering";
    secs.push({ heading: headTag(asg, subj, title, dl, kind), body });
    return;
  }

  const hwMatch =
    (asg || fromHw) &&
    (fromHw || HW_TYPE_RE.test(typ) || ROUTINE_HW_RE.test(`${title} ${desc}`));
  if (hwMatch) {
    const subjHead =
      subj || (BARE_SUBJECT_RE.test(title) ? title : "") || "Lektier";
    const hl = buildHeadline(
      subjHead === "Lektier" ? "" : subj,
      BARE_SUBJECT_RE.test(title) && desc ? "" : title,
    );
    const core = hl ? joinDesc(hl, desc) : desc;
    if (!core) return;
    const dm = dateIso ? fmtDm(dateIso) : "";
    const lead =
      /^(?:ugens\s+)?(?:hjemme)?lektie/i.test(core) ||
      /(?<![\p{L}\d])læses?\s+hjemme/iu.test(core);
    let body = core;
    if (dateIso && !lead && !IN_CLASS_RE.test(core)) {
      body = `Lektie: ${core} (${dm})`;
    } else if (dateIso && !core.includes(dm)) {
      body = `${core} (${dm})`;
    }
    secs.push({
      heading: dateIso ? `${dateIso} · ${subjHead}` : subjHead,
      body,
    });
    return;
  }

  if (!desc && (!hasT || !SKEMA_SIGNAL_TITLE_RE.test(title))) return;
  const pfx = dateIso ? `${dateIso} · ` : "";
  secs.push({
    heading: subj ? `${pfx}${subj}: ${title}` : `${pfx}${title || "Ugeplan"}`,
    body: desc,
  });
}

function collectArrays(
  obj: Obj,
  secs: Sec[],
  asg: boolean,
  seen = new Set<unknown>(),
): void {
  if (seen.has(obj)) return;
  seen.add(obj);
  const groups: Array<[string, boolean, boolean]> = [
    ["Events,Items,Results,Data", false, false],
    ["Assignments,Tasks,Opgaver", false, true],
    ["Homework,Lektier", true, false],
  ];
  for (const [csv, hw, fromAsg] of groups) {
    for (const key of csv.split(",")) {
      for (const k of toKeys(key)) {
        const val = obj[k];
        if (Array.isArray(val)) {
          for (const it of val) {
            if (it && typeof it === "object")
              appendItemSection(secs, it as Obj, asg, hw, fromAsg);
          }
        } else if (key === "Data" && val && typeof val === "object") {
          collectArrays(val as Obj, secs, asg, seen);
        }
      }
    }
  }
}

export function appendSkoleportalSections(
  sections: Sec[],
  letterBody: string,
  eventsBody: string,
  options?: EasyIqParseOptions,
): void {
  const isAssign = Boolean(options?.isAssignmentsWidget);
  const rawL = parseJsonObject(letterBody);
  const inner = rawL?.data;
  const hasTop = rawL?.Text !== undefined || rawL?.WeekPlans !== undefined;
  const letter =
    rawL &&
    !hasTop &&
    inner &&
    typeof inner === "object" &&
    !Array.isArray(inner)
      ? (inner as Obj)
      : rawL;
  const topRaw = letter?.Text ?? letter?.text;
  if (isVis(letter) && typeof topRaw === "string") {
    const topText = cleanEasyIqField(topRaw);
    if (topText) sections.push({ heading: "Ugebrev", body: topText });
  }
  const plans = letter?.WeekPlans ?? letter?.weekPlans;
  for (const wp of Array.isArray(plans) ? (plans as Obj[]) : []) {
    if (!isVis(wp)) continue;
    const txt = cleanEasyIqField(wp.Text ?? wp.text);
    if (txt && !BARE_BHK_RE.test(txt)) {
      sections.push({
        heading:
          cleanEasyIqField(wp.ActivityName ?? wp.activityName) ||
          "Klasseugebrev",
        body: txt,
      });
    }
    collectArrays(wp, sections, isAssign);
  }
  if (letter) collectArrays(letter, sections, isAssign);

  const rawEv = parseJsonUnknown(eventsBody);
  if (Array.isArray(rawEv)) {
    for (const it of rawEv) {
      if (it && typeof it === "object")
        appendItemSection(sections, it as Obj, isAssign, false);
    }
  } else if (rawEv && typeof rawEv === "object") {
    collectArrays(rawEv as Obj, sections, isAssign);
  }
}

export function appendLegacyEasyIqSections(
  sections: Sec[],
  legacyBody: string,
  options?: EasyIqParseOptions,
): void {
  const legacyJson = parseJsonObject(legacyBody);
  if (!legacyJson) return;
  const isAssign = Boolean(options?.isAssignmentsWidget);
  const events = Array.isArray(legacyJson.Events)
    ? (legacyJson.Events as Obj[])
    : [];
  for (const ev of events) {
    if (isAssign || hasAny(ev, `${K_DL},${K_TYPE}`, (v) => v !== undefined)) {
      appendItemSection(sections, ev, isAssign, false);
      continue;
    }
    const desc = stripHtmlToText(ev.description ?? ev.title);
    if (desc) {
      sections.push({
        heading:
          `${String(ev.start ?? "").slice(0, 10)} ${String(ev.title ?? "")}`.trim(),
        body: desc,
      });
    }
  }
  collectArrays(
    { ...legacyJson, Events: undefined, events: undefined },
    sections,
    isAssign,
  );
}
