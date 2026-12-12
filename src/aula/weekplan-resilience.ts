import { hashContent } from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import { decodeJwtTtlSec, parseJsonObject } from "./aula-text-utils.ts";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MIN_WIDGET_JWT_TTL_SEC = 60;
let jwtSessionNonce = 0;

export const KNOWN_WEEKPLAN_WIDGET_IDS = new Set([
  "0001",
  "0128",
  "00142",
  "0142",
  "0029",
  "0023",
  "0030",
  "0057",
  "0004",
  "0003",
  "0062",
]);

export function hasKnownWeekplanWidget(
  widgets: Record<string, string>,
): boolean {
  return Object.keys(widgets).some((id) => KNOWN_WEEKPLAN_WIDGET_IDS.has(id));
}

export function validateEasyIqUrl(raw: string, baseUrl?: string): URL | null {
  try {
    const parsed = baseUrl ? new URL(raw, baseUrl) : new URL(raw);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== "easyiqcloud.dk" && !host.endsWith(".easyiqcloud.dk")) {
      return null;
    }
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    return parsed;
  } catch {
    return null;
  }
}

export function makeUgeplanDoc(params: {
  child: AulaChild;
  weekKey: "denne_uge" | "naeste_uge";
  isoWeek: string;
  provider: string;
  sections: Array<{ heading: string; body: string }>;
}): UgeplanDocument | null {
  const cleanSections = params.sections
    .map((s) => ({ heading: s.heading.trim(), body: s.body.trim() }))
    .filter((s) => s.heading || s.body);
  if (cleanSections.length === 0) return null;
  const plainText = cleanSections
    .map((s) =>
      s.heading && s.body ? `${s.heading}\n${s.body}` : s.heading || s.body,
    )
    .join("\n\n")
    .trim();
  return {
    id: `${params.provider}:${params.child.id}:${params.weekKey}`,
    childId: params.child.id,
    childName: params.child.firstName,
    weekKey: params.weekKey,
    isoWeek: params.isoWeek,
    provider: params.provider,
    plainText,
    sections: cleanSections,
    contentHash: hashContent(`${params.isoWeek}|${plainText}`),
  };
}

