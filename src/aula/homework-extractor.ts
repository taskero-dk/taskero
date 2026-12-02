import {
  addDaysIso,
  type ExtractedAction,
  extractExplicitDates,
  hashContent,
  truncateActionTitle,
} from "skole-parser";
import { useCallback, useEffect, useState } from "preact/hooks";
import type { UgeplanDocument } from "../types.ts";
import { getMondayOfIsoWeek } from "./aula-text-utils.ts";

const KEY = "taskero_show_homework_v1";
const EV = "taskero-homework-pref";
export const SHOW_HOMEWORK_STORAGE_KEY = KEY;
const WDS = ["man", "tir", "ons", "tor", "fre"];
const LK_RE =
  /^(?:ugens\s+)?lektie(?:r|n)?(?=$|[\s:])(\s+til\s+(?:kommende\s+uge|næste\s+uge|denne\s+uge|hele\s+ugen|uge\s*\d+|((?:man|tirs|ons|tors|fre)dag)(?:\s+d\.?\s*\d{1,2}[./]\d{1,2})?))?\s*(:)?\s*(.*)$/i;
const WD_RE =
  /^((?:man|tirs|ons|tors|fre)dag)(?:\s+d\.?\s*(\d{1,2}[./]\d{1,2}(?:[./]\d{2,4})?)\.?)?\s*(?:[:\-–]\s*(.*)|$)/i;
const WD2_RE =
  /(?:^|(?<![\p{L}\d])(?:til|på)\s+)((?:man|tirs|ons|tors|fre)dag)(?![\p{L}\d])/iu;
const ISO_RE = /^(\d{4}-\d{2}-\d{2})(?:\s+kl\.?[\s\d.:–-]+)?\s*·\s*(.+)$/;
const RS_RE =
  /^(?:generelt\s+om\s+ugen|til\s+kalenderen|klassens\s+kalender|vigtige\s+datoer|fagdag|emnedag|temadag|god\s+(?:weekend|uge)(?![\p{L}\d])|mvh(?![\p{L}\d])|(?:med\s+venlig|venlig|kærlig)\s+hilsen|hilsen(?![\p{L}\d])|(?:klasse)?ugebrev(?![\p{L}\d]))/iu;
const SJ_RE =
  /^(dansk|matematik|engelsk|historie|tysk|fransk|natur(?:\s*\/\s*|\s+og\s+)teknologi|naturfag|kristendom(?:skundskab)?|samfundsfag|geografi|biologi|fysik(?:\s*\/\s*kemi)?|kemi|idræt|musik|billedkunst|madkundskab|håndværk\s+og\s+design|læsning|stavning)$/i;
const HM_RE =
  /(?<![\p{L}\d])(?:læses?\s+hjemme(?:fra)?|hjemmelektie\w*|lektie\s+til)(?![\p{L}\d])/iu;
const BK_RE =
  /(?<![\p{L}\d])(?:(?:læse|arbejds|stave|opgave)bog|workbook|reader|kopiark)/iu;
const PG_RE =
  /(?<![\p{L}\d])(?:ordbog|kapitel|staveord|diktat|tabeller|lektie|s\.?\s*\d|side\s+\d|opg(?:ave)?\.?\s*\d)/iu;
const EX_RE =
  /(?<![\p{L}\d])hvis\s+(?:de|det|den|man|i|eleverne)\s+ikke\s+(?:er\s+lavet|bliver\s+færdig\w*|når\s+at)|(?<![\p{L}\d])(?:deadline|sidste\s+frist|afleveres\s+senest|månedsopgave\w*|biblioteksbøger\w*|idrætstøj|svømmetøj|badetøj|skal\s+have\s+sin(?![\p{L}\d])[^.\n]*(?<![\p{L}\d])med)(?![\p{L}\d])/iu;
const CL_RE =
  /(?<![\p{L}\d])(?:på\s+klassen|i\s+timen|vi\s+(?:arbejder|laver)\s+med|værkstedsarbejde)(?![\p{L}\d])/iu;
const HL_RE =
  /^(?:\d{4}-|(?:ugens\s+)?lektie|(?:man|tirs|ons|tors|fre)dag(?![\p{L}\d]))/iu;
const SN_RE = /(?<=[.!?])(?<!(?:^|[^\p{L}\d])(?:kl|d|nr|s|opg|ca)\.)\s+/u;

