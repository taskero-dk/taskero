import type { AulaAttributionDebug, AulaChild } from "../types.ts";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchesTokenBoundary(haystack: string, token: string): boolean {
  const clean = token.trim();
  if (clean.length < 2 || !haystack) return false;
  const escaped = escapeRegExp(clean);
  const re = new RegExp(
    `(?:^|[^\\p{L}\\d])${escaped}(?:s)?(?:$|[^\\p{L}\\d])`,
    "iu",
  );
  return re.test(haystack);
}

/** Matches Danish class formats like "2A", "2.A", and "2. A" as well as room/group names. */
export function matchesClassToken(
  haystack: string,
  className: string | null | undefined,
): boolean {
  const clean = (className ?? "").trim();
  if (clean.length < 2 || !haystack) return false;
  const gradeLetter = /^(\d{1,2})\s*\.?\s*([a-zæøå])$/i.exec(clean);
  if (gradeLetter?.[1] && gradeLetter[2]) {
    const grade = escapeRegExp(gradeLetter[1]);
    const letter = escapeRegExp(gradeLetter[2]);
    const re = new RegExp(
      `(?:^|[^\\p{L}\\d])(?:${grade}\\s*\\.\\s*${letter}|${grade}${letter})(?:$|[^\\p{L}\\d])`,
      "iu",
    );
    return re.test(haystack);
  }
  return matchesTokenBoundary(haystack, clean);
}

function matchExplicitTextSubset(
  children: AulaChild[],
  text: string,
): AulaChild[] {
  return children.filter(
    (child) =>
      matchesTokenBoundary(text, child.firstName) ||
      matchesClassToken(text, child.className),
  );
}

function asRecords(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Record<string, unknown> =>
    Boolean(item && typeof item === "object"),
  );
}

function summarizeStructuralEntries(raw: unknown, maxItems: number): unknown[] {
  if (!Array.isArray(raw)) return [];
  const keys = [
    "id",
    "profileId",
    "institutionProfileId",
    "childProfileId",
    "userId",
    "groupId",
    "role",
    "type",
    "name",
    "fullName",
    "displayName",
    "shortName",
    "groupName",
    "institutionCode",
  ];
  return raw.slice(0, maxItems).map((entry) => {
    if (!entry || typeof entry !== "object") return entry;
    const rec = entry as Record<string, unknown>;
    const summary: Record<string, unknown> = {};
    for (const k of keys) {
      if (rec[k] !== undefined && rec[k] !== null && rec[k] !== "") {
        summary[k] = rec[k];
      }
    }
    return summary;
  });
}

function collectEntityIds(raw: unknown): Set<string> {
  const out = new Set<string>();
  if (!Array.isArray(raw)) return out;
  for (const item of raw) {
    if (typeof item === "string" || typeof item === "number") {
      const s = String(item).trim();
      if (s) out.add(s);
      continue;
    }
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    for (const key of [
      "id",
      "profileId",
      "institutionProfileId",
      "childProfileId",
      "userId",
    ]) {
      const val = rec[key];
      if (val !== undefined && val !== null && val !== "") {
        out.add(String(val).trim());
      }
    }
  }
  return out;
}

function collectMetaNames(raw: unknown): string[] {
  const out: string[] = [];
  for (const rec of asRecords(raw)) {
    for (const key of [
      "displayName",
      "fullName",
      "name",
      "firstName",
      "shortName",
    ]) {
      const val = rec[key];
      if (typeof val === "string" && val.trim()) out.push(val.trim());
    }
  }
  return out;
}

function matchChildrenByNameList(
  children: AulaChild[],
  names: string[],
): AulaChild[] {
  const matched: AulaChild[] = [];
  for (const child of children) {
    const fullLower = child.name.trim().toLowerCase();
    const hit = names.some(
      (n) =>
        (fullLower.length >= 2 && n.toLowerCase() === fullLower) ||
        matchesTokenBoundary(n, child.firstName),
    );
    if (hit) matched.push(child);
  }
  return matched;
}

