import { normalizeSourceBodyText } from "./source-message-types.ts";

export interface SourceHighlightFocus {
  focusQuote?: string;
  focusTitle?: string;
  focusDate?: string | null;
}
export interface SourceSegment {
  index: number;
  heading: string | null;
  text: string;
  startOffset: number;
  endOffset: number;
}
export interface SourceSegmentHighlightResult {
  bodyText: string;
  segments: SourceSegment[];
  bestSegment: SourceSegment | null;
  matchStart: number;
  matchEnd: number;
  matchedText: string;
  bodyMatchStart: number;
  bodyMatchEnd: number;
  matchKind: "exact_quote" | "clause" | "keyword" | "none";
  isLongMultiSegment: boolean;
}

type Tok = [string, number, number];
type Span = [number, number];
type Kind = SourceSegmentHighlightResult["matchKind"];
const DAYS = "søndag mandag tirsdag onsdag torsdag fredag lørdag".split(" ");
const DAY_RE =
  /^(mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag)(?:\s+(?:d\.?|den)?\s*\d{1,2}(?:[./-]\d{1,2}(?:[./-]\d{2,4})?|\.\s*(?:jan|feb|mar|apr|maj|jun|jul|aug|sep|okt|nov|dec)[a-zæøå]*\.?))?(?:\s*[:–—]|\s+-\s*|\s|$)/i;
const ISO_HEAD_RE =
  /^(\d{4}-\d{2}-\d{2}(?:\s+kl\.?\s*\d{1,2}[:.]\d{2})?)\s*[·:\-–—]\s*([^\n]{1,48})$/i;
const TOPIC_RE =
  /^((?:dansk|matematik|idræt|svømning|engelsk|musik|billedkunst|natur\s*(?:\/|og)\s*teknologi|kristendom(?:skundskab)?|historie|håndværk(?:\s+og\s+design)?|madkundskab|tysk|fransk|biologi|fysik(?:\s*\/\s*kemi)?|geografi|samfundsfag|udeskole|bibliotek|børnehaveklassen|skema|sfo|fritidshjem|klub|praktisk(?:\s+(?:info|oplysninger))?|vigtig(?:\s+info(?:rmation)?|t)?|generelt(?:\s+om\s+ugen)?|(?:til\s+|klassens\s+)?kalender(?:en)?|forløb|opgave(?:\s+i\s+[^\n:–—-]{1,20})?|tema(?:uge|dag)?|lektier|hjemmelektier|ugebrev|ugeplan|klasseugebrev|næste uge|info(?:rmation)?|husk|huskeliste(?:n)?|klassekasse|udflugt|tur|øvrigt)(?:\s*(?:\([^)]{1,24}\)|\d+\.?\s*[a-zæøå]{1,2}))?)(?:\s*[:–—]|\s+-\s*|$)/i;
const STOP_WORDS =
  "og i på til for fra med af om er en et de vi du at det den der som skal har kan vil ikke eller også alle hvis når ved hvor husk bedes medbring medbringe tag være bliver får dag uge ugen kl kr stk pga evt osv senest";
const STOP = new Set(STOP_WORDS.split(" "));
const cap = (s: string) => s.trim().replace(/^./, (c) => c.toUpperCase());
const toks = (s: string): Tok[] =>
  [...s.matchAll(/[\p{L}\p{N}]+/gu)].map((m) => [
    m[0].toLowerCase(),
    m.index,
    m.index + m[0].length,
  ]);

function headOf(ln: string) {
  const iso = ISO_HEAD_RE.exec(ln);
  if (iso?.[1] && iso[2]) {
    const m = /:\s+(.*)$|:\s*$/.exec(iso[2]);
    const subj = (m ? iso[2].slice(0, m.index) : iso[2]).trim();
    if (subj) return { h: `${iso[1]} · ${cap(subj)}`, solo: !m?.[1]?.trim() };
  }
  const w = DAY_RE.exec(ln);
  const wr = w ? ln.slice(w[0].length).trim() : "";
  if (w?.[1] && (/[:\-–—]$/.test(w[0].trim()) || !wr || /^[A-ZÆØÅ]/.test(wr)))
    return { h: cap(w[1]), solo: !wr };
  const t = TOPIC_RE.exec(ln);
  return t?.[1] ? { h: cap(t[1]), solo: !ln.slice(t[0].length).trim() } : null;
}

function splitSegs(text: string): SourceSegment[] {
  const out: SourceSegment[] = [];
  let [pos, brk, solo] = [0, true, false];
  for (const ln of text.split("\n")) {
    const end = pos + ln.length;
    if (!ln.trim()) brk = true;
    else {
      const [d, p] = [headOf(ln), out.at(-1)];
      if (brk || !p || (d && !solo)) {
        out.push({
          index: out.length,
          heading: d?.h ?? null,
          text: ln,
          startOffset: pos,
          endOffset: end,
        });
        solo = Boolean(d?.solo);
      } else {
        p.text = text.slice(p.startOffset, end);
        p.endOffset = end;
        p.heading ??= d?.h ?? null;
        solo = false;
      }
      brk = false;
    }
    pos = end + 1;
  }
  return out;
}

