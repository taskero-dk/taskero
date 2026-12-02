import {
  type ExtractedAction,
  type ItemType,
  parseIsoParts,
  resolveActionCompletionKind,
} from "skole-parser";
import type { ChildPresence } from "../types.ts";

const ORDER = "aendring svarfrist betaling tur foedselsdag husk".split(" ");
const DAYS = "Søndag Mandag Tirsdag Onsdag Torsdag Fredag Lørdag".split(" ");
const LEGACY_RE =
  /^(?:Pak til i morgen|Mandag \/ næste skoledag|Sidste tjek inden afgang|Forældreopgaver i dagtimerne)$/;
const DEAD_RE = /^(?:ikke[_ ]kommet|unknown|unavailable)$/i;

/** Selects, deduplicates, and ranks hero preview actions matching `focusIso` (or `[startIso..focusIso]`). */
export function selectHeroPreviewItems(
  actions: ExtractedAction[],
  focusIso: string,
  maxVisible = 3,
  startIso?: string,
) {
  const min = startIso && startIso < focusIso ? startIso : focusIso;
  const inWin = (d: string | null) => d !== null && d >= min && d <= focusIso;
  const prio = (t: ItemType) => (ORDER.includes(t) ? ORDER.indexOf(t) : 99);
  const sorted = actions
    .filter((a) => inWin(a.date) || inWin(a.deadline))
    .sort(
      (a, b) =>
        prio(a.type) - prio(b.type) ||
        (a.deadline === focusIso ? 0 : 1) - (b.deadline === focusIso ? 0 : 1),
    );
  const kept: Array<[ExtractedAction, string, string, boolean]> = [];
  const sub = (s: string, el: boolean, l: string) =>
    (el && s.length >= 6 && l.startsWith(s)) ||
    (s.length >= 12 && l.startsWith(`${s} `));
  for (const a of sorted) {
    const raw = a.title.trim().toLowerCase().replace(/\s+/g, " ");
    const c = (a.child ?? "").trim().toLowerCase();
    const el = /(?:\.\.\.|…)$/.test(raw);
    const n = raw.replace(/[\s.…,!?:;\-–—'"]+$/g, "");
    if (
      !kept.some(
        ([, kc, kn, ke]) =>
          kc === c && (kn === n || sub(kn, ke, n) || sub(n, el, kn)),
      )
    ) {
      kept.push([a, c, n, el]);
    }
  }
  const ranked = kept.map(([a]) => a);
  const limit = Math.max(0, maxVisible);
  return {
    totalCount: ranked.length,
    visible: ranked.slice(0, limit),
    overflow: ranked.slice(limit),
  };
}

/** Formats compact Danish completion breakdown (`1 pakket · 2 set`, or `0 klaret`). */
export function formatDoneActionsSummary(
  doneActions?: ExtractedAction[],
  fallbackCount = 0,
): string {
  if (!doneActions) return `${fallbackCount} klaret`;
  if (doneActions.length === 0) return "0 klaret";
  let [p, u, s] = [0, 0, 0];
  for (const a of doneActions) {
    const k = resolveActionCompletionKind(a);
    if (k === "pakket") p += 1;
    else if (k === "udfoert") u += 1;
    else s += 1;
  }
  return [p && `${p} pakket`, u && `${u} udført`, s && `${s} set`]
    .filter(Boolean)
    .join(" · ");
}

/** Filters dead "Ikke kommet"/unknown presence pills, keeping active or today's scheduled pills. */
export function filterActivePresencePills(
  presence: ChildPresence[],
  isFutureFocus: boolean,
): ChildPresence[] {
  const hasSched = (p: ChildPresence) =>
    !!(p.checkInTime || p.checkOutTime || p.exitTime) ||
    !!(p.selfDeciderStartTime || p.spareTimeActivity || p.sleepSummary);
  return presence.filter(
    (p) =>
      (p.statusCode !== 0 && !DEAD_RE.test(p.statusLabel.trim())) ||
      (!isFutureFocus && hasSched(p)),
  );
}

/** Formats concise single-line summary for a hero child presence pill. */
export function formatPresencePillText(p: ChildPresence): string {
  const parts = [
    `${p.childName}: ${p.statusLabel}${p.location ? ` (${p.location})` : ""}`,
  ];
  if (p.checkInTime && !p.isPickedUp) parts.push(`Ind ${p.checkInTime}`);
  if (p.checkOutTime)
    parts.push(`${p.checkOutTime}${p.exitWith ? ` ${p.exitWith}` : ""}`);
  else if (p.exitTime)
    parts.push(`Hentes ${p.exitTime}${p.exitWith ? ` (${p.exitWith})` : ""}`);
  else if (p.exitWith) parts.push(`Henter: ${p.exitWith}`);
  if (p.spareTimeActivity) parts.push(p.spareTimeActivity);
  if (p.sleepSummary) parts.push(`Lur ${p.sleepSummary}`);
  if (p.selfDeciderStartTime) parts.push(`Gå-selv ${p.selfDeciderStartTime}`);
  return parts.join(" · ");
}

/** Resolves the Overblik hero eyebrow heading from circadian phase and target date. */
export function resolveHeroEyebrow(
  label: string | undefined,
  iso: string,
  isFuture: boolean,
  isTom: boolean,
): string {
  if (label?.startsWith("Nattero") || (label && !LEGACY_RE.test(label)))
    return label;
  if (!isFuture) return "Dagens overblik";
  const pt = parseIsoParts(iso);
  const dow = pt
    ? new Date(Date.UTC(pt.year, pt.month - 1, pt.day)).getUTCDay()
    : -1;
  const pre = isTom ? "Forbered i morgen" : "Forbered næste skoledag";
  return dow >= 0 && DAYS[dow] ? `${pre} · ${DAYS[dow]}` : pre;
}
