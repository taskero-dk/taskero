import {
  type ActionSource,
  classifyItemType,
  type ExtractedAction,
  extractAmountDkk,
  extractDanishPhone,
  extractMobilePayBox,
  extractPlaceFromText,
  extractUrl,
  findTimeExpression,
  type ItemType,
  isPlausibleDotTimeRange,
} from "skole-parser";
import type { AulaChild } from "../types.ts";

export interface SlipDraftItem {
  draftId: string;
  type: ItemType;
  title: string;
  date: string | null;
  deadline: string | null;
  timeText: string;
  address: string;
  child: string;
  rsvpPhone: string;
  mobilePayBox: string;
  amountDkk: string;
  url: string;
  quote: string;
  source: ActionSource;
}

const TIME_WITH_KL_RE =
  /(?<![\p{L}\d])kl\.?\s*(?:2[0-3]|[01]?\d)(?:[:.]\d{2})?(?:\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?(?:2[0-3]|[01]?\d)(?:[:.]\d{2})?)?/iu;
const TIME_COLON_RE =
  /(?<![\p{L}\d])(?:2[0-3]|[01]?\d):\d{2}(?:\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?(?:2[0-3]|[01]?\d)(?:[:.]\d{2})?)?(?!:\d{2})/iu;
const BARE_DOT_TIME_RANGE_RE =
  /(?<![\d.])(2[0-3]|[01]?\d)\.(\d{2})\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?(2[0-3]|[01]?\d)\.(\d{2})(?![\d./])/gi;

function cleanRemainder(input: string): string {
  return input
    .replace(/\s+/g, " ")
    .replace(/^[,·|\s–—-]+|[,·|\s–—-]+$/g, "")
    .trim();
}

function findTimeMatch(text: string): { value: string; index: number } | null {
  for (const re of [TIME_WITH_KL_RE, TIME_COLON_RE]) {
    const m = re.exec(text);
    if (m?.[0]) {
      return { value: m[0].replace(/\s+/g, " ").trim(), index: m.index };
    }
  }
  BARE_DOT_TIME_RANGE_RE.lastIndex = 0;
  for (const m of text.matchAll(BARE_DOT_TIME_RANGE_RE)) {
    const idx = m.index ?? 0;
    const before = text.slice(Math.max(0, idx - 12), idx);
    const after = text.slice(idx + m[0].length, idx + m[0].length + 6);
    if (
      isPlausibleDotTimeRange(
        m[1] ?? "",
        m[2] ?? "",
        m[3] ?? "",
        m[4] ?? "",
        before,
        after,
      )
    ) {
      return { value: m[0].replace(/\s+/g, " ").trim(), index: idx };
    }
  }
  return null;
}

/** Splits a combined timePlace string into editable time and address/venue fields. */
export function splitTimeAndAddress(timePlace: string | null): {
  timeText: string;
  address: string;
} {
  const raw = timePlace?.trim() ?? "";
  if (!raw) return { timeText: "", address: "" };

  if (raw.includes("·") || raw.includes("|")) {
    const parts = raw
      .split(/[·|]/)
      .map((p) => p.trim())
      .filter(Boolean);
    const timeIdx = parts.findIndex((p) => findTimeMatch(p) !== null);
    if (timeIdx >= 0) {
      const timePart = parts[timeIdx] ?? "";
      const rest = parts.filter((_, idx) => idx !== timeIdx).join(", ");
      return { timeText: timePart, address: rest };
    }
    return { timeText: "", address: parts.join(", ") };
  }

  const timeMatch = findTimeMatch(raw);
  if (!timeMatch) {
    return { timeText: "", address: raw };
  }

  const before = raw.slice(0, timeMatch.index);
  const after = raw.slice(timeMatch.index + timeMatch.value.length);
  const address = cleanRemainder(`${before} ${after}`);
  return { timeText: timeMatch.value, address };
}

/** Combines user-edited time and address fields back into Taskero's timePlace format. */
export function combineTimeAndAddress(
  timeText: string,
  address: string,
): string | null {
  const t = timeText.trim();
  const a = address.trim();
  if (t && a) return `${t} · ${a}`;
  if (t) return t;
  if (a) return a;
  return null;
}

/** Extracts a fallback clock time, dot-separated range, or prose departure/return pair from raw slip text. */
export function extractFallbackTime(text: string): string {
  return findTimeMatch(text)?.value ?? findTimeExpression(text) ?? "";
}

/** Extracts a fallback labeled place, street address, or school venue/room from raw slip text. */
export function extractFallbackAddress(text: string): string {
  return extractPlaceFromText(text) ?? "";
}

function editDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

function normalizeClassToken(raw: string | null | undefined): string {
  const clean = (raw ?? "").trim().toLowerCase();
  const m = /^(\d{1,2})\s*(?:\.\s*(?:kl\.?\s*)?|\s+)?([a-zæøå])$/i.exec(clean);
  return m?.[1] && m[2] ? `${Number(m[1])}${m[2].toLowerCase()}` : "";
}

