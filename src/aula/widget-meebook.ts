import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import {
  decodeJwtSub,
  decodeJwtTtlSec,
  parseJsonUnknown,
  stripHtmlToText,
} from "./aula-text-utils.ts";
import { collectSafeSchemaKeys } from "./provider-diagnostics.ts";
import { makeUgeplanDoc } from "./weekplan-resilience.ts";

const MEEBOOK_API = "https://app.meebook.com/aulaapi";

type MeebookErrorReason =
  | "jwt_expired"
  | "first_time_activation"
  | "invalid_unilogin"
  | "exception"
  | "error_object";

function classifyMeebookErrorReason(
  obj: Record<string, unknown>,
): MeebookErrorReason {
  const fields = [
    obj.message,
    obj.Message,
    obj.exceptionMessage,
    obj.ExceptionMessage,
    obj.error,
    obj.Error,
  ]
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
    .join(" ");
  if (/expired|udløb|renew|invalid.*token|jwt/i.test(fields)) {
    return "jwt_expired";
  }
  if (/første\s+gang|first\s+time|aktiver/i.test(fields)) {
    return "first_time_activation";
  }
  if (/unilogin|child\s*filter|ugyldigt\s+format/i.test(fields)) {
    return "invalid_unilogin";
  }
  if (
    (typeof obj.exceptionMessage === "string" &&
      obj.exceptionMessage.trim().length > 0) ||
    (typeof obj.ExceptionMessage === "string" &&
      obj.ExceptionMessage.trim().length > 0)
  ) {
    return "exception";
  }
  return "error_object";
}

/** Matches a Meebook person record to an Aula child via unilogin/userId first, then normalized name. */
export function matchMeebookChild(
  children: AulaChild[],
  person: Record<string, unknown>,
): AulaChild | undefined {
  const uidRaw = String(
    person.unilogin ?? person.uniLogin ?? person.userId ?? "",
  ).trim();
  if (uidRaw) {
    const uidLow = uidRaw.toLowerCase();
    const byUid = children.find(
      (c) => c.userId.trim().toLowerCase() === uidLow,
    );
    if (byUid) return byUid;
  }
  const full = String(person.name ?? "")
    .trim()
    .toLowerCase();
  if (!full) return undefined;
  const exact = children.find((c) => c.name.trim().toLowerCase() === full);
  if (exact) return exact;
  if (full.includes(",")) {
    const parts = full
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 2 && parts[0] && parts[1]) {
      const flipped = `${parts[1]} ${parts[0]}`;
      const byFlipped = children.find(
        (c) => c.name.trim().toLowerCase() === flipped,
      );
      if (byFlipped) return byFlipped;
    }
  }
  const first = full.split(/\s+/)[0] ?? full;
  const byFirst = children.filter(
    (c) => c.firstName.trim().toLowerCase() === first,
  );
  return byFirst.length === 1 ? byFirst[0] : undefined;
}

function normalizeLiteralNewlines(input: unknown): unknown {
  return typeof input === "string"
    ? input.replace(/\\r\\n|\\n|\\r/g, "\n")
    : input;
}

