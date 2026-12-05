import type {
  HttpBridgeRequest,
  HttpBridgeResponse,
  TaskeroBridge,
} from "../bridge/native-bridge.ts";
import { parseJsonObject } from "./aula-text-utils.ts";
import { AulaAuthExpiredError } from "./sync-diagnostics.ts";

export const AULA_BUSY_STATUS_TEXT = "Aula har travlt - prøver igen om få sek.";

const DEFAULT_RETRY_DELAYS_MS = [300, 800] as const;

export function isRetryableAulaStatus(status: number): boolean {
  return status === 429 || status === 599;
}

function resolveDelayMs(res: HttpBridgeResponse, fallbackMs: number): number {
  const rawAfter =
    res.headers?.["retry-after"] ?? res.headers?.["Retry-After"] ?? "";
  const secs = Number(rawAfter.trim());
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(2000, Math.round(secs * 1000));
  }
  return fallbackMs;
}

function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Retries HTTP 429/599 Aula responses with short exponential backoff. */
export async function retryAulaRequest(
  exec: () => Promise<HttpBridgeResponse>,
  opts?: {
    onRetry?: (status: number, statusText: string) => void;
    delaysMs?: readonly number[];
  },
): Promise<HttpBridgeResponse> {
  const delays = opts?.delaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  let res = await exec();
  for (let i = 0; i < delays.length && isRetryableAulaStatus(res.status); i++) {
    opts?.onRetry?.(res.status, AULA_BUSY_STATUS_TEXT);
    const delay = resolveDelayMs(res, delays[i] ?? 300);
    await sleepMs(delay);
    res = await exec();
  }
  return res;
}

function isAuthStatus(res: HttpBridgeResponse): number | null {
  if (res.status === 401 || res.status === 403) return res.status;
  const json = parseJsonObject(res.body);
  const code =
    json?.status && typeof json.status === "object"
      ? (json.status as Record<string, unknown>).code
      : null;
  return code === 401 || code === 403 ? code : null;
}

function isCoreAulaSubChannelUrl(url: string): boolean {
  if (!url.includes("www.aula.dk/api/")) return false;
  if (
    url.includes("method=profiles.getProfilesByLogin") ||
    url.includes("method=profiles.getProfileContext") ||
    url.includes("method=groups.getGroupsByContext") ||
    url.includes("method=messaging.getMessagesForThread") ||
    url.includes("method=presence.getDailyOverview") ||
    url.includes("method=aulaToken.getAulaToken")
  ) {
    return false;
  }
  return true;
}

async function splitPostsByInstitutionOnAuth(
  bridge: TaskeroBridge,
  req: HttpBridgeRequest,
  delaysMs?: readonly number[],
  onRetryStatus?: (msg: string) => void,
  onDegradedWarning?: (msg: string) => void,
): Promise<HttpBridgeResponse | null> {
  let parsed: URL;
  try {
    parsed = new URL(req.url);
  } catch {
    return null;
  }
  const ids = parsed.searchParams.getAll("institutionProfileIds[]");
  if (ids.length <= 1) return null;

  const mergedPosts: unknown[] = [];
  let anySucceeded = false;
  for (const id of ids) {
    const singleUrl = new URL(req.url);
    singleUrl.searchParams.delete("institutionProfileIds[]");
    singleUrl.searchParams.append("institutionProfileIds[]", id);
    const singleRes = await retryAulaRequest(
      () => bridge.aulaHttpRequest({ ...req, url: singleUrl.toString() }),
      {
        delaysMs,
        onRetry: (_, msg) => onRetryStatus?.(msg),
      },
    );
    const authCode = isAuthStatus(singleRes);
    if (authCode !== null || singleRes.status !== 200) {
      onDegradedWarning?.(
        `Opslag: delvis adgang afvist for institution (HTTP ${authCode ?? singleRes.status})`,
      );
      continue;
    }
    const json = parseJsonObject(singleRes.body);
    const data =
      json?.data && typeof json.data === "object"
        ? (json.data as Record<string, unknown>)
        : null;
    if (Array.isArray(data?.posts)) {
      anySucceeded = true;
      mergedPosts.push(...data.posts);
    }
  }
  if (!anySucceeded) return null;
  return {
    status: 200,
    body: JSON.stringify({
      status: { code: 0, message: "OK" },
      data: { posts: mergedPosts },
    }),
  };
}