function formatAttribution(
  matched: AulaChild[],
  matchReason: string,
  institutionCode: string | null,
  rawObj: Record<string, unknown> | undefined,
  regardingChildren: unknown,
  recipients: unknown,
  sharedWithGroups: unknown,
): { childName?: string; debugMeta: AulaAttributionDebug } {
  const uniqueNames: string[] = [];
  for (const child of matched) {
    if (!uniqueNames.includes(child.firstName))
      uniqueNames.push(child.firstName);
  }
  const childName =
    uniqueNames.length > 0 ? uniqueNames.join(" & ") : undefined;
  return {
    ...(childName ? { childName } : {}),
    debugMeta: {
      matchedChild: childName ?? null,
      matchReason,
      institutionCode,
      rawKeys: rawObj ? Object.keys(rawObj).slice(0, 32) : [],
      regardingChildrenRaw: summarizeStructuralEntries(regardingChildren, 6),
      recipientsRaw: summarizeStructuralEntries(recipients, 12),
      sharedWithGroupsRaw: summarizeStructuralEntries(sharedWithGroups, 8),
    },
  };
}

function tryNarrowMultiMatch(
  candidates: AulaChild[],
  baseReason: string,
  subjectOrTitle: string,
  bodyText: string,
): { matched: AulaChild[]; reason: string } {
  if (candidates.length > 1) {
    const bySub = matchExplicitTextSubset(candidates, subjectOrTitle);
    if (bySub.length > 0 && bySub.length < candidates.length) {
      return { matched: bySub, reason: `${baseReason}-narrowed-subject` };
    }
    const byBody = matchExplicitTextSubset(candidates, bodyText);
    if (byBody.length > 0 && byBody.length < candidates.length) {
      return { matched: byBody, reason: `${baseReason}-narrowed-body` };
    }
  }
  return { matched: candidates, reason: baseReason };
}

/**
 * Resolve which child(ren) an Aula message or post pertains to across 5 priority signals
 * without collapsing single-child items onto all siblings.
 */
