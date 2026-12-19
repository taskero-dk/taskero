import { stripDemoSfoHistory } from "../aula/sfo-timeline.ts";
import type { AulaAttributionDebug, TaskeroAppState } from "../types.ts";
import {
  type AnonContext,
  groupToken,
  institutionCodeToken,
  personToken,
  scrubText,
} from "./bundle-anonymizer.ts";
import { tokenizeStructuralIds } from "./bundle-id-tokens.ts";

const PRIVATE_SUBJECT_RE =
  /\b[a-zæøå-]*kontaktbog\w*\b|\b1\s*:\s*1\b|\b(?:privat(?:e)?|personlig(?:e|t)?|fortrolig(?:e|t)?)\s+(?:besked|samtale|tråd|henvendelse|notat)\b/i;
const PERSONAL_CONTACT_RE =
  /\b(?:[a-zæøå-]*kontaktbog\w*|1\s*:\s*1|privat(?:e)?|personlig(?:e|t)?|fortrolig(?:e|t)?|trivsel(?:ssamtale)?|syg(?:dom|emelding)?|fravær|bekymring|konflikt|mobning|legeaftale|henteaftale|skole-?hjem-?samtale(?!r)|elevsamtale|forældresamtale(?!r)|handleplan|elevplan|læge|tandlæge|psykolog|ppr|sundhedsplejerske|individuel(?:t|le)?|henvendelse|møde\s+om|samtale\s+om|ringe?\s+(?:til\s+mig|sammen)|tlf\.?\s*:?\s*\d|telefon(?:samtale|nummer))\b/i;
const ART9_HEALTH_PPR_RE =
  /\b(?:epipen|allergi\w*|nøddeallergi\w*|anafyla\w*|astma\w*|diabetes\w*|insulin\w*|blodsukker\w*|medicin\w*|diagnos\w*|adhd|autisme\w*|angst|depression|epilepsi\w*|ppr|specialpædagog\w*|psykiatri\w*|psykolog\w*|handicap\w*|funktionsnedsættelse\w*|sundhedsplejerske\w*|handleplan\w*|særlige\s+behov)\b/i;
const BROADCAST_SUBJECT_RE =
  /\b(?:ugebrev|ugeplan|nyhedsbrev|klasse|fælles)\b/i;
const UGE_ACTION_LINE_RE =
  /\b(?:husk|medbring|aflever|betal|mobilepay|su|frist|aflys|ingen|tur|udflugt|svøm|idræt|samtale|lukket|fødselsdag|kr\.?|kl\.?)\b|\d{1,2}\/\d{1,2}/i;