function rd(): boolean {
  try {
    return ["1", "true"].includes(localStorage.getItem(KEY) ?? "");
  } catch {
    return false;
  }
}
function wr(next: boolean): void {
  try {
    localStorage.setItem(KEY, next ? "1" : "0");
  } catch {}
  if (typeof window !== "undefined")
    window.dispatchEvent?.(new CustomEvent(EV, { detail: next }));
}

export { rd as readShowHomeworkPreference, wr as writeShowHomeworkPreference };

/** Syncs opt-in homework visibility between Overblik and Settings. */
export function useShowHomeworkPreference(): [boolean, (n: boolean) => void] {
  const [show, setShow] = useState(rd);
  useEffect(() => {
    const sync = (e?: Event) => {
      const d = (e as { detail?: unknown } | undefined)?.detail;
      setShow(typeof d === "boolean" ? d : rd());
    };
    sync();
    const w = typeof window === "undefined" ? null : window;
    w?.addEventListener?.(EV, sync);
    w?.addEventListener?.("storage", sync);
    return () => {
      w?.removeEventListener?.(EV, sync);
      w?.removeEventListener?.("storage", sync);
    };
  }, []);
  const set = useCallback((n: boolean) => {
    setShow(n);
    wr(n);
  }, []);
  return [show, set];
}

const clr = (s: string) => s.replace(/\([^)]*\)|[:.\s]+$/g, "").trim();
const hasCue = (s: string) => BK_RE.test(s) || PG_RE.test(s);
const excl = (t: string) =>
  EX_RE.test(t) ||
  (CL_RE.test(t) &&
    !/(?<![\p{L}\d])læses?\s+hjemme(?:fra)?(?![\p{L}\d])/iu.test(t));
const nSub = (r: string) => {
  const h = clr(r.split(/[·:]/).find((p) => SJ_RE.test(clr(p))) ?? "");
  return h && h.charAt(0).toUpperCase() + h.slice(1).toLowerCase();
};
const rDate = (t: string, fb: string, mon: string) => {
  const e = /\d[./-]\d/.test(t) ? extractExplicitDates(t, mon)[0] : "";
  if (e) return e;
  const w = WD2_RE.exec(t)?.[1];
  return w ? addDaysIso(mon, WDS.indexOf(w.slice(0, 3).toLowerCase())) : fb;
};

type Hit = [string, string, string, string, string, string, string, number];

function addHit(m: Map<string, Hit>, x: string[], sc0: number) {
  const [c = "", d = "", s = "", raw = "", q = ""] = x;
  if (!d || !q || excl(q)) return;
  const cl = raw.replace(WD_RE, (_, _a, _b, r = "") => r).trim();
  const sm = /^([A-ZÆØÅa-zæøå/ ]+?)\s*:\s+([\s\S]+)$/.exec(cl);
  const hint = sm?.[1] && SJ_RE.test(sm[1].trim()) ? nSub(sm[1]) : "";
  const det = (hint && sm?.[2] ? sm[2] : cl)
    .replace(/(:)?\s*\n+/g, (_, c2) => (c2 ? " " : ", "))
    .replace(/^(?:hjemme)?lektie\w*(?:\s+til\s+\S+)?\s*:\s*/i, "")
    .replace(/(?<![\p{L}\d])([a-zæøå]+bog(?:en)?):\s+/giu, "$1 ")
    .replace(/(\d)\s*[-–]\s*(\d)/g, "$1-$2")
    .replace(/\s+(?:skal\s+)?læses?\s+hjemme(?:fra)?(?:\s+til\s+\S+)?\.?$/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.,;:\s]+$/, "");
  if (!det || excl(det)) return;
  const bk = (BK_RE.exec(det)?.[0] ?? "").toLowerCase(),
    sub = s || hint;
  const noDt = det.replace(
    /(?<![\p{L}\d])\d{1,2}[./]\d{1,2}(?![\p{L}\d])/gu,
    "",
  );
  const sig = (noDt.match(/\d+(?:-\d+)?/g) ?? []).join("|");
  const sc = sc0 + (bk ? 2 : 0) - det.length / 100;
  let k = `${c.trim().toLowerCase()}|${d}|${sig || det.toLowerCase().slice(0, 24)}`,
    p = m.get(k);
  if (p && ((p[3] && bk && p[3] !== bk) || (p[2] && sub && p[2] !== sub))) {
    k += `|${bk || sub}`;
    p = m.get(k);
  }
  if (p && sc <= p[7]) {
    p[2] ||= sub;
    p[3] ||= bk;
    return;
  }
  m.set(k, [c, d, sub || p?.[2] || "", bk || p?.[3] || "", sig, det, q, sc]);
}