export function resolveChildAttribution(params: {
  children: AulaChild[];
  regardingChildren?: unknown;
  recipients?: unknown;
  sharedWithGroups?: unknown;
  belongsToProfiles?: unknown;
  institutionCode?: string | null;
  institutionName?: string | null;
  subjectOrTitle: string;
  bodyText: string;
  rawObj?: Record<string, unknown>;
}): { childName?: string; debugMeta: AulaAttributionDebug } {
  const instCodes = new Set<string>();
  if (params.institutionCode?.trim()) {
    instCodes.add(params.institutionCode.trim());
  }
  for (const rec of [
    ...asRecords(params.recipients),
    ...asRecords(params.sharedWithGroups),
  ]) {
    if (typeof rec.institutionCode === "string" && rec.institutionCode.trim()) {
      instCodes.add(rec.institutionCode.trim());
    }
  }
  const primaryInstCode = [...instCodes][0] ?? null;

  const done = (matched: AulaChild[], reason: string) =>
    formatAttribution(
      matched,
      reason,
      primaryInstCode,
      params.rawObj,
      params.regardingChildren,
      params.recipients,
      params.sharedWithGroups,
    );

  // Signal 1: Explicit profile / child / institutionProfile ID match
  const ids = new Set<string>([
    ...collectEntityIds(params.regardingChildren),
    ...collectEntityIds(params.belongsToProfiles),
    ...collectEntityIds(params.recipients),
  ]);
  const idMatches = params.children.filter(
    (c) =>
      ids.has(c.id) ||
      (c.profileId && ids.has(c.profileId)) ||
      (c.userId && ids.has(c.userId)),
  );
  if (idMatches.length > 0) {
    const res = tryNarrowMultiMatch(
      idMatches,
      "id",
      params.subjectOrTitle,
      params.bodyText,
    );
    return done(res.matched, res.reason === "id" ? "id-match" : res.reason);
  }

  // Signal 2: Explicit name match in regardingChildren / recipients metadata
  const metaNames = [
    ...collectMetaNames(params.regardingChildren),
    ...collectMetaNames(params.recipients),
  ];
  const metaNameMatches = matchChildrenByNameList(params.children, metaNames);
  if (metaNameMatches.length > 0) {
    const res = tryNarrowMultiMatch(
      metaNameMatches,
      "meta",
      params.subjectOrTitle,
      params.bodyText,
    );
    return done(res.matched, res.reason === "meta" ? "meta-name" : res.reason);
  }

  // Signal 3: Group / class ID or group name match
  const groupIds = new Set<string>();
  const groupNames: string[] = [];
  for (const rec of [
    ...asRecords(params.sharedWithGroups),
    ...asRecords(params.recipients),
  ]) {
    for (const k of ["id", "groupId"]) {
      if (rec[k] !== undefined && rec[k] !== null && rec[k] !== "") {
        groupIds.add(String(rec[k]).trim());
      }
    }
    for (const k of ["name", "groupName", "shortName"]) {
      const val = rec[k];
      if (typeof val === "string" && val.trim().length >= 2) {
        groupNames.push(val.trim().toLowerCase());
      }
    }
  }
  const groupMatches = params.children.filter((child) => {
    const ownIds = new Set(
      [child.classGroupId ?? "", ...(child.groupIds ?? [])].filter(Boolean),
    );
    if ([...ownIds].some((gid) => groupIds.has(gid))) return true;
    const ownNames = [child.className ?? "", ...(child.groupNames ?? [])]
      .map((s) => s.trim().toLowerCase())
      .filter((s) => s.length >= 2);
    return ownNames.some((gn) =>
      groupNames.some((cand) => cand === gn || matchesTokenBoundary(cand, gn)),
    );
  });
  if (groupMatches.length > 0) return done(groupMatches, "group-match");

  // Signal 4: Word-boundary child firstName or className inside subject + body
  const combinedText = `${params.subjectOrTitle}\n${params.bodyText}`;
  const textMatches = matchExplicitTextSubset(params.children, combinedText);
  if (textMatches.length > 0) return done(textMatches, "text-name-or-class");

  // Signal 5: Institution narrowing (daycare vs school, or single-child family)
  const instNameLow = (params.institutionName ?? "").trim().toLowerCase();
  const instMatches = params.children.filter((child) => {
    if (
      child.institutionCode &&
      [...instCodes].some(
        (code) => code.toLowerCase() === child.institutionCode.toLowerCase(),
      )
    ) {
      return true;
    }
    const ownInst = child.institutionName.trim().toLowerCase();
    return (
      ownInst.length >= 4 &&
      instNameLow.length >= 4 &&
      (ownInst.includes(instNameLow) || instNameLow.includes(ownInst))
    );
  });
  if (
    instMatches.length > 0 &&
    (instMatches.length < params.children.length ||
      params.children.length === 1)
  ) {
    return done(instMatches, "institution-narrowing");
  }

  return done([], "unmatched");
}

/**
 * Match an item's child attribution against the currently selected child tab without
 * silently cloning unassigned items onto every child tab.
 */
export function doesChildFilterMatch(
  itemChild: string | null | undefined,
  selectedChild: string,
  includeUnassigned = false,
): boolean {
  const sel = selectedChild.trim();
  if (!sel || sel === "ALL") return true;
  if (!itemChild?.trim()) return includeUnassigned;

  const tokens = itemChild
    .split(/\s*(?:&|,|\/|\bog\b)\s*/i)
    .map((t) => t.trim())
    .filter(Boolean);
  const selLower = sel.toLowerCase();
  if (tokens.some((t) => t.toLowerCase() === selLower)) return true;
  return matchesTokenBoundary(itemChild, sel);
}
