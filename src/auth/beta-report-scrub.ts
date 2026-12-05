import type {
  AulaAttributionDebug,
  AulaChild,
  BetaReportTarget,
  TaskeroAppState,
} from "../types.ts";
import {
  type AnonContext,
  createAnonContext,
  groupToken,
  institutionCodeToken,
  institutionToken,
  personToken,
  scrubText,
} from "./bundle-anonymizer.ts";
import {
  scrubDebugMeta,
  stripRecipientsFromDebugMeta,
} from "./bundle-privacy.ts";

const GENERIC_INSTITUTION_WORDS = new Set([
  "skole",
  "skolen",
  "sfo",
  "klub",
  "klubben",
  "børnehave",
  "børnehaven",
  "vuggestue",
  "vuggestuen",
  "klasse",
  "klassen",
  "forældre",
  "alle",
  "afdeling",
  "fritidshjem",
  "fritidshjemmet",
]);

const SKIP_SCRUB_KEYS = new Set([
  "id",
  "threadId",
  "postId",
  "itemKind",
  "source",
  "type",
  "date",
  "deadline",
  "publishedAt",
  "isoWeek",
  "provider",
  "producedBy",
  "sourceChannel",
  "platform",
  "aiEngineKind",
  "excludedPrivateThread",
  "isPrivateThreadSource",
  "anonymized",
  "matchReason",
  "recipientCount",
  "schemaVersion",
  "rawKeysSchema",
]);

const STRIP_RAW_KEYS = new Set([
  "bodyText",
  "plainText",
  "quote",
  "title",
  "subject",
  "text",
  "timePlace",
]);

function stemNoiseWord(lower: string): string {
  return lower.length > 4
    ? lower.replace(/(?:erne|ene|er|en|et|e|s)$/, "")
    : lower;
}

function collectPiiStemTokens(
  state: TaskeroAppState,
  ctx: AnonContext,
): Set<string> {
  const out = new Set<string>();
  const addPhrase = (raw: string | null | undefined, skipGeneric: boolean) => {
    if (!raw) return;
    for (const part of raw.split(/[\s.,;:!?/()\-–—]+/)) {
      const clean = part.replace(/[^a-zA-ZæøåÆØÅ0-9]/g, "").toLowerCase();
      if (clean.length < 3) continue;
      if (skipGeneric && GENERIC_INSTITUTION_WORDS.has(clean)) continue;
      out.add(clean);
      const stemmed = stemNoiseWord(clean);
      if (stemmed.length >= 3) out.add(stemmed);
    }
  };
  for (const c of state.children) {
    addPhrase(c.firstName, false);
    addPhrase(c.name, false);
    addPhrase(c.institutionName, true);
    addPhrase(c.className, true);
    for (const g of c.groupNames ?? []) addPhrase(g, true);
  }
  for (const k of ctx.personTokens.keys()) addPhrase(k, false);
  for (const k of ctx.institutionTokens.keys()) addPhrase(k, true);
  for (const k of ctx.groupTokens.keys()) addPhrase(k, true);
  return out;
}

/** Scrubs child/person/institution names, emails, and phone numbers from noise stems. */
export function scrubNoiseRuleStems(
  stems: string[],
  state: TaskeroAppState,
  ctx: AnonContext,
): string[] {
  if (!ctx.anonymize) return [...stems];
  const piiTokens = collectPiiStemTokens(state, ctx);
  return stems.map((stem) => {
    const low = stem.trim().toLowerCase();
    if (!low) return stem;
    if (/^\d{8}$/.test(low) || low.includes("@") || piiTokens.has(low)) {
      return "[pii]";
    }
    return scrubText(ctx, stem) !== stem ? "[pii]" : stem;
  });
}