export function extractEasyIqVerifyToken(html: string): string | null {
  if (!html) return null;
  const fwd =
    /<input[^>]*name=["']__RequestVerificationToken["'][^>]*value=["']([^"']{8,256})["']/i.exec(
      html,
    );
  const rev =
    fwd ??
    /<input[^>]*value=["']([^"']{8,256})["'][^>]*name=["']__RequestVerificationToken["']/i.exec(
      html,
    );
  const tok = rev?.[1]?.trim() ?? "";
  return tok || null;
}

const EASYIQ_REASON_PATTERNS: Array<[RegExp, string]> = [
  [/cloudflare|cf-ray|attention required/i, "cloudflare"],
  [/anti-?forgery|csrf|requestverificationtoken/i, "antiforgery"],
  [/expired|udløbet|lifetime/i, "token_expired"],
  [/invalid[_\s-]?token|malformed|signature/i, "invalid_token"],
  [/forbidden/i, "forbidden"],
  [/unauthorized/i, "unauthorized"],
  [/<html|<!doctype/i, "html_login"],
];

/** Builds a strictly PII-free EasyIQ auth diagnostic warning from allowlisted tags. */
export function summarizeEasyIqAuthFailure(params: {
  status: number;
  body: string;
  jwtTtlSec: number | null;
  bootstrapStatus: number;
  hasVerifyToken: boolean;
  refreshedJwt: boolean;
}): string {
  const trimmed = (params.body ?? "").trim();
  let reason = trimmed ? "rejected" : "empty";
  for (const [re, tag] of EASYIQ_REASON_PATTERNS) {
    if (re.test(trimmed)) {
      reason = tag;
      break;
    }
  }
  const tags: string[] = [];
  if (params.jwtTtlSec !== null) tags.push(`ttl=${params.jwtTtlSec}s`);
  if (params.bootstrapStatus > 0) tags.push(`bs=${params.bootstrapStatus}`);
  if (params.hasVerifyToken) tags.push("csrf=1");
  if (params.refreshedJwt) tags.push("retry=1");
  tags.push(`reason=${reason}`);
  return `EasyIQ: auth HTTP ${params.status} (${tags.join(", ")})`;
}

/**
 * Bootstraps EasyIQ's scoped cookie jar with `followRedirects: false` on hop 0
 * so Android/iOS bridges capture Set-Cookie before following allowlisted redirects.
 */
export async function fetchEasyIqWidgetBootstrap(params: {
  bridge: TaskeroBridge;
  url: string;
  headers: Record<string, string>;
  sessionKey: string;
  onWarning?: (warning: string) => void;
}): Promise<{ status: number; verifyToken: string | null }> {
  let currentUrl = params.url;
  let lastStatus = 0;
  for (let hop = 0; hop < 4; hop += 1) {
    const res = await params.bridge.aulaHttpRequest({
      url: currentUrl,
      method: "GET",
      headers: params.headers,
      sessionKey: params.sessionKey,
      followRedirects: false,
    });
    lastStatus = res.status;
    if (!REDIRECT_STATUSES.has(res.status)) {
      if (res.status !== 200) {
        params.onWarning?.(`EasyIQ: widget HTTP ${res.status}`);
      }
      return {
        status: res.status,
        verifyToken:
          res.status === 200 ? extractEasyIqVerifyToken(res.body) : null,
      };
    }
    const loc = res.headers?.Location ?? res.headers?.location ?? "";
    const nextUrl = loc ? validateEasyIqUrl(loc, currentUrl) : null;
    if (!nextUrl) {
      params.onWarning?.(
        loc
          ? "EasyIQ: widget-redirect blokeret"
          : "EasyIQ: widget-redirect manglede Location",
      );
      return { status: lastStatus, verifyToken: null };
    }
    currentUrl = nextUrl.toString();
  }
  params.onWarning?.("EasyIQ: widget havde for mange redirects");
  return { status: lastStatus, verifyToken: null };
}

export async function authenticateEasyIqWithBootstrap(params: {
  bridge: TaskeroBridge;
  skoleportalApi: string;
  jwt: string;
  sessionKey: string;
  baseHeaders: Record<string, string>;
  onWarning: (warning: string) => void;
}): Promise<{
  authRes: { status: number; body: string };
  headers: Record<string, string>;
  bootstrapStatus: number;
  hasVerifyToken: boolean;
}> {
  const bs = await fetchEasyIqWidgetBootstrap({
    bridge: params.bridge,
    url: `${params.skoleportalApi}/UgeplanWidget?token=${encodeURIComponent(params.jwt)}`,
    headers: params.baseHeaders,
    sessionKey: params.sessionKey,
    onWarning: params.onWarning,
  });
  const reqHeaders = bs.verifyToken
    ? { ...params.baseHeaders, RequestVerificationToken: bs.verifyToken }
    : params.baseHeaders;
  let authRes = await params.bridge.aulaHttpRequest({
    url: `${params.skoleportalApi}/Aula/AuthenticateAulaUser`,
    method: "POST",
    headers: reqHeaders,
    body: "",
    sessionKey: params.sessionKey,
  });
  if (authRes.status === 401 || authRes.status === 400) {
    authRes = await params.bridge.aulaHttpRequest({
      url: `${params.skoleportalApi}/Aula/AuthenticateAulaUser?token=${encodeURIComponent(params.jwt)}`,
      method: "POST",
      headers: reqHeaders,
      body: JSON.stringify({ token: params.jwt }),
      sessionKey: params.sessionKey,
    });
  }
  return {
    authRes,
    headers: reqHeaders,
    bootstrapStatus: bs.status,
    hasVerifyToken: Boolean(bs.verifyToken),
  };
}

function isFreshWidgetJwt(token: string): boolean {
  if (!token) return false;
  const ttl = decodeJwtTtlSec(token);
  return ttl === null || ttl > MIN_WIDGET_JWT_TTL_SEC;
}

async function requestWidgetJwtAttempt(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  widgetId: string;
  sessionKey?: string;
  forceRefreshAulaToken?: boolean;
}): Promise<{ status: number; token: string }> {
  if (params.sessionKey) {
    await params.bridge.aulaHttpRequest({
      url: `${params.apiUrl}/?method=profiles.getProfilesByLogin`,
      method: "GET",
      attachAulaToken: true,
      sessionKey: params.sessionKey,
      ...(params.forceRefreshAulaToken ? { forceRefreshAulaToken: true } : {}),
    });
  }
  const res = await params.bridge.aulaHttpRequest({
    url: `${params.apiUrl}/?method=aulaToken.getAulaToken&widgetId=${encodeURIComponent(params.widgetId)}`,
    method: "GET",
    attachAulaToken: true,
    ...(params.sessionKey ? { sessionKey: params.sessionKey } : {}),
  });
  if (res.status !== 200) {
    return { status: res.status, token: "" };
  }
  const json = parseJsonObject(res.body);
  const token =
    typeof json?.data === "string"
      ? json.data.replace(/^Bearer\s+/i, "").trim()
      : "";
  return { status: res.status, token };
}

