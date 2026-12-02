import type { TaskeroAppState } from "../types.ts";
import { scrubDanishAddressesAndPostalCodes } from "./bundle-address-scrub.ts";
import {
  collectInlineSignatureNames,
  scrubInlineSignatures,
} from "./bundle-signature-scrub.ts";

export interface AnonContext {
  anonymize: boolean;
  childReplacements: Array<{ re: RegExp; label: string }>;
  textReplacements: Array<{
    re: RegExp;
    label: string;
    allowPossessive?: boolean;
  }>;
  personTokens: Map<string, string>;
  institutionTokens: Map<string, string>;
  institutionCodeTokens: Map<string, string>;
  classTokens: Map<string, string>;
  groupTokens: Map<string, string>;
}

const GENERIC_PERSON_LABELS = new Set([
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

const NON_PERSON_NAME_PARTS = new Set([
  ...GENERIC_PERSON_LABELS,
  ..."skole|klasse|klassen|team|teamet|kontor|ledelse|ledelsen|bestyrelse|bestyrelsen|afdeling|afdelingen|børnehave|børnehaven|børnehaveklasse|børnehaveklassen|vuggestue|vuggestuen|fritidshjem|fritidshjemmet|dansk|matematik|engelsk|tysk|idræt|musik|natur|vikar|pædagog|pædagoger|pædagogerne|lærere|lærerne|skoleleder|forældreråd|forældrerådet|børn|børnene|elever|eleverne|alle|aula|klub|klubben|person|barn|mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december".split(
    "|",
  ),
]);

const PERSON_PART_RE = /^[A-ZÆØÅ][a-zæøåéèüäö]{3,}$/;

const GENERIC_GROUP_LABELS = new Set(["alle forældre", "alle", "forældre"]);

function escapeRegExp(val: string): string {
  return val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildBoundaryRegex(needle: string, allowPossessive = false): RegExp {
  const escaped = escapeRegExp(needle);
  const poss = allowPossessive ? "(s)?" : "";
  return new RegExp(`(?<!\\p{L})${escaped}${poss}(?![\\p{L}\\d])`, "giu");
}

function buildClassRegex(className: string): RegExp {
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

function getOrAssignToken(
  map: Map<string, string>,
  raw: string,
  prefix: string,
  wrapBracket = true,
): string {
  const clean = raw.trim();
  if (!clean) return "";
  const key = clean.toLowerCase();
  const existing = map.get(key);
  if (existing) return existing;
  const idx = map.size + 1;
  const tok = wrapBracket ? `[${prefix}_${idx}]` : `${prefix} ${idx}`;
  map.set(key, tok);
  return tok;
}

export function institutionToken(ctx: AnonContext, raw: string): string {
  const clean = raw.trim();
  if (!ctx.anonymize || !clean) return clean;
  return getOrAssignToken(ctx.institutionTokens, clean, "INSTITUTION", true);
}

export function institutionCodeToken(ctx: AnonContext, raw: string): string {
  const clean = raw.trim();
  if (!ctx.anonymize || !clean) return clean;
  return getOrAssignToken(ctx.institutionCodeTokens, clean, "INST_KODE", true);
}

export function classToken(ctx: AnonContext, raw: string): string {
  const clean = raw.trim();
  if (!ctx.anonymize || !clean) return clean;
  return getOrAssignToken(ctx.classTokens, clean, "KLASSE", true);
}

export function groupToken(ctx: AnonContext, raw: string): string {
  const clean = raw.trim();
  if (!ctx.anonymize || !clean) return clean;
  return getOrAssignToken(ctx.groupTokens, clean, "GRUPPE", true);
}

export function createAnonContext(
  state: TaskeroAppState,
  anonymize: boolean,
): AnonContext {
  const ctx: AnonContext = {
    anonymize,
    childReplacements: [],
    textReplacements: [],
    personTokens: new Map(),
    institutionTokens: new Map(),
    institutionCodeTokens: new Map(),
    classTokens: new Map(),
    groupTokens: new Map(),
  };
  if (!anonymize) return ctx;

  const childPairs: Array<[string, string]> = [];
  const childNamesLower = new Set<string>();
  state.children.forEach((c, idx) => {
    const label = `Barn ${String.fromCharCode(65 + idx)}`;
    if (c.name.trim().length >= 2) {
      childPairs.push([c.name.trim(), label]);
      childNamesLower.add(c.name.trim().toLowerCase());
    }
    if (c.firstName.trim().length >= 2) {
      childPairs.push([c.firstName.trim(), label]);
      childNamesLower.add(c.firstName.trim().toLowerCase());
    }
  });
  childPairs.sort((a, b) => b[0].length - a[0].length);
  for (const [needle, label] of childPairs) {
    ctx.childReplacements.push({
      re: buildBoundaryRegex(needle, true),
      label,
    });
  }

  const textEntries: Array<{
    needle: string;
    re: RegExp;
    label: string;
    allowPossessive?: boolean;
  }> = [];
  const registerClass = (rawClass: string | null | undefined) => {
    const clean = (rawClass ?? "").trim();
    if (clean.length < 2) return;
    const tok = classToken(ctx, clean);
    textEntries.push({ needle: clean, re: buildClassRegex(clean), label: tok });
  };
  const registerInstitution = (rawInst: string | null | undefined) => {
    const clean = (rawInst ?? "").trim();
    if (clean.length < 3) return;
    const tok = institutionToken(ctx, clean);
    textEntries.push({
      needle: clean,
      re: buildBoundaryRegex(clean),
      label: tok,
    });
  };
  const registerGroup = (rawGrp: string | null | undefined) => {
    const clean = (rawGrp ?? "").trim();
    if (clean.length < 2) return;
    const tok = groupToken(ctx, clean);
    if (
      clean.length >= 4 &&
      !GENERIC_GROUP_LABELS.has(clean.toLowerCase()) &&
      !ctx.classTokens.has(clean.toLowerCase())
    ) {
      textEntries.push({
        needle: clean,
        re: buildBoundaryRegex(clean),
        label: tok,
      });
    }
  };
  const registerGroupList = (rawGroups: unknown[] | undefined) => {
    for (const grp of rawGroups ?? []) {
      if (!grp || typeof grp !== "object") continue;
      const rec = grp as Record<string, unknown>;
      for (const k of ["name", "groupName", "shortName"]) {
        if (typeof rec[k] === "string") registerGroup(rec[k] as string);
      }
    }
  };
  const registerPerson = (rawPerson: string | null | undefined) => {
    const clean = (rawPerson ?? "").trim();
    if (
      clean.length < 4 ||
      GENERIC_PERSON_LABELS.has(clean.toLowerCase()) ||
      ctx.institutionTokens.has(clean.toLowerCase())
    ) {
      return;
    }
    const tok = getOrAssignToken(ctx.personTokens, clean, "Person", false);
    textEntries.push({
      needle: clean,
      re: buildBoundaryRegex(clean),
      label: tok,
    });
    for (const rawPart of clean.split(/[\s-]+/)) {
      const part = rawPart.replace(/^[.,:;!?()"']+|[.,:;!?()"']+$/g, "");
      const low = part.toLowerCase();
      if (
        part.length < 4 ||
        !PERSON_PART_RE.test(part) ||
        NON_PERSON_NAME_PARTS.has(low) ||
        ctx.institutionTokens.has(low) ||
        ctx.classTokens.has(low) ||
        ctx.groupTokens.has(low) ||
        childNamesLower.has(low)
      ) {
        continue;
      }
      textEntries.push({
        needle: part,
        re: buildBoundaryRegex(part, true),
        label: tok,
        allowPossessive: true,
      });
    }
  };

  const registerSignatures = (
    rawText: string | null | undefined,
    includeGreetings = true,
  ) => {
    const cleanText = rawText
      ? scrubDanishAddressesAndPostalCodes(rawText)
      : rawText;
    for (const name of collectInlineSignatureNames(
      cleanText,
      includeGreetings,
    )) {
      registerPerson(name);
    }
  };

  for (const c of state.children) {
    registerInstitution(c.institutionName);
    if (c.institutionCode) institutionCodeToken(ctx, c.institutionCode);
    registerClass(c.className);
    for (const g of c.groupNames ?? []) registerGroup(g);
  }
  for (const p of state.posts) {
    registerInstitution(p.institution);
    for (const g of p.groups) registerGroup(g);
    registerPerson(p.author);
    registerGroupList(p.debugMeta?.sharedWithGroupsRaw);
    registerSignatures(p.bodyText);
  }
  for (const m of state.lunchMenus) registerInstitution(m.institution);
  for (const th of state.threads) {
    registerPerson(th.sender);
    registerGroupList(th.debugMeta?.sharedWithGroupsRaw);
    registerSignatures(th.bodyText);
  }
  for (const u of state.ugeplaner) {
    registerSignatures(u.plainText);
    for (const sec of u.sections) registerSignatures(sec.body);
  }
  for (const l of state.lessons) registerSignatures(l.note, false);
  for (const attText of Object.values(state.attachmentTextCache)) {
    registerSignatures(attText);
  }
  for (const mt of state.meetings) registerPerson(mt.teacher);
  for (const b of state.birthdays) registerPerson(b.name);

  textEntries.sort(
    (a, b) =>
      b.needle.length - a.needle.length ||
      Number(Boolean(b.allowPossessive)) - Number(Boolean(a.allowPossessive)),
  );
  const seenNeedles = new Set<string>();
  for (const entry of textEntries) {
    const key = entry.needle.toLowerCase();
    if (seenNeedles.has(key)) continue;
    seenNeedles.add(key);
    ctx.textReplacements.push({
      re: entry.re,
      label: entry.label,
      allowPossessive: entry.allowPossessive,
    });
  }
  return ctx;
}

function scrubTextCore(
  ctx: AnonContext,
  raw: string | null | undefined,
  opts: { skipPhoneScrub?: boolean; skipInlineSignatures?: boolean } = {},
): string {
  if (!raw) return "";
  if (!ctx.anonymize) return raw;
  let out = raw;
  for (const { re, label } of ctx.childReplacements) {
    out = out.replace(re, (_, poss?: string) => (poss ? `${label}s` : label));
  }
  for (const { re, label, allowPossessive } of ctx.textReplacements) {
    out = allowPossessive
      ? out.replace(re, (_, poss?: string) => (poss ? `${label}s` : label))
      : out.replace(re, label);
  }
  out = out.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, "[email]");
  if (!opts.skipPhoneScrub) {
    out = out.replace(
      /(?<!\d)(?:\+45\s*)?\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g,
      (match) => (/^20\d{2}-\d{2}-\d{2}$/.test(match) ? match : "[tlf]"),
    );
    out = out.replace(
      /(?<!\p{L})(box\s*[:#]?\s*)[0-9]{4}[a-z]{1,3}(?![\p{L}\d])/giu,
      "$1[BOX]",
    );
    out = scrubDanishAddressesAndPostalCodes(out);
  }
  if (!opts.skipInlineSignatures) {
    out = scrubInlineSignatures(out, (name) => assignOrScrubPerson(ctx, name));
  }
  return out;
}

function assignOrScrubPerson(ctx: AnonContext, rawName: string): string {
  const clean = rawName.trim();
  if (!ctx.anonymize || !clean) return clean;
  const scrubbed = scrubTextCore(ctx, clean, { skipInlineSignatures: true });
  if (scrubbed !== clean) return scrubbed;
  return getOrAssignToken(ctx.personTokens, clean, "Person", false);
}

export function scrubText(
  ctx: AnonContext,
  raw: string | null | undefined,
): string {
  return scrubTextCore(ctx, raw);
}

export function scrubSourceId(
  ctx: AnonContext,
  raw: string | null | undefined,
): string {
  return scrubTextCore(ctx, raw, {
    skipPhoneScrub: true,
    skipInlineSignatures: true,
  });
}

export function personToken(ctx: AnonContext, rawName: string): string {
  const clean = rawName.trim();
  if (!ctx.anonymize || !clean) return clean;
  const scrubbed = scrubTextCore(ctx, clean);
  if (scrubbed !== clean) return scrubbed;
  return getOrAssignToken(ctx.personTokens, clean, "Person", false);
}
