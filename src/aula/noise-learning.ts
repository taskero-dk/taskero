import { type ExtractedAction, hashContent } from "skole-parser";
import { isManualReminderAction } from "../manual/manual-reminders-types.ts";
import type {
  LearnedNoiseRule,
  NoiseFlagEvent,
  UserNoiseProfile,
} from "../types.ts";

export type NoiseProfileWithRestored = UserNoiseProfile & {
  restoredIds?: string[];
};

export const EMPTY_NOISE_PROFILE: NoiseProfileWithRestored = {
  dismissedIds: [],
  flagEvents: [],
  learnedRules: [],
};

const NOISE_STOPWORDS = new Set(
  (
    "alle,at,barn,bliver,børn,dag,dage,den,denne,der,deres,det,dig,du,efter," +
    "eller,en,er,et,evt,for,fra,fredag,fx,følger,gerne,god,gode,har,husk,hvis," +
    "igen,inden,info,jer,jeres,kan,kl,klasse,klassen,lidt,lille,lørdag,man," +
    "mandag,med,meget,mere,morgen,må,nye,næste,og,om,onsdag,opslag,pga,på," +
    "senest,sidste,skal,skole,skolen,som,stor,store,så,søndag,til,tirsdag," +
    "torsdag,uge,ved,vi,vores"
  ).split(","),
);

function normalizeTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s.…,!?:;\-–—'"]+/g, " ")
    .trim();
}

function tokenizeNoiseText(raw: string): Array<{ stem: string; word: string }> {
  const out: Array<{ stem: string; word: string }> = [];
  const seen = new Set<string>();
  for (const token of raw.split(/\s+/)) {
    const clean = token.replace(/[^a-zA-ZæøåÆØÅ0-9]/g, "");
    const lower = clean.toLowerCase();
    if (lower.length < 3 || /^\d+$/.test(lower) || NOISE_STOPWORDS.has(lower)) {
      continue;
    }
    const stem =
      lower.length > 4
        ? lower.replace(/(?:erne|ene|er|en|et|e|s)$/, "")
        : lower;
    if (stem.length < 3 || seen.has(stem)) continue;
    seen.add(stem);
    out.push({ stem, word: clean });
  }
  return out;
}

/** Extracts distinctive Danish stems and readable surface words from an action. */
export function extractNoiseFeatures(
  action: Pick<ExtractedAction, "title" | "quote">,
): { stems: string[]; wordsByStem: Record<string, string> } {
  const titleToks = tokenizeNoiseText(action.title);
  const combined =
    titleToks.length >= 2
      ? titleToks
      : tokenizeNoiseText(`${action.title} ${action.quote}`);
  const stems: string[] = [];
  const wordsByStem: Record<string, string> = {};
  for (const t of combined) {
    stems.push(t.stem);
    wordsByStem[t.stem] = t.word;
  }
  return { stems, wordsByStem };
}

function stemsMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 8) {
    return a.startsWith(b) || b.startsWith(a);
  }
  return false;
}

function sharedStemPairs(
  stemsA: string[],
  stemsB: string[],
): Array<[string, string]> {
  const shared: Array<[string, string]> = [];
  for (const a of stemsA) {
    const hit = stemsB.find((b) => stemsMatch(a, b));
    if (hit) shared.push([a, hit]);
  }
  return shared;
}

function matchesStemsAndSource(
  candidateStems: string[],
  candidateSource: ExtractedAction["source"],
  rule: Pick<LearnedNoiseRule, "stems" | "source">,
): boolean {
  if (rule.stems.length === 0) return false;
  if (rule.source !== "any" && rule.source !== candidateSource) return false;
  return rule.stems.every((rs) =>
    candidateStems.some((cs) => stemsMatch(cs, rs)),
  );
}

/** Normalizes a possibly undefined or partial persisted noise profile. */
export function normalizeNoiseProfile(
  profile?: NoiseProfileWithRestored | null,
): NoiseProfileWithRestored {
  const restoredIds = [...new Set(profile?.restoredIds ?? [])].slice(-200);
  return {
    dismissedIds: [...(profile?.dismissedIds ?? [])],
    flagEvents: [...(profile?.flagEvents ?? [])],
    learnedRules: [...(profile?.learnedRules ?? [])],
    ...(restoredIds.length > 0 ? { restoredIds } : {}),
  };
}

