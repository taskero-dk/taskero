import type {
  AulaAttributionDebug,
  AulaChild,
  BetaReportTarget,
  TaskeroAppState,
} from "../types.ts";
import {
  buildRedactedManualReportTarget,
  isManualReportRecord,
  sanitizeManualReportRecord,
} from "./beta-report-manual-scrub.ts";
import {
  type AnonContext,
  createAnonContext,
  groupToken,
  institutionCodeToken,
  institutionToken,
  personToken,
  scrubSensitiveCredentials,
  scrubText,
} from "./bundle-anonymizer.ts";
import {
  anonEntityId,
  type EntityIdKind,
  tokenizeUgeplanId,
} from "./bundle-id-tokens.ts";
import {
  scrubDebugMeta,
  stripRecipientsFromDebugMeta,
} from "./bundle-privacy.ts";

export { buildRedactedManualReportTarget };

const GENERIC_INSTITUTION_WORDS = new Set(
  "skole|skolen|sfo|klub|klubben|børnehave|børnehaven|vuggestue|vuggestuen|klasse|klassen|forældre|alle|afdeling|fritidshjem|fritidshjemmet".split(
    "|",
  ),
);

const SKIP_SCRUB_KEYS = new Set(
  "itemKind|source|type|date|deadline|publishedAt|isoWeek|provider|producedBy|sourceChannel|platform|aiEngineKind|excludedPrivateThread|isPrivateThreadSource|anonymized|matchReason|recipientCount|schemaVersion|rawKeysSchema".split(
    "|",
  ),
);

const STRIP_RAW_KEYS = new Set(
  "bodyText|plainText|quote|title|subject|text|timePlace|comment|place|placeAddress|pickupTime".split(
    "|",
  ),
);

const SENSITIVE_ID_KIND_MAP: Record<string, EntityIdKind> = {
  threadId: "TH",
  postId: "POST",
  groupId: "GRP",
  profileId: "PROF",
  userId: "USR",
  childId: "CHILD",
  institutionProfileId: "CHILD",
  childProfileId: "CHILD",
};

const SENSITIVE_CREDENTIAL_KEYS = new Set([
  "password",
  "pass",
  "passwd",
  "holdsportpassword",
  "holdsportusername",
  "basicauth",
  "authorization",
  "action_path",
  "actionpath",
  "paymenturl",
  "credentials",
  "secret",
  "token",
  "accesstoken",
  "refreshtoken",
]);

function isSensitiveCredentialKey(keyName?: string): boolean {
  return Boolean(
    keyName && SENSITIVE_CREDENTIAL_KEYS.has(keyName.toLowerCase()),
  );
}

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
      typeof stripped.institutionCode === "string" ||
      typeof stripped.institutionCode === "number"
        ? String(stripped.institutionCode)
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

/** Recursively scrubs PII, credentials, and manual reminders from report itemData. */
export function scrubReportDataValue(
  val: unknown,
  ctx: AnonContext,
  keyName?: string,
): unknown {
  if (keyName === "manualReminders") return [];
  if (val == null) return val;
  if (isSensitiveCredentialKey(keyName)) return "[redacted]";
  if (typeof val === "object" && !Array.isArray(val)) {
    const rec = val as Record<string, unknown>;
    if (isManualReportRecord(rec)) {
      return sanitizeManualReportRecord(rec);
    }
    if (!ctx.anonymize) {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rec)) {
        out[k] = scrubReportDataValue(v, ctx, k);
      }
      return out;
    }
  }
  if (!ctx.anonymize) {
    if (typeof val === "string") return scrubSensitiveCredentials(val);
    return Array.isArray(val)
      ? val.map((item) => scrubReportDataValue(item, ctx))
      : val;
  }
  if (typeof val === "number") {
    const idKind = keyName ? SENSITIVE_ID_KIND_MAP[keyName] : undefined;
    if (idKind) return anonEntityId(ctx, idKind, val);
    if (keyName === "institutionCode")
      return institutionCodeToken(ctx, String(val));
    if (keyName === "rsvpPhone") return "[tlf]";
    return val;
  }
  if (typeof val === "string") {
    if (keyName && SKIP_SCRUB_KEYS.has(keyName)) return val;
    const idKind = keyName ? SENSITIVE_ID_KIND_MAP[keyName] : undefined;
    if (idKind) return anonEntityId(ctx, idKind, val);
    if (keyName === "id") {
      return /^[^:]+:[^:]+:(?:denne_uge|naeste_uge)$/.test(val)
        ? tokenizeUgeplanId(ctx, val)
        : val;
    }
    if (keyName === "institution" || keyName === "clubName") {
      return institutionToken(ctx, val);
    }
    if (keyName === "teamName" || keyName === "rawTeamName") {
      return groupToken(ctx, val);
    }
    if (keyName === "institutionCode") return institutionCodeToken(ctx, val);
    if (
      keyName === "sender" ||
      keyName === "author" ||
      keyName === "profileName" ||
      keyName === "assigneeName" ||
      keyName === "coachName"
    ) {
      return personToken(ctx, val);
    }
    if (keyName === "rsvpPhone") return "[tlf]";
    const scrubbed = scrubText(ctx, val);
    if (keyName === "plainText") return scrubbed.slice(0, 800);
    if (
      keyName === "bodyText" ||
      keyName === "quote" ||
      keyName === "comment"
    ) {
      return scrubbed.slice(0, 600);
    }
    return scrubbed;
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
    const rec = val as Record<string, unknown>;
    if (isManualReportRecord(rec)) return sanitizeManualReportRecord(rec);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (k === "debugMeta") continue;
      if (k === "manualReminders") {
        out[k] = [];
        continue;
      }
      if (isSensitiveCredentialKey(k)) {
        out[k] = "[redacted]";
        continue;
      }
      out[k] = STRIP_RAW_KEYS.has(k)
        ? typeof v === "string" && v.startsWith("[udeladt:")
          ? v
          : "[redigeret af bruger]"
        : walk(v);
    }
    return out;
  };
  return walk(data) as Record<string, unknown>;
}
