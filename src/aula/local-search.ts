import type { ExtractedAction } from "skole-parser";
import { formatShortDate } from "../components/week-grouping.ts";
import type { AulaAttachment, TaskeroAppState } from "../types.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";
import { resolveActionSource } from "./source-message-lookup.ts";
import {
  formatAttachmentLabel,
  formatDanishTimestamp,
  normalizeSourceBodyText,
  type SourceLookupState,
} from "./source-message-types.ts";

export type LocalSearchHitKind = "action" | "thread" | "post" | "ugeplan";
export interface LocalSearchHit {
  id: string;
  kind: LocalSearchHitKind;
  kindLabel: string;
  title: string;
  snippet: string;
  child: string | null;
  dateLabel: string | null;
  sourceKind: "thread" | "post" | "ugeplan" | null;
  sourceId: string | null;
  weekKey?: "denne_uge" | "naeste_uge";
  action?: ExtractedAction;
  score: number;
}
export type LocalSearchState = Partial<TaskeroAppState> & {
  weekPlans?: TaskeroAppState["ugeplaner"];
};
type SrcRef = { kind: "thread" | "post" | "ugeplan"; id: string } | null;

const CFG = {
  action: ["act", "Handling", 24, 14, 6, formatShortDate],
  thread: ["th", "Besked", 22, 14, 0, formatDanishTimestamp],
  post: ["post", "Opslag", 22, 14, 0, formatDanishTimestamp],
  ugeplan: ["uge", "Ugeplan", 20, 16, 2, (s: string) => s],
} as const;
const norm = (s: string) => normalizeSourceBodyText(s).toLowerCase();
const DK = /[æøå]/;
const fold = (s: string) =>
  DK.test(s)
    ? s.replace(/æ/g, "ae").replace(/ø/g, "oe").replace(/å/g, "aa")
    : s;
const findHit = (s: string, xs: string[]) =>
  Math.min(...xs.map((x) => s.indexOf(x)).filter((p) => p >= 0));

/** Builds a SourceLookupState view from partial cached app state. */
export function toSourceLookup(s: LocalSearchState): SourceLookupState {
  return {
    children: s.children ?? [],
    threads: s.threads ?? [],
    posts: s.posts ?? [],
    ugeplaner: s.ugeplaner ?? s.weekPlans ?? [],
    actionSourceMap: s.actionSourceMap,
    chunkActionCache: s.chunkActionCache ?? {},
    attachmentTextCache: s.attachmentTextCache ?? {},
  };
}

function parseSrc(k?: string): SrcRef {
  if (k?.startsWith("th:")) return { kind: "thread", id: k.slice(3) };
  if (k?.startsWith("post:")) return { kind: "post", id: k.slice(5) };
  return k?.startsWith("uge:") ? { kind: "ugeplan", id: k.slice(4) } : null;
}

