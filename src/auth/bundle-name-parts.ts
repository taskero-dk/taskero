import type { AulaChild } from "../types.ts";

export const GENERIC_PERSON_LABELS = new Set([
  "ukendt",
  "kontoret",
  "lærer",
  "klasselærer",
  "skole/sfo",
  "skolen",
  "madbod",
  "mor",
  "far",
  "mor/far",
  "forældre",
]);

export const NON_PERSON_NAME_PARTS = new Set([
  ...GENERIC_PERSON_LABELS,
  ..."skole|klasse|klassen|team|teamet|kontor|ledelse|ledelsen|bestyrelse|bestyrelsen|afdeling|afdelingen|børnehave|børnehaven|børnehaveklasse|børnehaveklassen|vuggestue|vuggestuen|fritidshjem|fritidshjemmet|dansk|matematik|engelsk|tysk|idræt|musik|natur|vikar|pædagog|pædagoger|pædagogerne|lærere|lærerne|skoleleder|forældreråd|forældrerådet|børn|børnene|elever|eleverne|alle|aula|klub|klubben|person|barn|mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december".split(
    "|",
  ),
]);

export const PERSON_PART_RE = /^[A-ZÆØÅ][a-zæøåéèüäö]{3,}$/;
const SHORT_CHILD_PART_RE = /^[A-ZÆØÅ][a-zæøåéèüäö]{2}$/;
const SHORT_COMMON_WORDS = new Set(
  "dag|uge|jul|tur|per|ask|liv|kan|vil|har|var|nye|god|hej|tak|fra|til|med|ved|hos|som|her|der|den|det|din|min|mit|tid|mad|tøj|hus|bil|bog|syg|fri|rød|blå|grå|gul|maj|jun|okt|dec|nov|aug|jan|feb|mar|apr".split(
    "|",
  ),
);

export const GENERIC_GROUP_LABELS = new Set([
  "alle forældre",
  "alle",
  "forældre",
]);

export function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildBoundaryRegex(
  needle: string,
  allowPossessive = false,
): RegExp {
  const escaped = escapeRegExp(needle);
  const poss = allowPossessive ? "(s)?" : "";
  return new RegExp(`(?<!\\p{L})${escaped}${poss}(?![\\p{L}\\d])`, "giu");
}

export function buildClassRegex(className: string): RegExp {
  const clean = className.trim();
  const gradeLetter = /^(\d{1,2})\s*\.?\s*([a-zæøå])$/i.exec(clean);
  if (gradeLetter?.[1] && gradeLetter[2]) {
    const g = escapeRegExp(gradeLetter[1]);
    const l = escapeRegExp(gradeLetter[2]);
    return new RegExp(
      `(?<![\\p{L}\\d])${g}\\s*\\.?\\s*${l}(?![\\p{L}\\d])`,
      "giu",
    );
  }
  return new RegExp(
    `(?<![\\p{L}\\d])${escapeRegExp(clean).replace(/\s+/g, "\\s+")}(?![\\p{L}\\d])`,
    "giu",
  );
}

/** Collects full child names plus split double-name parts and surnames. */
export function collectChildAnonEntries(children: AulaChild[]): {
  childReplacements: Array<{ re: RegExp; label: string }>;
  childSplitEntries: Array<{
    needle: string;
    re: RegExp;
    label: string;
    allowPossessive: boolean;
  }>;
  childNamesLower: Set<string>;
} {
  const childPairs: Array<[string, string]> = [];
  const childSplitEntries: Array<{
    needle: string;
    re: RegExp;
    label: string;
    allowPossessive: boolean;
  }> = [];
  const childNamesLower = new Set<string>();
  const seenSplitNeedles = new Set<string>();

  const addSplitPart = (raw: string, label: string) => {
    const part = raw.replace(/^[.,:;!?()"']+|[.,:;!?()"']+$/g, "");
    const low = part.toLowerCase();
    if (
      !part ||
      childNamesLower.has(low) ||
      seenSplitNeedles.has(low) ||
      NON_PERSON_NAME_PARTS.has(low) ||
      SHORT_COMMON_WORDS.has(low)
    ) {
      return;
    }
    if (!PERSON_PART_RE.test(part) && !SHORT_CHILD_PART_RE.test(part)) return;
    seenSplitNeedles.add(low);
    childNamesLower.add(low);
    childSplitEntries.push({
      needle: part,
      re: buildBoundaryRegex(part, true),
      label,
      allowPossessive: true,
    });
  };

  children.forEach((c, idx) => {
    const label = `Barn ${String.fromCharCode(65 + idx)}`;
    if (c.name.trim().length >= 2) {
      childPairs.push([c.name.trim(), label]);
      childNamesLower.add(c.name.trim().toLowerCase());
    }
    if (c.firstName.trim().length >= 2) {
      childPairs.push([c.firstName.trim(), label]);
      childNamesLower.add(c.firstName.trim().toLowerCase());
    }
    for (const src of [c.firstName, c.name]) {
      for (const tok of src.split(/\s+/)) {
        if (tok.includes("-") && tok.length >= 4) addSplitPart(tok, label);
      }
      for (const part of src.split(/[\s-]+/)) addSplitPart(part, label);
    }
  });

  childPairs.sort((a, b) => b[0].length - a[0].length);
  const childReplacements = childPairs.map(([needle, label]) => ({
    re: buildBoundaryRegex(needle, true),
    label,
  }));
  return { childReplacements, childSplitEntries, childNamesLower };
}

/** Extracts hyphenated compound tokens + split name parts for a teacher/sender. */
export function collectPersonNameParts(
  clean: string,
  tok: string,
  childNamesLower: Set<string>,
  isBlockedToken: (low: string) => boolean,
): Array<{
  needle: string;
  re: RegExp;
  label: string;
  allowPossessive: boolean;
}> {
  const out: Array<{
    needle: string;
    re: RegExp;
    label: string;
    allowPossessive: boolean;
  }> = [];
  for (const rawPart of clean.split(/\s+/)) {
    const hyphenated = rawPart.replace(/^[.,:;!?()"']+|[.,:;!?()"']+$/g, "");
    const low = hyphenated.toLowerCase();
    if (
      hyphenated.includes("-") &&
      hyphenated.length >= 4 &&
      !NON_PERSON_NAME_PARTS.has(low) &&
      !childNamesLower.has(low) &&
      !isBlockedToken(low)
    ) {
      out.push({
        needle: hyphenated,
        re: buildBoundaryRegex(hyphenated, true),
        label: tok,
        allowPossessive: true,
      });
    }
  }
  for (const rawPart of clean.split(/[\s-]+/)) {
    const part = rawPart.replace(/^[.,:;!?()"']+|[.,:;!?()"']+$/g, "");
    const low = part.toLowerCase();
    if (
      part.length < 4 ||
      !PERSON_PART_RE.test(part) ||
      NON_PERSON_NAME_PARTS.has(low) ||
      isBlockedToken(low) ||
      childNamesLower.has(low)
    ) {
      continue;
    }
    out.push({
      needle: part,
      re: buildBoundaryRegex(part, true),
      label: tok,
      allowPossessive: true,
    });
  }
  return out;
}