async function requestMeebookArray(params: {
  bridge: TaskeroBridge;
  endpoint: string;
  label: string;
  httpWarnPrefix: string;
  jwt: string;
  guardianUserId: string;
  institutionCodes?: string[];
  children: AulaChild[];
  isoWeek: string;
  includeUserProfile?: boolean;
  onRefreshJwt?: () => Promise<string | null>;
  onWarning?: (warning: string) => void;
}): Promise<Array<Record<string, unknown>> | null> {
  const validChildren = params.children.filter(
    (c) => c.userId.trim().length > 0,
  );
  if (validChildren.length === 0) {
    params.onWarning?.(`${params.label}: mangler unilogin på børn`);
    return null;
  }
  const uniqueUserIds = [...new Set(validChildren.map((c) => c.userId.trim()))];
  const rawInsts =
    params.institutionCodes ?? validChildren.map((c) => c.institutionCode);
  const uniqueInsts = [
    ...new Set(rawInsts.map((c) => c.trim()).filter(Boolean)),
  ];
  const childQs = uniqueUserIds
    .map((u) => `childFilter[]=${encodeURIComponent(u)}`)
    .join("&");
  const instQs = uniqueInsts
    .map((c) => `institutionFilter[]=${encodeURIComponent(c)}`)
    .join("&");
  const paddedWeek = params.isoWeek.replace(/-W(\d)$/i, "-W0$1");
  const profileQs =
    params.includeUserProfile === false ? "" : "&userProfile=guardian";
  const url =
    `${MEEBOOK_API}/${params.endpoint}?currentWeekNumber=${encodeURIComponent(paddedWeek)}` +
    `${profileQs}${childQs ? `&${childQs}` : ""}${instQs ? `&${instQs}` : ""}`;

  const sendWithJwt = (token: string) =>
    params.bridge.aulaHttpRequest({
      url,
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/json",
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://www.aula.dk",
        referer: "https://www.aula.dk/",
        sessionuuid: params.guardianUserId.trim() || decodeJwtSub(token) || "",
        "x-version": "1.0",
      },
    });

  let activeJwt = params.jwt.replace(/^Bearer\s+/i, "").trim();
  let res = await sendWithJwt(activeJwt);
  let parsed = res.status === 200 ? parseJsonUnknown(res.body) : null;
  let retried = false;

  const isExpiredObj =
    res.status === 200 &&
    parsed !== null &&
    !Array.isArray(parsed) &&
    typeof parsed === "object" &&
    classifyMeebookErrorReason(parsed as Record<string, unknown>) ===
      "jwt_expired";
  if (
    (res.status === 401 || res.status === 403 || isExpiredObj) &&
    params.onRefreshJwt
  ) {
    const fresh = (await params.onRefreshJwt())
      ?.replace(/^Bearer\s+/i, "")
      .trim();
    if (fresh && fresh !== activeJwt) {
      retried = true;
      activeJwt = fresh;
      res = await sendWithJwt(activeJwt);
      parsed = res.status === 200 ? parseJsonUnknown(res.body) : null;
    }
  }

  if (res.status !== 200) {
    params.onWarning?.(
      `${params.httpWarnPrefix} HTTP ${res.status}${retried ? " (retry=1)" : ""}`,
    );
    return null;
  }
  if (parsed === null) {
    params.onWarning?.(`${params.label}: ugyldigt JSON-svar (http=200)`);
    return null;
  }
  if (!Array.isArray(parsed)) {
    const reason =
      typeof parsed === "object"
        ? classifyMeebookErrorReason(parsed as Record<string, unknown>)
        : "error_object";
    const ttl = decodeJwtTtlSec(activeJwt);
    const meta = [
      `reason=${reason}`,
      ...(ttl !== null ? [`ttl=${ttl}s`] : []),
      ...(retried ? ["retry=1"] : []),
    ];
    params.onWarning?.(`${params.label}: afvist HTTP 200 (${meta.join(", ")})`);
    return null;
  }

  return parsed.filter((item): item is Record<string, unknown> =>
    Boolean(item && typeof item === "object"),
  );
}

/** Fetches Meebook widget `0004` weekly plans via `relatedweekplan/all`. */
export async function fetchMeebook(params: {
  bridge: TaskeroBridge;
  jwt: string;
  guardianUserId: string;
  institutionCodes?: string[];
  children: AulaChild[];
  isoWeek: string;
  weekKey: "denne_uge" | "naeste_uge";
  onRefreshJwt?: () => Promise<string | null>;
  onWarning?: (warning: string) => void;
}): Promise<UgeplanDocument[]> {
  const list = await requestMeebookArray({
    ...params,
    endpoint: "relatedweekplan/all",
    label: "Meebook",
    httpWarnPrefix: "Meebook: weekplan",
  });
  if (!list) return [];

  const docs: UgeplanDocument[] = [];
  const sampleDays: Array<Record<string, unknown>> = [];
  let unmatchedCount = 0;
  let dayCount = 0;
  let taskCount = 0;

  for (const person of list) {
    const rawEx = person.exceptionMessage ?? person.ExceptionMessage;
    if (typeof rawEx === "string" && rawEx.trim()) {
      const reason = classifyMeebookErrorReason({ exceptionMessage: rawEx });
      params.onWarning?.(`Meebook: barn-fejl (reason=${reason})`);
    }
    const child = matchMeebookChild(params.children, person);
    if (!child) {
      unmatchedCount += 1;
      continue;
    }
    const sections: Array<{ heading: string; body: string }> = [];
    const days = Array.isArray(person.weekPlan)
      ? (person.weekPlan as Array<Record<string, unknown>>)
      : [];
    dayCount += days.length;
    for (const day of days) {
      if (sampleDays.length < 5) sampleDays.push(day);
      const tasks = Array.isArray(day.tasks)
        ? (day.tasks as Array<Record<string, unknown>>)
        : [];
      taskCount += tasks.length;
      for (const task of tasks) {
        const pill = String(task.pill ?? "").trim();
        const subjectLabel =
          !pill || pill === "Ingen fag tilknyttet" ? "Ugeplan" : pill;
        const titleTxt = stripHtmlToText(normalizeLiteralNewlines(task.title));
        const contentTxt = stripHtmlToText(
          normalizeLiteralNewlines(task.content),
        );
        const descTxt = stripHtmlToText(
          normalizeLiteralNewlines(task.description),
        );
        const linkTxt = stripHtmlToText(
          normalizeLiteralNewlines(task.linkText ?? task.link_text),
        );
        const bodyTxt = contentTxt || descTxt;
        const primary =
          titleTxt && bodyTxt && !bodyTxt.includes(titleTxt)
            ? `${titleTxt} - ${bodyTxt}`
            : bodyTxt || titleTxt;
        const txt =
          linkTxt && !primary?.includes(linkTxt)
            ? [primary, linkTxt].filter(Boolean).join(" · ")
            : primary;
        if (txt) {
          sections.push({
            heading: `${String(day.date ?? "")} · ${subjectLabel}`,
            body: txt,
          });
        }
      }
    }
    const doc = makeUgeplanDoc({
      child,
      weekKey: params.weekKey,
      isoWeek: params.isoWeek,
      provider: "Meebook",
      sections,
    });
    if (doc) docs.push(doc);
  }

  if (docs.length === 0) {
    const pKeys = collectSafeSchemaKeys(list);
    const dKeys = collectSafeSchemaKeys(sampleDays);
    params.onWarning?.(
      `Meebook: tom ugeplan (w=${params.weekKey}, persons=${list.length}, unmatched=${unmatchedCount}, days=${dayCount}, tasks=${taskCount}, pKeys=${pKeys}, dKeys=${dKeys})`,
    );
  }
  return docs;
}