/** Strips recipientsRaw always and scrubs child/person/group metadata when anonymized. */
export function sanitizeDebugMetaForReport(
  debugMeta: AulaAttributionDebug | Record<string, unknown> | null | undefined,
  ctx: AnonContext,
  anonymize: boolean,
): Record<string, unknown> | null {
  if (!debugMeta || typeof debugMeta !== "object") return null;
  const stripped = stripRecipientsFromDebugMeta(
    debugMeta as Record<string, unknown>,
  );
  if (!anonymize) return stripped;
  const normalized: AulaAttributionDebug = {
    matchedChild:
      typeof stripped.matchedChild === "string" ? stripped.matchedChild : null,
    matchReason:
      typeof stripped.matchReason === "string"
        ? stripped.matchReason
        : "unknown",
    institutionCode:
      typeof stripped.institutionCode === "string"
        ? stripped.institutionCode
        : null,
    rawKeys: Array.isArray(stripped.rawKeys)
      ? (stripped.rawKeys as string[])
      : [],
    regardingChildrenRaw: Array.isArray(stripped.regardingChildrenRaw)
      ? stripped.regardingChildrenRaw
      : [],
    recipientsRaw: [],
    sharedWithGroupsRaw: Array.isArray(stripped.sharedWithGroupsRaw)
      ? stripped.sharedWithGroupsRaw
      : [],
  };
  const scrubbed = scrubDebugMeta(ctx, normalized, new Map());
  if (!scrubbed) return null;
  if (typeof stripped.recipientCount === "number") {
    scrubbed.recipientCount = stripped.recipientCount;
  }
  return scrubbed;
}

/** Recursively scrubs PII from report itemData while preserving non-PII enums/IDs/dates. */
export function scrubReportDataValue(
  val: unknown,
  ctx: AnonContext,
  keyName?: string,
): unknown {
  if (!ctx.anonymize || val == null) return val;
  if (typeof val === "string") {
    if (keyName && SKIP_SCRUB_KEYS.has(keyName)) return val;
    if (keyName === "institution") return institutionToken(ctx, val);
    if (keyName === "institutionCode") return institutionCodeToken(ctx, val);
    if (keyName === "sender" || keyName === "author") {
      return personToken(ctx, val);
    }
    if (keyName === "rsvpPhone") return "[tlf]";
    return scrubText(ctx, val);
  }
  if (Array.isArray(val)) {
    return val.map((item) =>
      keyName === "groups" && typeof item === "string"
        ? groupToken(ctx, item)
        : scrubReportDataValue(item, ctx),
    );
  }
  if (typeof val === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] =
        k === "debugMeta" && v && typeof v === "object"
          ? sanitizeDebugMetaForReport(v as Record<string, unknown>, ctx, true)
          : scrubReportDataValue(v, ctx, k);
    }
    return out;
  }
  return val;
}

/** Builds a fallback AnonContext when only childrenList and target fields are available. */
export function buildAnonContextFromChildren(
  childrenList: AulaChild[],
  target: BetaReportTarget,
  anonymize: boolean,
): AnonContext {
  const item = target.itemData ?? {};
  const dm = (target.debugMeta ?? undefined) as
    | AulaAttributionDebug
    | undefined;
  const sender = typeof item.sender === "string" ? item.sender : "";
  const bodyText =
    typeof item.bodyText === "string"
      ? item.bodyText
      : typeof item.plainText === "string"
        ? item.plainText
        : typeof item.quote === "string"
          ? item.quote
          : "";
  const subject =
    typeof item.subject === "string"
      ? item.subject
      : typeof item.title === "string"
        ? item.title
        : "";
  const inst = typeof item.institution === "string" ? item.institution : "";
  const groups = Array.isArray(item.groups)
    ? item.groups.filter((g): g is string => typeof g === "string")
    : [];

  const stub = {
    children: childrenList,
    ugeplaner:
      target.itemKind === "ugeplan" && bodyText
        ? [{ plainText: bodyText, sections: [] }]
        : [],
    threads:
      sender || bodyText || dm
        ? [{ subject, sender, bodyText, debugMeta: dm }]
        : [],
    posts:
      inst || groups.length > 0
        ? [
            {
              title: subject,
              author: "",
              institution: inst,
              groups,
              bodyText,
              debugMeta: dm,
            },
          ]
        : [],
    lunchMenus: [],
    lessons: [],
    attachmentTextCache: {},
    meetings: [],
    birthdays: [],
  } as unknown as TaskeroAppState;

  return createAnonContext(stub, anonymize);
}

/** Replaces raw text fields with a redacted marker when user disables raw snippets. */
export function stripRawTextFields(
  data: Record<string, unknown>,
): Record<string, unknown> {
  const walk = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(walk);
    if (!val || typeof val !== "object") return val;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (k === "debugMeta") continue;
      out[k] = STRIP_RAW_KEYS.has(k) ? "[redigeret af bruger]" : walk(v);
    }
    return out;
  };
  return walk(data) as Record<string, unknown>;
}
