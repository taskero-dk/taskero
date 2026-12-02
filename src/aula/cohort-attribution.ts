import type { AulaChild, AulaThreadItem } from "../types.ts";

function getRecipientIdentityKey(rec: Record<string, unknown>): string | null {
  for (const nameKey of ["fullName", "displayName", "name"]) {
    const val = rec[nameKey];
    if (typeof val === "string" && val.trim().length >= 3) {
      return `name:${val.trim().toLowerCase().replace(/\s+/g, " ")}`;
    }
  }
  for (const idKey of ["profileId", "institutionProfileId", "id", "userId"]) {
    const val = rec[idKey];
    if (val !== undefined && val !== null && String(val).trim() !== "") {
      return `id:${String(val).trim()}`;
    }
  }
  return null;
}

/** Deduplicates raw Aula recipient objects while preserving order. */
export function dedupeRecipientsList(
  rawList: unknown[],
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  const seen = new Set<string>();
  for (const entry of rawList) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const key = getRecipientIdentityKey(rec);
    if (!key) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(rec);
  }
  return out;
}

function parseAttributedNames(childName: string | undefined): string[] {
  if (!childName?.trim()) return [];
  return childName
    .split(/\s*&\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Narrows same-school multi-child threads using class parent/staff signatures
 * learned from unambiguous single-child threads in the same sync batch.
 */
export function narrowMultiChildThreadsByCohort(
  entries: Array<{ thread: AulaThreadItem; recipients: unknown[] }>,
  children: AulaChild[],
): Set<string> {
  const narrowedIds = new Set<string>();
  const childByFirst = new Map<string, AulaChild>();
  for (const child of children) {
    childByFirst.set(child.firstName.trim().toLowerCase(), child);
  }

  // Track which children own each recipient key across unambiguous single-child threads
  const keyOwners = new Map<string, Set<string>>();
  for (const entry of entries) {
    const names = parseAttributedNames(entry.thread.childName);
    if (names.length !== 1 || !names[0]) continue;
    const owner = names[0];
    const deduped = dedupeRecipientsList(entry.recipients);
    for (const rec of deduped) {
      const key = getRecipientIdentityKey(rec);
      if (!key) continue;
      let owners = keyOwners.get(key);
      if (!owners) {
        owners = new Set<string>();
        keyOwners.set(key, owners);
      }
      owners.add(owner);
    }
  }

  for (const entry of entries) {
    const names = parseAttributedNames(entry.thread.childName);
    if (names.length < 2) continue;
    const candidates = names
      .map((n) => childByFirst.get(n.toLowerCase()))
      .filter((c): c is AulaChild => Boolean(c));
    if (candidates.length < 2) continue;

    const instCodes = new Set(
      candidates.map((c) => c.institutionCode.trim()).filter(Boolean),
    );
    if (instCodes.size > 1) continue;

    const deduped = dedupeRecipientsList(entry.recipients);
    const seenKeys = new Set<string>();
    const scores = new Map<string, number>(
      candidates.map((c) => [c.firstName, 0]),
    );

    for (const rec of deduped) {
      const key = getRecipientIdentityKey(rec);
      if (!key || seenKeys.has(key)) continue;
      seenKeys.add(key);
      const owners = keyOwners.get(key);
      if (owners?.size !== 1) continue;
      const [soleOwner] = [...owners];
      if (soleOwner && scores.has(soleOwner)) {
        scores.set(soleOwner, (scores.get(soleOwner) ?? 0) + 1);
      }
    }

    const scoreList = candidates.map((c) => ({
      firstName: c.firstName,
      score: scores.get(c.firstName) ?? 0,
    }));
    const winners = scoreList.filter((s) => s.score >= 3);
    const zeros = scoreList.filter((s) => s.score === 0);

    if (winners.length === 1 && zeros.length === candidates.length - 1) {
      const winner = winners[0]?.firstName;
      if (!winner) continue;
      entry.thread.childName = winner;
      if (entry.thread.debugMeta) {
        entry.thread.debugMeta = {
          ...entry.thread.debugMeta,
          matchedChild: winner,
          matchReason: "id-narrowed-cohort",
        };
      }
      narrowedIds.add(entry.thread.threadId);
    }
  }

  return narrowedIds;
}