function clause(st: Tok[], qt: Tok[], min: number): [number, Span] | null {
  let b: [number, Span] | null = null;
  for (let i = 0; i < qt.length; i++)
    for (let j = 0; j < st.length; j++) {
      let [k, len] = [0, 0];
      while (qt[i + k]?.[0] && qt[i + k]?.[0] === st[j + k]?.[0]) {
        len += (qt[i + k]?.[0].length ?? 0) + (k ? 1 : 0);
        k++;
      }
      if (len >= min && (!b || len > b[0]))
        b = [len, [st[j]?.[1] ?? 0, st[j + k - 1]?.[2] ?? 0]];
    }
  return b;
}

/** Splits an Ugebrev/post into weekday/topic segments and finds highlight span. */
export function buildSourceSegmentHighlight(
  rawBody: string,
  focus: SourceHighlightFocus = {},
): SourceSegmentHighlightResult {
  const bodyText = normalizeSourceBodyText(rawBody);
  const segs = splitSegs(bodyText);
  const quote = normalizeSourceBodyText(focus.focusQuote ?? "");
  const title = normalizeSourceBodyText(focus.focusTitle ?? "");
  const ft = toks(`${quote} ${title}`);
  const isKw = (w: string) => !STOP.has(w) && (w.length > 2 || /^\d\d/.test(w));
  const kws = [...new Set(ft.map((t) => t[0]).filter(isKw))];
  const dIso = (focus.focusDate ?? "").slice(0, 10);
  const dt = new Date(`${dIso}T12:00:00Z`);
  const okD = !Number.isNaN(dt.getTime());
  const day =
    (okD ? DAYS[dt.getUTCDay()] : null) ??
    ft.find((t) => DAYS.includes(t[0]))?.[0] ??
    null;
  const tag = okD ? `${dt.getUTCDate()}/${dt.getUTCMonth() + 1}` : null;
  const segT = segs.map((s) => toks(s.text));

  const ov = (txt: string, h: string | null) => {
    const ts = toks(txt);
    const set = new Set(ts.map((t) => t[0]));
    let [sc, n] = [0, 0];
    for (const k of kws) {
      if (set.has(k)) [sc, n] = [sc + (k.length > 5 ? 4 : 3), n + 1];
      else if (k.length > 4 && ts.some((t) => t[0].startsWith(k.slice(0, 5))))
        [sc, n] = [sc + 1.5, n + 1];
    }
    if (day) sc += h?.toLowerCase().includes(day) ? 4 : set.has(day) ? 2.5 : 0;
    if ((tag && txt.includes(tag)) || (okD && txt.includes(dIso))) sc += 2.5;
    return { sc, n };
  };
  const pickClause = (nd: string, min: number) => {
    let best: [number, number, Span, number] | null = null;
    for (let i = 0, nt = toks(nd); nt.length && i < segs.length; i++) {
      const c = clause(segT[i] ?? [], nt, min);
      const t = c ? ov(segs[i]?.text ?? "", segs[i]?.heading ?? null).sc : 0;
      if (c && (!best || c[0] > best[1] || (c[0] === best[1] && t > best[3])))
        best = [i, c[0], c[1], t];
    }
    return best;
  };
  const findHit = (): [number, Span, Kind] | null => {
    if (!segs.length || (!quote && !title)) return null;
    const qLen = toks(quote).reduce((a, t) => a + t[0].length + 1, -1);
    const ex = quote ? pickClause(quote, Math.max(3, qLen)) : null;
    if (ex) return [ex[0], ex[2], "exact_quote"];
    const c1 = quote ? pickClause(quote, 12) : null;
    const c2 = title ? pickClause(title, 12) : null;
    if (c1 && (!c2 || c1[1] > c2[1] || (c1[1] === c2[1] && c1[3] >= c2[3])))
      return [c1[0], c1[2], "clause"];
    if (c2) return [c2[0], c2[2], "clause"];
    let bk: [number, number] | null = null;
    for (let i = 0; i < segs.length; i++) {
      const r = ov(segs[i]?.text ?? "", segs[i]?.heading ?? null);
      if (r.n > 0 && r.sc >= 3 && (!bk || r.sc > bk[1])) bk = [i, r.sc];
    }
    const seg = bk ? segs[bk[0]] : null;
    if (!bk || !seg) return null;
    let pt: [number, number, number] | null = null;
    for (const pm of seg.text.matchAll(/[^\n.!?]+[.!?]?/g)) {
      const t = pm[0].trim();
      const r = t ? ov(t, null) : null;
      const soloH = Boolean(seg.heading && !pm.index && headOf(t)?.solo);
      if (r?.n && !soloH && (!pt || r.sc > pt[2]))
        pt = [pm.index, pm.index + pm[0].trimEnd().length, r.sc];
    }
    const [s, e] = pt ? [pt[0], pt[1]] : [0, seg.text.length];
    return [bk[0], [s, Math.min(e, s + 180)], "keyword"];
  };
  const hit = findHit();
  const seg = hit ? (segs[hit[0]] ?? null) : null;
  const ok = Boolean(seg && hit && hit[1][1] > hit[1][0]);
  const [ms, me] = ok && hit ? hit[1] : [-1, -1];
  return {
    bodyText,
    segments: segs,
    bestSegment: seg,
    matchStart: ms,
    matchEnd: me,
    matchedText: ok && seg ? seg.text.slice(ms, me) : "",
    bodyMatchStart: ok && seg ? seg.startOffset + ms : -1,
    bodyMatchEnd: ok && seg ? seg.startOffset + me : -1,
    matchKind: ok && hit ? hit[2] : "none",
    isLongMultiSegment: bodyText.length >= 260 && segs.length >= 2 && ok,
  };
}