/** True when an action matches a learned per-user noise rule. */
export function matchesNoiseRule(
  action: Pick<ExtractedAction, "title" | "quote" | "source">,
  rule: LearnedNoiseRule,
): boolean {
  const { stems } = extractNoiseFeatures(action);
  return matchesStemsAndSource(stems, action.source, rule);
}

function buildRuleLabel(
  ruleStems: string[],
  wordsA: Record<string, string>,
  wordsB: Record<string, string>,
): string {
  const labels = ruleStems.map((s) => {
    const raw = wordsA[s] ?? wordsB[s] ?? s;
    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
  });
  return labels.join(" · ");
}

/**
 * Records a user's `Støj` mark, immediately suppressing the item and promoting
 * a generalized learned noise rule when similar items are marked 2+ times.
 */
export function recordNoiseFlag(
  rawProfile: NoiseProfileWithRestored | undefined,
  action: Pick<
    ExtractedAction,
    "id" | "title" | "quote" | "source" | "type" | "child"
  >,
  nowIso: string,
): {
  nextProfile: NoiseProfileWithRestored;
  promotedRule: LearnedNoiseRule | null;
  reinforcedRule: LearnedNoiseRule | null;
} {
  const profile = normalizeNoiseProfile(rawProfile);
  const restoredIds = (profile.restoredIds ?? []).filter(
    (id) => id !== action.id,
  );
  const { stems, wordsByStem } = extractNoiseFeatures(action);
  const event: NoiseFlagEvent = {
    id: action.id,
    title: action.title,
    normalizedTitle: normalizeTitle(action.title),
    stems,
    wordsByStem,
    source: action.source,
    type: action.type,
    child: action.child ?? null,
    flaggedAt: nowIso,
  };

  const dismissedIds = profile.dismissedIds.includes(action.id)
    ? profile.dismissedIds
    : [...profile.dismissedIds, action.id].slice(-200);
  const flagEvents = [
    event,
    ...profile.flagEvents.filter((e) => e.id !== action.id),
  ].slice(0, 120);

  let promotedRule: LearnedNoiseRule | null = null;
  let reinforcedRule: LearnedNoiseRule | null = null;
  const learnedRules = profile.learnedRules.map((rule) => {
    if (!matchesStemsAndSource(stems, action.source, rule)) return rule;
    const updated: LearnedNoiseRule = {
      ...rule,
      matchCount: rule.matchCount + 1,
      lastMatchedAt: nowIso,
    };
    reinforcedRule ??= updated;
    return updated;
  });

  if (!reinforcedRule && stems.length > 0) {
    let bestMatch: {
      prior: NoiseFlagEvent;
      ruleStems: string[];
      score: number;
    } | null = null;

    for (const prior of profile.flagEvents) {
      if (prior.id === action.id) continue;
      const pairs = sharedStemPairs(stems, prior.stems);
      if (pairs.length === 0) continue;
      const ruleStems = pairs
        .map(([a, b]) => (a.length <= b.length ? a : b))
        .slice(0, 4);
      const union = stems.length + prior.stems.length - pairs.length;
      const jaccard = union > 0 ? pairs.length / union : 0;
      const hasCompound = ruleStems.some((s) => s.length >= 9);
      const qualifies =
        (pairs.length >= 2 && (jaccard >= 0.45 || pairs.length >= 3)) ||
        (hasCompound && pairs.length >= 1);
      if (!qualifies) continue;
      const score = pairs.length * 10 + Math.round(jaccard * 10);
      if (!bestMatch || score > bestMatch.score) {
        bestMatch = { prior, ruleStems, score };
      }
    }

    if (bestMatch) {
      const ruleSource =
        bestMatch.prior.source === action.source ? action.source : "any";
      const sorted = [...bestMatch.ruleStems].sort();
      const ruleId = hashContent(`${ruleSource}|${sorted.join("|")}`);
      const alreadyExists = learnedRules.some((r) => r.id === ruleId);
      if (!alreadyExists) {
        promotedRule = {
          id: ruleId,
          label: buildRuleLabel(
            bestMatch.ruleStems,
            wordsByStem,
            bestMatch.prior.wordsByStem,
          ),
          stems: bestMatch.ruleStems,
          source: ruleSource,
          createdAt: nowIso,
          lastMatchedAt: nowIso,
          matchCount: 2,
        };
        learnedRules.unshift(promotedRule);
      }
    }
  }

  return {
    nextProfile: {
      dismissedIds,
      flagEvents,
      learnedRules,
      ...(restoredIds.length > 0 ? { restoredIds } : {}),
    },
    promotedRule,
    reinforcedRule,
  };
}

