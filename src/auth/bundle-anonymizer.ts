import type { HoldsportState } from "../holdsport/holdsport-types.ts";
import type { TaskeroAppState } from "../types.ts";
import {
  isNonPhoneDateOrYearRange,
  scrubDanishAddressesAndPostalCodes,
  scrubDanishCprWithSeparators,
} from "./bundle-address-scrub.ts";
import {
  buildBoundaryRegex,
  buildClassRegex,
  buildShortAdultNameEntry,
  collectChildAnonEntries,
  collectPersonNameParts,
  GENERIC_GROUP_LABELS,
  GENERIC_PERSON_LABELS,
  type NameReplacementEntry,
} from "./bundle-name-parts.ts";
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
    guardAfter?: RegExp;
  }>;
  personTokens: Map<string, string>;
  institutionTokens: Map<string, string>;
  institutionCodeTokens: Map<string, string>;
  classTokens: Map<string, string>;
  groupTokens: Map<string, string>;
  idTokens: Map<string, string>;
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
    idTokens: new Map(),
  };
  if (!anonymize) return ctx;

  const { childReplacements, childSplitEntries, childNamesLower } =
    collectChildAnonEntries(state.children);
  ctx.childReplacements.push(...childReplacements);

  const textEntries: NameReplacementEntry[] = [...childSplitEntries];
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
      re: buildBoundaryRegex(clean, true),
      label: tok,
      allowPossessive: true,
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
        re: buildBoundaryRegex(clean, true),
        label: tok,
        allowPossessive: true,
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
    const low = clean.toLowerCase();
    if (
      clean.length < 2 ||
      GENERIC_PERSON_LABELS.has(low) ||
      ctx.institutionTokens.has(low) ||
      ctx.classTokens.has(low) ||
      ctx.groupTokens.has(low)
    ) {
      return;
    }
    if (clean.length < 4 && !/[\s-]/.test(clean)) {
      if (childNamesLower.has(low)) return;
      const shortProbe = buildShortAdultNameEntry(clean, "");
      if (!shortProbe) return;
      const tok = getOrAssignToken(ctx.personTokens, clean, "Person", false);
      textEntries.push({ ...shortProbe, label: tok });
      return;
    }
    const tok = getOrAssignToken(ctx.personTokens, clean, "Person", false);
    textEntries.push({
      needle: clean,
      re: buildBoundaryRegex(clean),
      label: tok,
    });
    textEntries.push(
      ...collectPersonNameParts(
        clean,
        tok,
        childNamesLower,
        (l) =>
          ctx.institutionTokens.has(l) ||
          ctx.classTokens.has(l) ||
          ctx.groupTokens.has(l),
      ),
    );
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
  for (const ma of state.manualActions ?? []) {
    registerSignatures(ma.quote);
    registerSignatures(ma.title);
    registerSignatures(ma.timePlace, false);
  }
  const hs = (state as TaskeroAppState & { holdsport?: HoldsportState })
    .holdsport;
  if (hs) {
    for (const p of hs.profiles ?? []) {
      registerPerson(p.fullName);
      registerInstitution(p.clubName);
    }
    for (const a of hs.activities ?? []) {
      registerGroup(a.teamName);
      registerGroup(a.rawTeamName);
      registerInstitution(a.place);
      registerSignatures(a.comment);
      for (const t of a.tasks ?? []) registerPerson(t.assigneeName);
    }
    for (const n of hs.notes ?? []) registerSignatures(n.cleanText);
  }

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
      ...(entry.guardAfter ? { guardAfter: entry.guardAfter } : {}),
    });
  }
  return ctx;
}

/** Always scrubs Basic/Bearer credentials, passwords, and Holdsport/SportMember URLs. */
export function scrubSensitiveCredentials(raw: string): string {
  if (!raw) return raw;
  return raw
    .replace(
      /(authorization\s*[:=]\s*["']?basic\s+)[a-z0-9+/=]{4,}/gi,
      "$1[redacted]",
    )
    .replace(/\bbasic\s+[a-z0-9+/]{12,}={0,2}\b/gi, "Basic [redacted]")
    .replace(
      /(authorization\s*[:=]\s*["']?bearer\s+)[a-z0-9._~+/=-]{6,}/gi,
      "$1[redacted]",
    )
    .replace(
      /https?:\/\/(?:[\w-]+\.)*(?:holdsport|sportmember)\.dk\/[^\s"'<>]+/gi,
      "[holdsport-url]",
    )
    .replace(
      /((?:holdsport_?password|password|adgangskode)\s*[:=]\s*["']?)[^\s"',}]+/gi,
      "$1[redacted]",
    );
}

function scrubTextCore(
  ctx: AnonContext,
  raw: string | null | undefined,
  opts: { skipPhoneScrub?: boolean; skipInlineSignatures?: boolean } = {},
): string {
  if (!raw) return "";
  const credSafe = scrubSensitiveCredentials(raw);
  if (!ctx.anonymize) return credSafe;
  let out = credSafe;
  for (const { re, label } of ctx.childReplacements) {
    out = out.replace(re, (_, poss?: string) => (poss ? `${label}s` : label));
  }
  for (const {
    re,
    label,
    allowPossessive,
    guardAfter,
  } of ctx.textReplacements) {
    out = out.replace(re, (full, ...args: unknown[]) => {
      const hasGroup = args.length >= 3;
      const poss =
        allowPossessive && hasGroup && typeof args[0] === "string"
          ? args[0]
          : "";
      const offset = (hasGroup ? args[1] : args[0]) as number;
      const src = (hasGroup ? args[2] : args[1]) as string;
      if (
        guardAfter &&
        typeof src === "string" &&
        guardAfter.test(src.slice(offset + full.length))
      ) {
        return full;
      }
      return poss ? `${label}s` : label;
    });
  }
  out = out.replace(
    /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/giu,
    "[email]",
  );
  if (!opts.skipPhoneScrub) {
    out = scrubDanishCprWithSeparators(out);
    out = out.replace(/(?<!\d)\d{6}-?\d{4}(?!\d)/g, (match) =>
      /^20\d{2}-\d{2}-\d{2}$/.test(match) ? match : "[cpr]",
    );
    out = out.replace(
      /(?<!\d)(?:\+45\s*)?\d{2}\.\d{2}\.\d{2}\.\d{2}(?!\d)/g,
      "[tlf]",
    );
    out = out.replace(
      /(?<!\d)(?:\+45\s*)?\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}(?!\d)/g,
      (match) => (isNonPhoneDateOrYearRange(match) ? match : "[tlf]"),
    );
    out = out.replace(
      /(?<!\d)(?:\+45\s*)?(?:\d{3}[\s.-]\d{5}|\d{3}[\s.-]\d{2}[\s.-]\d{3})(?!\d)/g,
      "[tlf]",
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
