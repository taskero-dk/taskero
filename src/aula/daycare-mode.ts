import type { TimetableLesson } from "skole-parser";
import type { AulaChild, ChildPresence, UgeplanDocument } from "../types.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";

export type PresenceScope = "daycare" | "mixed" | "school";
type ChildRef = Partial<AulaChild> | null | undefined;

export interface ScopeDayCopy {
  todayLabel: string;
  nextDayLabel: string;
  placeLabel: string;
}

const DC_INST =
  /vuggestue|børnehave(?!klasse)|dagtilbud|daginst|skovbørnehave|skovvuggestue|skovbhv|børnehus/i;
const DC_GRP =
  /(?:^|[^a-zæøå0-9_])(?:stue[nr]?|krybbe[nr]?|vuggestue|børnehave(?!klasse)|dagtilbud)(?=$|[^a-zæøå0-9_])|[a-zæøå]+stue[nr]?(?=$|[^a-zæøå0-9_])/i;
const SCH_INST =
  /(?!førskole)(?:(?:^|[^a-zæøå0-9_])(?:skole[nr]?|sfo|fritidshjem|børnehaveklasse|indskoling)(?=$|[^a-zæøå0-9_])|[a-zæøå]+skole[nr]?(?=$|[^a-zæøå0-9_]))/i;
const SCH_CLS = /^\s*\d{1,2}\s*\.?\s*[a-zæøå]?\s*$/i;
const SFO_RE = /(?:^|[^a-zæøå0-9_])sfo(?=$|[^a-zæøå0-9_])/i;

export const isDaycareInstitutionName = (n?: string | null) =>
  Boolean(n && DC_INST.test(n));
export const isDaycareGroupName = (n?: string | null) =>
  Boolean(n && !SFO_RE.test(n) && !SCH_CLS.test(n) && DC_GRP.test(n));
export const isDaycarePresence = (p?: ChildPresence | null) =>
  Boolean(
    p &&
      (p.statusCode === 5 ||
        p.statusLabel === "Sover" ||
        p.sleepSummary ||
        isDaycareGroupName(p.location) ||
        isDaycareInstitutionName(p.location)),
  );

const matchKid = (c: ChildRef, n?: string | null) =>
  c?.firstName ? doesChildFilterMatch(n, c.firstName, false) : true;
const isSchP = (x: ChildPresence) =>
  x.statusCode === 6 ||
  x.statusCode === 7 ||
  Boolean(x.location && SCH_INST.test(x.location));
const isMetaDc = (c?: ChildRef) =>
  isDaycareInstitutionName(c?.institutionName) ||
  isDaycareGroupName(c?.className) ||
  Boolean(
    c &&
      !SCH_CLS.test(c.className ?? "") &&
      c.groupNames?.some(isDaycareGroupName),
  );
const isSchMeta = (c?: ChildRef) =>
  Boolean(
    c &&
      (SCH_INST.test(c.institutionName ?? "") ||
        SCH_CLS.test(c.className ?? "") ||
        c.groupNames?.some((g) => SCH_CLS.test(g) || SCH_INST.test(g))),
  );

/** True when child metadata clearly indicates a daycare (vuggestue/børnehave/stue) without school markers. */
export const isMetadataDaycareChild = (c?: ChildRef): boolean =>
  Boolean(c && isMetaDc(c) && !isSchMeta(c));

/** Returns neutral wording (`Dagen i dag` / `Næste hverdag`) for mixed daycare+school families. */
export function resolveScopeDayCopy(scope: PresenceScope): ScopeDayCopy {
  if (scope === "daycare") {
    return {
      todayLabel: "I institutionen i dag",
      nextDayLabel: "Næste dag",
      placeLabel: "I institutionen",
    };
  }
  if (scope === "mixed") {
    return {
      todayLabel: "Dagen i dag",
      nextDayLabel: "Næste hverdag",
      placeLabel: "Dagen i dag",
    };
  }
  return {
    todayLabel: "På skolen i dag",
    nextDayLabel: "Næste skoledag",
    placeLabel: "På skolen",
  };
}