function uniqueFirstName(matches: AulaChild[]): string | undefined {
  const names = [
    ...new Set(matches.map((c) => c.firstName.trim()).filter(Boolean)),
  ];
  return names.length === 1 ? names[0] : undefined;
}

/** Infers a child's firstName on a manual slip from Kære greeting, class token, or grade cohort. */
export function inferSlipChild(
  text: string,
  children?: AulaChild[],
): string | undefined {
  if (!text || !children || children.length === 0) return undefined;
  const validChildren = children.filter((c) => c.firstName.trim().length > 0);
  if (validChildren.length === 0) return undefined;

  const kareExact: AulaChild[] = [];
  const kareFuzzy: AulaChild[] = [];
  for (const m of text.matchAll(
    /(?<![\p{L}\d])kære\s+([A-ZÆØÅa-zæøå]{2,})/giu,
  )) {
    const tok = (m[1] ?? "").trim().toLowerCase();
    if (!tok) continue;
    for (const ch of validChildren) {
      const nameLow = ch.firstName.trim().toLowerCase();
      if (nameLow === tok) kareExact.push(ch);
      else if (nameLow.length >= 5 && editDistanceAtMostOne(tok, nameLow)) {
        kareFuzzy.push(ch);
      }
    }
  }
  if (kareExact.length > 0) return uniqueFirstName(kareExact);
  if (kareFuzzy.length > 0) return uniqueFirstName(kareFuzzy);

  const classMatched: AulaChild[] = [];
  const classTokenRe =
    /(?<![\p{L}\d])([0-9]{1,2})(?:\s*\.\s*([a-dA-D])|([a-dA-D]))(?![\p{L}\d])/gu;
  for (const m of text.matchAll(classTokenRe)) {
    const idx = m.index ?? 0;
    const before = text.slice(Math.max(0, idx - 6), idx);
    if (/(?<![\p{L}\d])kl\.?\s*$/iu.test(before) || /[/:.]\s*$/.test(before))
      continue;
    const tok = `${Number(m[1])}${(m[2] ?? m[3] ?? "").toLowerCase()}`;
    for (const ch of validChildren) {
      if (normalizeClassToken(ch.className) === tok) classMatched.push(ch);
    }
  }
  if (classMatched.length > 0) return uniqueFirstName(classMatched);

  const gradeMatched: AulaChild[] = [];
  for (const m of text.matchAll(
    /(?<![\p{L}\d])([0-9]{1,2})\.\s*(?:årgang|klasse(?:trin)?)(?![\p{L}\d])/giu,
  )) {
    const grade = Number(m[1]);
    if (!Number.isFinite(grade)) continue;
    for (const ch of validChildren) {
      const cls = (ch.className ?? "").trim();
      const gm = /^0*(\d{1,2})(?:\D|$)/.exec(cls);
      if (gm?.[1] && Number(gm[1]) === grade) gradeMatched.push(ch);
    }
  }
  if (gradeMatched.length > 0) return uniqueFirstName(gradeMatched);

  return undefined;
}

/** Converts an ExtractedAction into a mutable SlipDraftItem for review modal editing. */
export function actionToDraft(
  action: ExtractedAction,
  idx: number,
  rawText: string,
  allowTextFallback: boolean,
  fallbackChild?: string,
): SlipDraftItem {
  const split = splitTimeAndAddress(action.timePlace);
  const timeText =
    split.timeText || (allowTextFallback ? extractFallbackTime(rawText) : "");
  const address =
    split.address || (allowTextFallback ? extractFallbackAddress(rawText) : "");

  return {
    draftId: `draft-${idx + 1}`,
    type: action.type,
    title: action.title,
    date: action.date,
    deadline: action.deadline,
    timeText,
    address,
    child: action.child || fallbackChild || "",
    rsvpPhone: action.rsvpPhone ?? "",
    mobilePayBox: action.mobilePayBox ?? "",
    amountDkk: action.amountDkk !== null ? String(action.amountDkk) : "",
    url: action.url ?? "",
    quote: action.quote,
    source: action.source,
  };
}

/** Builds a blank or fallback-populated draft when no structured actions were extracted. */
export function createBlankSlipDraft(params?: {
  child?: string;
  text?: string;
  source?: ActionSource;
}): SlipDraftItem {
  const text = params?.text?.trim() ?? "";
  const firstLine =
    text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? "";
  const title =
    firstLine.length > 0 ? firstLine.slice(0, 60) : "Ny opgave fra seddel";
  const amount = text ? extractAmountDkk(text) : null;

  return {
    draftId: `draft-${Date.now().toString(36)}`,
    type: text ? classifyItemType(text) : "husk",
    title,
    date: null,
    deadline: null,
    timeText: text ? extractFallbackTime(text) : "",
    address: text ? extractFallbackAddress(text) : "",
    child: params?.child ?? "",
    rsvpPhone: text ? (extractDanishPhone(text) ?? "") : "",
    mobilePayBox: text ? (extractMobilePayBox(text) ?? "") : "",
    amountDkk: amount !== null ? String(amount) : "",
    url: text ? (extractUrl(text) ?? "") : "",
    quote: text.slice(0, 240),
    source: params?.source ?? "photo",
  };
}