export async function fetchWidgetJwtWithWarning(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  widgetId: string;
  providerLabel: string;
  forceFreshSession?: boolean;
  onWarning?: (warning: string) => void;
}): Promise<string | null> {
  if (params.forceFreshSession) {
    jwtSessionNonce += 1;
    const freshRes = await requestWidgetJwtAttempt({
      bridge: params.bridge,
      apiUrl: params.apiUrl,
      widgetId: params.widgetId,
      sessionKey: `aula-jwt-oauth:${params.widgetId}:${jwtSessionNonce}`,
      forceRefreshAulaToken: true,
    });
    if (freshRes.status !== 200) {
      params.onWarning?.(
        `${params.providerLabel}: token HTTP ${freshRes.status}`,
      );
      return null;
    }
    if (!freshRes.token) {
      params.onWarning?.(`${params.providerLabel}: token manglede JWT`);
      return null;
    }
    return freshRes.token;
  }

  const first = await requestWidgetJwtAttempt({
    bridge: params.bridge,
    apiUrl: params.apiUrl,
    widgetId: params.widgetId,
  });
  if (first.status !== 200) {
    params.onWarning?.(`${params.providerLabel}: token HTTP ${first.status}`);
    return null;
  }
  if (!first.token) {
    params.onWarning?.(`${params.providerLabel}: token manglede JWT`);
    return null;
  }
  if (isFreshWidgetJwt(first.token)) {
    return first.token;
  }

  // Aula occasionally returns a stale expired widget JWT when an old PHPSESSID
  // or cached OAuth access_token is reused; retry on an isolated cookie jar first.
  jwtSessionNonce += 1;
  const freshJar = await requestWidgetJwtAttempt({
    bridge: params.bridge,
    apiUrl: params.apiUrl,
    widgetId: params.widgetId,
    sessionKey: `aula-jwt-fresh:${params.widgetId}:${jwtSessionNonce}`,
    forceRefreshAulaToken: false,
  });
  if (isFreshWidgetJwt(freshJar.token)) {
    return freshJar.token;
  }

  jwtSessionNonce += 1;
  const oauthRefresh = await requestWidgetJwtAttempt({
    bridge: params.bridge,
    apiUrl: params.apiUrl,
    widgetId: params.widgetId,
    sessionKey: `aula-jwt-oauth:${params.widgetId}:${jwtSessionNonce}`,
    forceRefreshAulaToken: true,
  });
  if (oauthRefresh.token) {
    return oauthRefresh.token;
  }
  return freshJar.token || first.token;
}

export function resolveWeekplanFallback(params: {
  prevMode: "demo" | "live";
  widgets: Record<string, string>;
  weekData: {
    docs: UgeplanDocument[];
    providers: string[];
    warnings: string[];
  };
  prevUgeplaner: UgeplanDocument[];
  prevProviders: string[];
  thisWeek: string;
  nextWeek: string;
}): {
  docs: UgeplanDocument[];
  providers: string[];
  preservedFromPrev: boolean;
} {
  if (params.weekData.docs.length > 0) {
    return {
      docs: params.weekData.docs,
      providers: params.weekData.providers,
      preservedFromPrev: false,
    };
  }
  const hasContext =
    hasKnownWeekplanWidget(params.widgets) || params.prevUgeplaner.length > 0;
  if (
    params.prevMode === "live" &&
    hasContext &&
    params.weekData.warnings.length > 0
  ) {
    const preservedDocs = params.prevUgeplaner
      .filter(
        (d) => d.isoWeek === params.thisWeek || d.isoWeek === params.nextWeek,
      )
      .map((d) => ({
        ...d,
        weekKey:
          d.isoWeek === params.thisWeek
            ? ("denne_uge" as const)
            : ("naeste_uge" as const),
      }));
    if (preservedDocs.length > 0) {
      const preservedProviders =
        params.prevProviders.length > 0
          ? params.prevProviders
          : [...new Set(preservedDocs.map((d) => d.provider))];
      return {
        docs: preservedDocs,
        providers: preservedProviders,
        preservedFromPrev: true,
      };
    }
  }
  return {
    docs: params.weekData.docs,
    providers: params.weekData.providers,
    preservedFromPrev: false,
  };
}