/** Reverses a single noise flag, adds an explicit restore override, and prunes weak rules. */
export function undoNoiseFlag(
  rawProfile: NoiseProfileWithRestored | undefined,
  actionId: string,
): NoiseProfileWithRestored {
  const profile = normalizeNoiseProfile(rawProfile);
  const dismissedIds = profile.dismissedIds.filter((id) => id !== actionId);
  const flagEvents = profile.flagEvents.filter((e) => e.id !== actionId);
  const prevRestored = profile.restoredIds ?? [];
  const restoredIds = prevRestored.includes(actionId)
    ? prevRestored
    : [...prevRestored, actionId].slice(-200);
  const learnedRules = profile.learnedRules
    .map((rule) => {
      const supportCount = flagEvents.filter((ev) =>
        matchesStemsAndSource(ev.stems, ev.source, rule),
      ).length;
      return { ...rule, matchCount: supportCount };
    })
    .filter((rule) => rule.matchCount >= 2);
  return { dismissedIds, flagEvents, learnedRules, restoredIds };
}

/** Removes one learned noise rule while leaving individually dismissed items intact. */
export function removeLearnedNoiseRule(
  rawProfile: NoiseProfileWithRestored | undefined,
  ruleId: string,
): NoiseProfileWithRestored {
  const profile = normalizeNoiseProfile(rawProfile);
  return {
    ...profile,
    learnedRules: profile.learnedRules.filter((r) => r.id !== ruleId),
  };
}

/** Returns an empty per-user noise profile. */
export function clearNoiseProfile(): NoiseProfileWithRestored {
  return { dismissedIds: [], flagEvents: [], learnedRules: [] };
}

export interface SuppressedNoiseItem {
  action: ExtractedAction;
  reason: "dismissed" | "learned_rule";
  ruleLabel?: string;
  ruleId?: string;
}

/** Splits actions into visible items and locally suppressed noise with explanation. */
export function filterActionsWithNoiseProfile(
  actions: ExtractedAction[],
  rawProfile?: NoiseProfileWithRestored | null,
): { visible: ExtractedAction[]; suppressed: SuppressedNoiseItem[] } {
  const profile = normalizeNoiseProfile(rawProfile);
  if (profile.dismissedIds.length === 0 && profile.learnedRules.length === 0) {
    return { visible: actions, suppressed: [] };
  }

  const restoredSet = new Set(profile.restoredIds ?? []);
  const dismissedSet = new Set(profile.dismissedIds);
  const visible: ExtractedAction[] = [];
  const suppressed: SuppressedNoiseItem[] = [];

  for (const action of actions) {
    if (isManualReminderAction(action) || restoredSet.has(action.id)) {
      visible.push(action);
      continue;
    }
    if (dismissedSet.has(action.id)) {
      suppressed.push({ action, reason: "dismissed" });
      continue;
    }
    const matchedRule = profile.learnedRules.find((r) =>
      matchesNoiseRule(action, r),
    );
    if (matchedRule) {
      suppressed.push({
        action,
        reason: "learned_rule",
        ruleLabel: matchedRule.label,
        ruleId: matchedRule.id,
      });
      continue;
    }
    visible.push(action);
  }
  return { visible, suppressed };
}
