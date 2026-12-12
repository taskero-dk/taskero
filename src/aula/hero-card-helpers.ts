import {
  addDaysIso,
  type ExtractedAction,
  formatPickedUpShort,
  type ItemType,
  parseIsoParts,
} from "skole-parser";
import type { ChildPresence } from "../types.ts";
import { resolveMilestoneCompletionKind } from "./action-milestones.ts";

const ORDER = "aendring svarfrist betaling tur foedselsdag husk".split(" ");
const DAYS = "Søndag Mandag Tirsdag Onsdag Torsdag Fredag Lørdag".split(" ");
const LEGACY_RE =
  /^(?:Pak til i morgen|Mandag \/ næste skoledag|Sidste tjek inden afgang|Forældreopgaver i dagtimerne)$/;
const DEAD_RE = /^(?:ikke[_ ]kommet|ikke[_ ]mødt|unknown|unavailable)$/i;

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
    const k = resolveMilestoneCompletionKind(a);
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
      (p.statusCode !== 0 &&
        p.statusCode !== 9 &&
        !DEAD_RE.test(p.statusLabel.trim())) ||
      (!isFutureFocus && hasSched(p)),
  );
}

/** Formats concise single-line summary for a hero child presence pill. */
export function formatPresencePillText(p: ChildPresence): string {
  if (p.statusCode === 1 || p.statusCode === 2) {
    return `${p.childName}: ${p.statusLabel}`;
  }
  const isUnarrived = p.statusCode === 0 || p.statusCode === 9;
  const parts = [
    `${p.childName}: ${p.statusLabel}${!isUnarrived && p.location ? ` (${p.location})` : ""}`,
  ];
  if (!isUnarrived && p.checkInTime && !p.isPickedUp) {
    parts.push(`Tjekket ind: ${p.checkInTime}`);
  }
  const shortExitWith = formatPickedUpShort(p.exitWith);
  if (!isUnarrived && p.checkOutTime) {
    parts.push(`${p.checkOutTime}${shortExitWith ? ` ${shortExitWith}` : ""}`);
  } else if (p.exitTime) {
    parts.push(
      `Hentes ${p.exitTime}${shortExitWith ? ` (${shortExitWith})` : ""}`,
    );
  } else if (shortExitWith) {
    parts.push(`Henter: ${shortExitWith}`);
  }
  if (p.spareTimeActivity) parts.push(p.spareTimeActivity);
  if (!isUnarrived && p.sleepSummary) parts.push(`Lur ${p.sleepSummary}`);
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

const PARENT_HERO_LABELS = {
  betaling: ["betaling", "betalinger"],
  svarfrist: ["svarfrist", "svarfrister"],
  foedselsdag: ["fødselsdag", "fødselsdage"],
} as const;

export const isDueParentAction = (a: ExtractedAction): boolean =>
  a.type === "betaling" || a.type === "svarfrist" || a.type === "foedselsdag";

export function matchesActionDateWindow(
  a: ExtractedAction,
  startIso: string,
  endIso: string,
): boolean {
  return (
    (a.date !== null && a.date >= startIso && a.date <= endIso) ||
    (a.deadline !== null && a.deadline >= startIso && a.deadline <= endIso)
  );
}

/** Combines focus preview items with due parent tasks in `[todayIso..focusIso]` and formats Hero headline. */
export function resolveHeroFocusSummary({
  baseItems,
  pendingActions,
  doneActions,
  doneBaseCount,
  todayIso,
  focusIso,
  dayLabel,
}: {
  baseItems: ExtractedAction[];
  pendingActions: ExtractedAction[];
  doneActions?: ExtractedAction[];
  doneBaseCount: number;
  todayIso: string;
  focusIso: string;
  dayLabel: string;
}) {
  const isFuture = focusIso > todayIso;
  const baseIds = new Set(baseItems.map((a) => a.id));
  const isDueInWin = (a: ExtractedAction) =>
    isDueParentAction(a) && matchesActionDateWindow(a, todayIso, focusIso);
  const combined = isFuture
    ? [
        ...baseItems,
        ...pendingActions.filter((a) => !baseIds.has(a.id) && isDueInWin(a)),
      ]
    : baseItems;
  const dueParents = combined.filter(isDueParentAction);
  const doneForFocus =
    doneBaseCount > 0 || !isFuture
      ? doneBaseCount
      : (doneActions ?? []).filter(isDueInWin).length;
  const first = combined[0]?.type;
  const parentKey =
    first &&
    first in PARENT_HERO_LABELS &&
    combined.every((a) => a.type === first)
      ? (first as keyof typeof PARENT_HERO_LABELS)
      : null;
  const headline =
    combined.length === 0
      ? doneForFocus === 0
        ? `Intet særligt ${dayLabel}`
        : !isFuture
          ? "Alt til i dag er klaret 🎉"
          : focusIso === addDaysIso(todayIso, 1)
            ? "Alt er parat til i morgen 🎉"
            : "Alt er parat til næste skoledag 🎉"
      : dueParents.length === combined.length
        ? parentKey
          ? `${combined.length} ${combined.length === 1 ? PARENT_HERO_LABELS[parentKey][0] : PARENT_HERO_LABELS[parentKey][1]} ${dayLabel}`
          : `${combined.length} betaling / svarfrist ${dayLabel}`
        : `${combined.length} ${combined.length === 1 ? "vigtig" : "vigtige"} ${dayLabel}`;
  const mixedParentNote =
    dueParents.length > 0 && dueParents.length < combined.length
      ? ` · ${dueParents.length} betaling / svarfrist`
      : "";
  return {
    visible: combined.slice(0, 3),
    overflow: combined.slice(3),
    headline,
    mixedParentNote,
  };
}