async function splitCalendarByChildOnAuth(
  bridge: TaskeroBridge,
  req: HttpBridgeRequest,
  delaysMs?: readonly number[],
  onRetryStatus?: (msg: string) => void,
  onDegradedWarning?: (msg: string) => void,
): Promise<HttpBridgeResponse | null> {
  const bodyObj = req.body ? parseJsonObject(req.body) : null;
  const ids = Array.isArray(bodyObj?.instProfileIds)
    ? (bodyObj.instProfileIds as unknown[])
    : [];
  if (!bodyObj || ids.length <= 1) return null;

  const mergedEvents: unknown[] = [];
  let anySucceeded = false;
  for (const id of ids) {
    const singleRes = await retryAulaRequest(
      () =>
        bridge.aulaHttpRequest({
          ...req,
          body: JSON.stringify({ ...bodyObj, instProfileIds: [id] }),
        }),
      {
        delaysMs,
        onRetry: (_, msg) => onRetryStatus?.(msg),
      },
    );
    const authCode = isAuthStatus(singleRes);
    if (authCode !== null || singleRes.status !== 200) {
      onDegradedWarning?.(
        `Skema: delvis adgang afvist for ét barn (HTTP ${authCode ?? singleRes.status})`,
      );
      continue;
    }
    const json = parseJsonObject(singleRes.body);
    if (Array.isArray(json?.data)) {
      anySucceeded = true;
      mergedEvents.push(...json.data);
    }
  }
  if (!anySucceeded) return null;
  return {
    status: 200,
    body: JSON.stringify({
      status: { code: 0, message: "OK" },
      data: mergedEvents,
    }),
  };
}

/**
 * Wraps bridge HTTP calls with 429/599 exponential backoff and sub-channel 401/403 isolation.
 * Only failed OAuth token refresh (session.connected === false) triggers fatal AulaAuthExpiredError.
 */
export function createResilientSubChannelBridge(
  bridge: TaskeroBridge,
  opts?: {
    onRetryStatus?: (msg: string) => void;
    onDegradedWarning?: (msg: string) => void;
    delaysMs?: readonly number[];
  },
): TaskeroBridge {
  return {
    ...bridge,
    aulaHttpRequest: async (req) => {
      const res = await retryAulaRequest(() => bridge.aulaHttpRequest(req), {
        delaysMs: opts?.delaysMs,
        onRetry: (_, msg) => opts?.onRetryStatus?.(msg),
      });
      if (!isCoreAulaSubChannelUrl(req.url)) {
        return res;
      }
      const authCode = isAuthStatus(res);
      if (authCode === null) {
        return res;
      }
      const session = await bridge.getAulaSessionStatus().catch(() => null);
      if (session && !session.connected) {
        throw new AulaAuthExpiredError();
      }
      if (req.url.includes("method=posts.getAllPosts")) {
        const split = await splitPostsByInstitutionOnAuth(
          bridge,
          req,
          opts?.delaysMs,
          opts?.onRetryStatus,
          opts?.onDegradedWarning,
        );
        if (split) return split;
      }
      if (
        req.url.includes("method=calendar.getEventsByProfileIdsAndResourceIds")
      ) {
        const split = await splitCalendarByChildOnAuth(
          bridge,
          req,
          opts?.delaysMs,
          opts?.onRetryStatus,
          opts?.onDegradedWarning,
        );
        if (split) return split;
      }
      return {
        status: 200,
        body: JSON.stringify({
          status: {
            code: authCode === 401 ? 4401 : 4403,
            message: "Delvis adgang afvist",
          },
        }),
        headers: res.headers,
      };
    },
  };
}