/** Searches cached actions, threads, posts, ugeplaner, and attachment OCR/names completely offline. */
export function searchLocalAulaState(
  state: LocalSearchState,
  query: string,
  childFilter = "ALL",
  limit = 20,
  includeShared = false,
): LocalSearchHit[] {
  const q = norm(query);
  if (!q) return [];
  const toks = q.split(" ").filter(Boolean);
  const [qf, tf, lk] = [fold(q), toks.map(fold), toSourceLookup(state)];
  const cache = lk.attachmentTextCache;
  const hits: Array<LocalSearchHit & { _d: string }> = [];
  const onePlain = toks.length === 1;
  const sc = (raw: string, w: number) => {
    if (!raw) return 0;
    const low = onePlain && !raw.includes("&") ? raw.toLowerCase() : norm(raw);
    if (low.includes(q)) return w * (low.startsWith(q) ? 4 : 3);
    if (!onePlain && toks.every((t) => low.includes(t))) return w * 2;
    const f = fold(low);
    if (f.includes(qf)) return Math.round(w * 1.5);
    return !onePlain && tf.every((t) => f.includes(t)) ? w : 0;
  };
  const snip = (raw: string, pre?: string) => {
    const c = normalizeSourceBodyText(raw);
    if (!c) return pre ?? "";
    const low = c.toLowerCase();
    const i1 = findHit(low, toks);
    const p = Number.isFinite(i1) ? i1 : findHit(fold(low), tf);
    const st = Number.isFinite(p) && p > 48 ? p - 34 : 0;
    const out = `${st > 0 ? "…" : ""}${c.slice(st, st + 140).trim()}${st + 140 < c.length ? "…" : ""}`;
    return pre ? `${pre}: ${out}` : out;
  };
  const add = (
    k: LocalSearchHitKind,
    rid: string,
    doc: [string, string, string, string | undefined, string],
    opt: {
      atts?: AulaAttachment[];
      wk?: "denne_uge" | "naeste_uge";
      act?: ExtractedAction;
    } = {},
  ) => {
    const [t, b, m, c, dt] = doc;
    if (!doesChildFilterMatch(c, childFilter, includeShared)) return;
    let attBlob = "";
    for (const at of opt.atts ?? [])
      attBlob += ` ${at.name} ${at.ocrText ?? cache[at.id] ?? ""}`;
    const allS = sc(`${t}\n${m}\n${b}${attBlob}`, 8);
    if (!allS) return;
    let [attS, attSnip] = [0, ""];
    for (const at of opt.atts ?? []) {
      const lbl = formatAttachmentLabel(at.name);
      const ocr = at.ocrText ?? cache[at.id] ?? "";
      const os = sc(ocr, 16);
      if (sc(lbl, 14) + os > attS)
        [attS, attSnip] = [sc(lbl, 14) + os, os > 0 ? snip(ocr, lbl) : lbl];
    }
    const [pre, kindLabel, tw, bw, boost, fmt] = CFG[k];
    const bodyS = sc(b, bw);
    const a = opt.act;
    const mapped = k === "action" ? lk.actionSourceMap?.[rid] : undefined;
    const okFb = a && a.source !== "timetable" && a.source !== "calendar";
    const fb =
      !mapped && okFb ? resolveActionSource(lk, a, childFilter)?.sourceKey : "";
    const src: SrcRef =
      k === "action" ? parseSrc(mapped ?? fb) : { kind: k, id: rid };
    hits.push({
      id: `${pre}:${rid}`,
      kind: k,
      kindLabel,
      title: normalizeSourceBodyText(t) || t,
      snippet: bodyS > 0 || !attSnip ? snip(b || m) : attSnip,
      child: c ?? null,
      dateLabel: dt ? fmt(dt) : null,
      sourceKind: src?.kind ?? null,
      sourceId: src?.id ?? null,
      weekKey: opt.wk,
      action: a,
      score: sc(t, tw) + bodyS + attS + allS + boost,
      _d: dt,
    });
  };
  for (const a of state.actions ?? []) {
    const [b, dt] = [a.quote || a.timePlace || "", a.deadline ?? a.date ?? ""];
    const m = `${a.timePlace ?? ""} ${a.mobilePayBox ?? ""} ${a.child ?? ""}`;
    add("action", a.id, [a.title, b, m, a.child, dt], { act: a });
  }
  for (const t of lk.threads) {
    const m = `${t.sender} ${t.takeaway}`;
    const [c, dt, opt] = [t.childName, t.publishedAt, { atts: t.attachments }];
    add("thread", t.threadId, [t.subject, t.bodyText, m, c, dt], opt);
  }
  for (const p of lk.posts) {
    const g = p.groups.join(" ");
    const m = `${p.author} ${p.institution} ${g} ${p.takeaway}`;
    const [c, dt, opt] = [p.childName, p.publishedAt, { atts: p.attachments }];
    add("post", p.postId, [p.title, p.bodyText, m, c, dt], opt);
  }
  for (const u of lk.ugeplaner) {
    const b =
      u.sections.map((s) => `${s.heading}\n${s.body}`).join("\n") ||
      u.plainText;
    const [c, dt] = [u.childName, u.isoWeek];
    add("ugeplan", u.id, [`${c} · ${dt}`, b, u.provider, c, dt], {
      wk: u.weekKey,
    });
  }
  hits.sort((a, b) => b.score - a.score || b._d.localeCompare(a._d));
  return hits.slice(0, limit).map(({ _d: _, ...h }) => h);
}