/** Fetches Meebook widget `0003` ("Ugens forløb") via `relatedweeklybook/all`. */
export async function fetchMeebookWeeklyBooks(params: {
  bridge: TaskeroBridge;
  jwt: string;
  guardianUserId: string;
  institutionCodes?: string[];
  children: AulaChild[];
  isoWeek: string;
  weekKey: "denne_uge" | "naeste_uge";
  onRefreshJwt?: () => Promise<string | null>;
  onWarning?: (warning: string) => void;
}): Promise<UgeplanDocument[]> {
  const list = await requestMeebookArray({
    ...params,
    endpoint: "relatedweeklybook/all",
    label: "Meebook (forløb)",
    httpWarnPrefix: "Meebook (forløb):",
    includeUserProfile: false,
  });
  if (!list) return [];

  const docs: UgeplanDocument[] = [];
  let unmatchedCount = 0;
  let bookCount = 0;

  for (const person of list) {
    const rawEx = person.exceptionMessage ?? person.ExceptionMessage;
    if (typeof rawEx === "string" && rawEx.trim()) {
      const reason = classifyMeebookErrorReason({ exceptionMessage: rawEx });
      params.onWarning?.(`Meebook (forløb): barn-fejl (reason=${reason})`);
    }
    const child = matchMeebookChild(params.children, person);
    if (!child) {
      unmatchedCount += 1;
      continue;
    }
    const rawBooks = Array.isArray(person.books)
      ? person.books
      : Array.isArray(person.courses)
        ? person.courses
        : Array.isArray(person.weeklyBooks)
          ? person.weeklyBooks
          : [];
    const books = rawBooks.filter((b): b is Record<string, unknown> =>
      Boolean(b && typeof b === "object"),
    );
    bookCount += books.length;
    const sections: Array<{ heading: string; body: string }> = [];
    for (const book of books) {
      const category = stripHtmlToText(
        normalizeLiteralNewlines(book.category ?? book.subject),
      );
      const title = stripHtmlToText(
        normalizeLiteralNewlines(book.title ?? book.name),
      );
      const desc = stripHtmlToText(
        normalizeLiteralNewlines(book.description ?? book.content),
      );
      const body = [title, desc].filter(Boolean).join("\n");
      if (body) {
        sections.push({
          heading: category ? `Ugens forløb · ${category}` : "Ugens forløb",
          body,
        });
      }
    }
    const doc = makeUgeplanDoc({
      child,
      weekKey: params.weekKey,
      isoWeek: params.isoWeek,
      provider: "Meebook",
      sections,
    });
    if (doc) docs.push(doc);
  }

  if (docs.length === 0) {
    params.onWarning?.(
      `Meebook (forløb): tom (w=${params.weekKey}, persons=${list.length}, unmatched=${unmatchedCount}, books=${bookCount})`,
    );
  }
  return docs;
}