const UGE_HEADING_RE =
  /^(?:mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|20\d{2}-\d{2}-\d{2}|uge\s*\d+|#)/i;

export function isPrivateSnapshotThread(rec: {
  subject?: unknown;
  bodyText?: unknown;
  isSensitive403?: unknown;
  debugMeta?: unknown;
}): boolean {
  if (rec.isSensitive403 === true) return true;
  const subject = typeof rec.subject === "string" ? rec.subject : "";
  if (PRIVATE_SUBJECT_RE.test(subject)) return true;
  const bodyText = typeof rec.bodyText === "string" ? rec.bodyText : "";
  const fullText = `${subject}\n${bodyText}`;
  if (ART9_HEALTH_PPR_RE.test(fullText)) return true;
  const dm =
    rec.debugMeta && typeof rec.debugMeta === "object"
      ? (rec.debugMeta as Record<string, unknown>)
      : null;
  if (!dm) {
    if (PERSONAL_CONTACT_RE.test(fullText)) return true;
    return !BROADCAST_SUBJECT_RE.test(subject);
  }
  const groupsCount = Array.isArray(dm.sharedWithGroupsRaw)
    ? dm.sharedWithGroupsRaw.length
    : 0;
  const recCount =
    typeof dm.recipientCount === "number"
      ? dm.recipientCount
      : Array.isArray(dm.recipientsRaw)
        ? dm.recipientsRaw.length
        : 0;
  if (recCount <= 0) {
    if (PERSONAL_CONTACT_RE.test(fullText)) return true;
    return groupsCount === 0 && !BROADCAST_SUBJECT_RE.test(subject);
  }
  if (recCount > 5) return false;
  if (groupsCount === 0 && !BROADCAST_SUBJECT_RE.test(subject)) return true;
  return PERSONAL_CONTACT_RE.test(fullText);
}

export function stripRecipientsFromDebugMeta(
  meta: Record<string, unknown>,
): Record<string, unknown> {
  const { recipientsRaw, ...rest } = meta;
  const recipientCount =
    typeof meta.recipientCount === "number"
      ? meta.recipientCount
      : Array.isArray(recipientsRaw)
        ? recipientsRaw.length
        : 0;
  return { ...rest, recipientCount };
}

/** Excludes attachment OCR/PDF text belonging to omitted private or Art. 9 threads. */
export function filterOmittedThreadAttachments(
  cache: Record<string, string>,
  threads: ReadonlyArray<{
    threadId: string;
    attachments?: Array<{ id: string }>;
  }>,
  actionSourceMap: Record<string, string> | undefined,
  omittedThreadIds: ReadonlySet<string>,
): Array<[string, string]> {
  if (omittedThreadIds.size === 0) return Object.entries(cache);
  const omittedAttIds = new Set<string>();
  for (const th of threads) {
    if (!omittedThreadIds.has(th.threadId)) continue;
    for (const a of th.attachments ?? []) omittedAttIds.add(a.id);
  }
  for (const src of Object.values(actionSourceMap ?? {})) {
    if (!src?.startsWith("th:")) continue;
    const [thPart, attPart] = src.slice(3).split("#att:");
    if (thPart && attPart && omittedThreadIds.has(thPart))
      omittedAttIds.add(attPart);
  }
  return Object.entries(cache).filter(
    ([k]) =>
      !omittedAttIds.has(k) &&
      !(
        k.startsWith("th:") &&
        omittedThreadIds.has(k.slice(3).split("#")[0] ?? "")
      ),
  );
}

export function sanitizeSyncSnapshotItemData(
  itemData: Record<string, unknown>,
  excludePrivateThreads: boolean,
): Record<string, unknown> {
  const sanitizeList = (list: unknown, filterPrivate: boolean) =>
    Array.isArray(list)
      ? list
          .filter(
            (entry) =>
              !filterPrivate ||
              !entry ||
              typeof entry !== "object" ||
              !isPrivateSnapshotThread(entry as Record<string, unknown>),
          )
          .map((entry) => {
            if (!entry || typeof entry !== "object") return entry;
            const rec = entry as Record<string, unknown>;
            if (rec.debugMeta && typeof rec.debugMeta === "object") {
              return {
                ...rec,
                debugMeta: stripRecipientsFromDebugMeta(
                  rec.debugMeta as Record<string, unknown>,
                ),
              };
            }
            return rec;
          })
      : list;

  return {
    ...itemData,
    excludePrivateThreads,
    threads: sanitizeList(itemData.threads, excludePrivateThreads),
    posts: sanitizeList(itemData.posts, false),
  };
}

export function scrubDebugMeta(
  ctx: AnonContext,
  meta: AulaAttributionDebug | undefined,
  schemaMap: Map<string, string>,
): Record<string, unknown> | null {
  if (!meta) return null;
  const keys = Array.isArray(meta.rawKeys) ? meta.rawKeys : [];
  const sig = keys.join(",");
  let schemaId: string | undefined;
  if (keys.length > 0) {
    schemaId = schemaMap.get(sig);
    if (!schemaId) {
      schemaId = `s${schemaMap.size + 1}`;
      schemaMap.set(sig, schemaId);
    }
  }
  const recipientCount = Array.isArray(meta.recipientsRaw)
    ? meta.recipientsRaw.length
    : 0;
  const includeInlineKeys = meta.matchReason === "unmatched";

  const mapChildEntry = (entry: unknown) => {
    if (!ctx.anonymize || !entry || typeof entry !== "object") return entry;
    const copy = { ...(entry as Record<string, unknown>) };
    if (typeof copy.displayName === "string") {
      copy.displayName = scrubText(ctx, copy.displayName);
    }
    if (typeof copy.fullName === "string") {
      copy.fullName = personToken(ctx, copy.fullName);
    }
    if (typeof copy.name === "string") {
      copy.name = personToken(ctx, copy.name);
    }
    if (typeof copy.shortName === "string") copy.shortName = "PX";
    if (typeof copy.institutionCode === "string") {
      copy.institutionCode = institutionCodeToken(ctx, copy.institutionCode);
    }
    return tokenizeStructuralIds(ctx, copy, "CHILD");
  };

  const mapGroupEntry = (entry: unknown) => {
    if (!ctx.anonymize || !entry || typeof entry !== "object") return entry;
    const copy = { ...(entry as Record<string, unknown>) };
    for (const k of ["name", "groupName", "shortName"]) {
      if (typeof copy[k] === "string") {
        copy[k] = groupToken(ctx, copy[k] as string);
      }
    }
    if (typeof copy.institutionCode === "string") {
      copy.institutionCode = institutionCodeToken(ctx, copy.institutionCode);
    }
    return tokenizeStructuralIds(ctx, copy, "GRP");
  };

  return {
    matchedChild: meta.matchedChild
      ? ctx.anonymize
        ? scrubText(ctx, meta.matchedChild)
        : meta.matchedChild
      : null,
    matchReason: meta.matchReason,
    institutionCode:
      meta.institutionCode && ctx.anonymize
        ? institutionCodeToken(ctx, meta.institutionCode)
        : meta.institutionCode,
    ...(schemaId ? { rawKeysSchema: schemaId } : {}),
    ...(includeInlineKeys ? { rawKeys: keys } : {}),
    regardingChildrenRaw: meta.regardingChildrenRaw.map(mapChildEntry),
    recipientCount,
    sharedWithGroupsRaw: meta.sharedWithGroupsRaw.map(mapGroupEntry),
  };
}

/** Keeps all weekly-plan action lines intact when trimming long ugeplaner. */
export function trimUgeplanPreservingActionLines(
  text: string,
  maxChars: number,
): string {
  if (text.length <= maxChars) return text;
  if (maxChars <= 0) return "";
  const lines = text.split("\n");
  const selected = new Set<number>();
  let used = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    if (!UGE_ACTION_LINE_RE.test(line)) continue;
    const cost = line.length + (selected.size > 0 ? 1 : 0);
    if (used + cost <= maxChars) {
      selected.add(i);
      used += cost;
    } else if (selected.size === 0) {
      return line.slice(0, maxChars);
    }
  }
  for (let i = 0; i < lines.length; i += 1) {
    if (selected.has(i)) continue;
    const line = lines[i] ?? "";
    if (!UGE_HEADING_RE.test(line.trim())) continue;
    const cost = line.length + (selected.size > 0 ? 1 : 0);
    if (used + cost <= maxChars) {
      selected.add(i);
      used += cost;
    }
  }
  for (let i = 0; i < lines.length; i += 1) {
    if (selected.has(i)) continue;
    const line = lines[i] ?? "";
    const cost = line.length + (selected.size > 0 ? 1 : 0);
    if (used + cost <= maxChars) {
      selected.add(i);
      used += cost;
    }
  }

  if (selected.size === 0) return text.slice(0, maxChars);
  return lines.filter((_, idx) => selected.has(idx)).join("\n");
}

