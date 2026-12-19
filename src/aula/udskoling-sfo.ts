import type { AulaChild } from "../types.ts";
import { doesChildFilterMatch } from "./child-attribution.ts";

const GRADE_LABELED_RE =
  /(?:^|[^a-zæøå0-9])(?:klasse|kl\.?|årgang|årg\.?|udskoling)?\s*(10|[0-9])\s*\.\s*(?:kl(?:asse|\.)?|årg(?:ang|\.)?|tr(?:in|\.)?|[a-zæøå](?=$|[^a-zæøå0-9]))/i;
const GRADE_COMPACT_RE =
  /(?:^|[^a-zæøå0-9])(10|[0-9])[a-zæøå](?=$|[^a-zæøå0-9])/i;
const GRADE_STANDALONE_RE = /^\s*(10|[0-9])\s*\.?\s*$/;
const GRADE_AFTER_LABEL_RE =
  /(?:^|[^a-zæøå0-9])(?:klasse|kl\.?)\s+(10|[0-9])(?=$|[^a-zæøå0-9/])/i;

/** Parses a Danish school grade number (0-10) from a class or group label. */
export function parseDanishSchoolGrade(label?: string | null): number | null {
  const raw = label?.trim();
  if (!raw) return null;
  for (const re of [
    GRADE_LABELED_RE,
    GRADE_AFTER_LABEL_RE,
    GRADE_COMPACT_RE,
    GRADE_STANDALONE_RE,
  ]) {
    const m = re.exec(raw);
    if (!m?.[1]) continue;
    const grade = Number(m[1]);
    if (Number.isInteger(grade) && grade >= 0 && grade <= 10) return grade;
  }
  return null;
}

/** Returns true when a child's detected school grade is in Danish udskoling (7.-9. kl.). */
export function isUdskolingChild(
  child: Pick<AulaChild, "className" | "groupNames">,
): boolean {
  const fromClass = parseDanishSchoolGrade(child.className);
  if (fromClass !== null) return fromClass >= 7 && fromClass <= 9;
  const groupGrades = (child.groupNames ?? [])
    .map((g) => parseDanishSchoolGrade(g))
    .filter((g): g is number => g !== null);
  if (groupGrades.length === 0) return false;
  return groupGrades.every((g) => g >= 7 && g <= 9);
}

/** Returns true when a child's detected school grade is 5.-9. kl. (assignment/hand-in focus). */
export function isAssignmentGradeChild(
  child: Pick<AulaChild, "className" | "groupNames">,
): boolean {
  const fromClass = parseDanishSchoolGrade(child.className);
  if (fromClass !== null) return fromClass >= 5 && fromClass <= 9;
  const groupGrades = (child.groupNames ?? [])
    .map((g) => parseDanishSchoolGrade(g))
    .filter((g): g is number => g !== null);
  return groupGrades.length > 0 && groupGrades.every((g) => g >= 5 && g <= 9);
}

/** Returns true when every active child (respecting selectedChild) is in 7.-9. kl. */
export function areAllActiveChildrenUdskoling(
  childrenList: readonly Pick<
    AulaChild,
    "firstName" | "className" | "groupNames"
  >[],
  selectedChild = "ALL",
): boolean {
  const active =
    selectedChild === "ALL" || !selectedChild.trim()
      ? childrenList
      : childrenList.filter((c) =>
          doesChildFilterMatch(c.firstName, selectedChild, false),
        );
  return active.length > 0 && active.every((c) => isUdskolingChild(c));
}

/** Hides the SFO nav tab when all active children are in 7.-9. kl., unless force-shown in settings. */
export function shouldHideSfoNavTab(params: {
  childrenList: readonly Pick<
    AulaChild,
    "firstName" | "className" | "groupNames"
  >[];
  selectedChild?: string;
  forceShowSfoTab?: boolean;
}): boolean {
  if (params.forceShowSfoTab) return false;
  return areAllActiveChildrenUdskoling(
    params.childrenList,
    params.selectedChild ?? "ALL",
  );
}