/** True when child/scope has 0 own lessons & 0 own ugeplaner and daycare signals or empty-school scope. */
export function isChildDaycare(p: {
  child?: ChildRef;
  lessons?: readonly TimetableLesson[];
  ugeplaner?: readonly UgeplanDocument[];
  presence?: ChildPresence | readonly ChildPresence[] | null;
  hasScopePresenceOrPosts?: boolean;
}): boolean {
  const [l, u, c] = [p.lessons ?? [], p.ugeplaner ?? [], p.child];
  const ownL = c ? l.filter((x) => matchKid(c, x.child)) : l;
  const ownU = c
    ? u.filter((x) => (c.id && x.childId === c.id) || matchKid(c, x.childName))
    : u;
  if (ownL.length > 0 || ownU.length > 0) return false;
  const own = (p.presence ? [p.presence].flat() : []).filter(
    (x) => (c?.id && x.childId === c.id) || matchKid(c, x.childName),
  );
  if (isMetaDc(c) || own.some(isDaycarePresence)) return true;
  if (own.some(isSchP) || isSchMeta(c)) return false;
  return (
    ownL.length === 0 && ownU.length === 0 && Boolean(p.hasScopePresenceOrPosts)
  );
}

/** Resolves whether the active child filter covers daycare-only, mixed, or school-only children. */
export function resolvePresenceScope(p: {
  selectedChild: string;
  childrenList: readonly AulaChild[];
  lessons?: readonly TimetableLesson[];
  ugeplaner?: readonly UgeplanDocument[];
  presence?: readonly ChildPresence[];
  hasFilteredPostsOrThreads?: boolean;
}): PresenceScope {
  const pres = p.presence ?? [];
  const mc = (n?: string | null) =>
    doesChildFilterMatch(n, p.selectedChild, false);
  const kids = p.childrenList.filter((c) => mc(c.firstName));
  const empty =
    !(p.lessons ?? []).some((l) => mc(l.child)) &&
    !(p.ugeplaner ?? []).some((u) => mc(u.childName)) &&
    (pres.some((x) => mc(x.childName)) || Boolean(p.hasFilteredPostsOrThreads));
  if (!kids.length)
    return empty || pres.some((x) => mc(x.childName) && isDaycarePresence(x))
      ? "daycare"
      : "school";
  const dc = kids.filter((c) => {
    const hasOwnPresence = pres.some(
      (x) => (c.id && x.childId === c.id) || matchKid(c, x.childName),
    );
    return isChildDaycare({
      ...p,
      child: c,
      hasScopePresenceOrPosts: empty || hasOwnPresence,
    });
  }).length;
  return dc === 0 ? "school" : dc === kids.length ? "daycare" : "mixed";
}

/** Resolves Overblik daycare-only mode, including legacy props when childrenList is omitted. */
export function resolveOverblikDaycareOnly(p: {
  selectedChild: string;
  childrenList?: readonly AulaChild[];
  lessons?: readonly TimetableLesson[];
  ugeplaner?: readonly UgeplanDocument[];
  presence: readonly ChildPresence[];
  childFiltered: ReadonlyArray<{ source?: string; title: string }>;
  showSharedOnChild: boolean;
}): boolean {
  const mc = (n?: string | null) =>
    doesChildFilterMatch(n, p.selectedChild, p.showSharedOnChild);
  if (p.childrenList?.length) {
    return (
      resolvePresenceScope({
        selectedChild: p.selectedChild,
        childrenList: p.childrenList,
        lessons: p.lessons,
        ugeplaner: p.ugeplaner,
        presence: p.presence,
        hasFilteredPostsOrThreads: p.childFiltered.length > 0,
      }) === "daycare"
    );
  }
  const hasSchoolProps =
    (p.ugeplaner ?? []).some((u) => mc(u.childName)) ||
    (p.lessons ?? []).some((l) => mc(l.child));
  if (hasSchoolProps) return false;
  const scopedPres = p.presence.filter((x) => mc(x.childName));
  if (scopedPres.some(isDaycarePresence)) return true;
  return Boolean(
    p.lessons !== undefined &&
      p.ugeplaner !== undefined &&
      p.lessons.length === 0 &&
      p.ugeplaner.length === 0 &&
      (scopedPres.length > 0 || p.childFiltered.length > 0) &&
      !scopedPres.some(isSchP) &&
      !p.childFiltered.some(
        (a) => a.source === "timetable" || /\(fra skema\)/i.test(a.title),
      ),
  );
}