function scanDoc(hits: Map<string, Hit>, doc: UgeplanDocument, today: string) {
  const mon = getMondayOfIsoWeek(
    doc.isoWeek.trim().replace(/-W?(\d)$/, "-W0$1"),
  );
  if (addDaysIso(mon, 6) < today) return;
  const pt = doc.plainText.trim();
  const secs = doc.sections.filter(
    (s) => s.body.trim() && !pt.includes(s.body.trim()),
  );
  const txt = [pt, ...secs.map((s) => `${s.heading}\n${s.body}`)]
    .filter(Boolean)
    .join("\nGod weekend\n");
  let subj = "";
  let secD = "";
  let lek: null | { d: string; h: string; b: boolean } = null;
  const push = (d: string, r: string, q: string, sc: number) =>
    d >= today && addHit(hits, [doc.childName, d, subj, r, q], sc);
  const lines = txt.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? "").trim();
    if (!line) {
      if (lek) lek.b = true;
      continue;
    }
    let cl = line.replace(/^[-•*]\s+/, "").trim();
    const im = ISO_RE.exec(cl),
      wd = WD_RE.exec(cl);
    if (im?.[1] && im[2]) {
      lek = null;
      secD = im[1];
      subj = nSub(im[2]);
      if (!HM_RE.test(im[2])) continue;
      cl = im[2].trim();
    } else if (wd && !wd[3]?.trim()) {
      secD = rDate(cl, secD, mon);
      if (lek) lek.d = secD;
      else subj = "";
      continue;
    } else if (RS_RE.test(cl) || SJ_RE.test(clr(cl))) {
      lek = null;
      secD = "";
      subj = nSub(cl);
      continue;
    }
    const hdr = LK_RE.exec(cl);
    if (hdr && (hdr[1] || hdr[3] || !hdr[4]?.trim())) {
      const ld = rDate(cl, secD, mon);
      lek = { d: ld, h: line, b: false };
      if (hdr[4]?.trim()) push(rDate(hdr[4], ld, mon), hdr[4], line, 10);
      continue;
    }
    if (lek && (wd?.[1] || hasCue(cl))) {
      const d = rDate(cl, wd?.[1] ? "" : lek.d, mon);
      const bp = [wd?.[1] ? (wd[3]?.trim() ?? "") : cl],
        ql = !wd?.[1] && lek.h && lek.d && !lek.b ? [lek.h, line] : [line];
      while (i + 1 < lines.length) {
        const nx = (lines[i + 1] ?? "").trim(),
          c = nx.replace(/^[-•*]\s+/, ""),
          tl = bp.at(-1) ?? "";
        if (!c || HL_RE.test(c) || RS_RE.test(c) || !hasCue(c)) break;
        const closed = tl && !tl.endsWith(":");
        if (closed && (BK_RE.test(c) || rDate(c, lek.d, mon) !== d)) break;
        bp.push(c);
        ql.push(nx);
        i += 1;
      }
      push(d || secD, bp.filter(Boolean).join("\n"), ql.join("\n"), 10);
      lek.b = false;
      lek.h = "";
      continue;
    }
    lek = null;
    if (HM_RE.test(cl))
      for (const s of cl.split(SN_RE))
        if (HM_RE.test(s)) push(rDate(s, secD, mon), s, s === cl ? line : s, 0);
  }
}

/** Extracts explicit opt-in home-reading/homework actions from ugeplaner. */
export function extractExplicitHomeworkActions(p: {
  ugeplaner: UgeplanDocument[];
  todayIso: string;
}): ExtractedAction[] {
  const hits = new Map<string, Hit>();
  for (const doc of p.ugeplaner) scanDoc(hits, doc, p.todayIso);
  return [...hits.values()]
    .map(([c, d, s, bk, sig, det, q]): ExtractedAction => {
      const k = `hw|${c}|${d}|${bk || s.toLowerCase() || "hw"}|${sig || det.toLowerCase().slice(0, 24)}`;
      const ttl = `${s ? `Lektie (${s}): ` : "Lektie: "}${det}`;
      return {
        id: hashContent(k),
        ...(c ? { child: c } : {}),
        source: "prose",
        date: d,
        deadline: null,
        type: "husk",
        title: truncateActionTitle(ttl, 60),
        timePlace: null,
        rsvpPhone: null,
        mobilePayBox: null,
        amountDkk: null,
        url: null,
        quote: q,
        prepLeadDays: 1,
        smsRsvpHref: null,
      };
    })
    .sort((a, b) =>
      `${a.date}${a.title}`.localeCompare(`${b.date}${b.title}`, "da"),
    );
}