export interface BundleTier {
  bodyCap: number;
  ugeCap: number;
  actionCap: number;
  threadCap: number;
  postCap: number;
  lessonCap: number;
  attCap: number;
  attCharCap: number;
  chunkCap: number;
  noiseCap: number;
  logCap: number;
  includeSfo: boolean;
  includeExtras: boolean;
}

const TIER_ROWS: Array<
  [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    boolean,
    boolean,
  ]
> = [
  [1000, 4500, 70, 15, 12, 40, 12, 600, 40, 25, 10, true, true],
  [600, 4500, 60, 12, 10, 25, 8, 400, 25, 15, 8, true, true],
  [350, 4500, 45, 8, 8, 15, 4, 250, 15, 10, 6, true, true],
  [220, 3000, 35, 6, 6, 10, 2, 180, 10, 5, 4, false, true],
  [140, 1800, 25, 4, 4, 5, 0, 0, 0, 0, 3, false, false],
];

export const DEFAULT_BUNDLE_TIERS: BundleTier[] = TIER_ROWS.map((r) => ({
  bodyCap: r[0],
  ugeCap: r[1],
  actionCap: r[2],
  threadCap: r[3],
  postCap: r[4],
  lessonCap: r[5],
  attCap: r[6],
  attCharCap: r[7],
  chunkCap: r[8],
  noiseCap: r[9],
  logCap: r[10],
  includeSfo: r[11],
  includeExtras: r[12],
}));

export function summarizeSfoHistory(
  state: TaskeroAppState,
  ctx: AnonContext,
): Record<string, unknown> {
  const history =
    state.mode === "live"
      ? stripDemoSfoHistory(state.sfoHistory, state.children)
      : (state.sfoHistory ?? {});
  const childLabelById = new Map<string, string>();
  state.children.forEach((c, idx) => {
    const label = ctx.anonymize
      ? `Barn ${String.fromCharCode(65 + idx)}`
      : c.firstName;
    childLabelById.set(c.id, label);
    childLabelById.set(`c-${c.firstName.toLowerCase()}`, label);
  });

  let daysCount = 0;
  let totalEntries = 0;
  const byChild: Record<string, Record<string, number>> = {};
  for (const [rawChildKey, dayMap] of Object.entries(history)) {
    const label =
      childLabelById.get(rawChildKey) ??
      childLabelById.get(rawChildKey.toLowerCase()) ??
      (ctx.anonymize ? `Barn ${Object.keys(byChild).length + 1}` : rawChildKey);
    const dates = Object.entries(dayMap ?? {})
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 7);
    const summary: Record<string, number> = {};
    for (const [dateIso, entries] of dates) {
      daysCount += 1;
      const count = Array.isArray(entries) ? entries.length : 0;
      totalEntries += count;
      summary[dateIso] = count;
    }
    byChild[label] = summary;
  }

  return {
    childrenCount: Object.keys(history).length,
    daysCount,
    totalEntries,
    byChild,
  };
}
