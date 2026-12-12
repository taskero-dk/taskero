import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  ProviderDiagnostics,
  ProviderDiagnosticsEntry,
  ProviderName,
  ProviderRouteAttempt,
} from "./telemetry-types.ts";

const SAFE_AULA_METHODS = new Set([
  "aulaToken.getAulaToken",
  "profiles.getProfilesByLogin",
]);

export function sanitizeProviderRoute(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.hostname.endsWith("aula.dk")) {
      const method = u.searchParams.get("method") ?? "";
      const widgetId = u.searchParams.get("widgetId") ?? "";
      if (SAFE_AULA_METHODS.has(method)) {
        return `${u.hostname}${u.pathname}?method=${method}${widgetId ? `&widgetId=${widgetId}` : ""}`;
      }
      return `${u.hostname}${u.pathname}`;
    }
    if (
      u.hostname === "api.minuddannelse.net" &&
      u.pathname.startsWith("/aula/redirect/")
    ) {
      return `${u.hostname}/aula/redirect`;
    }
    return `${u.hostname}${u.pathname}`;
  } catch {
    return rawUrl.split("?")[0] ?? rawUrl;
  }
}

export function isExpectedEasyIqProbeWarning(warning: string): boolean {
  return /^EasyIQ: (?:widget|auth|events|letter|legacy) HTTP (?:401|404)(?:\s+\([^)]*\))?$/.test(
    warning.trim(),
  );
}

const SAFE_SCHEMA_KEY_RE = /^[a-zA-Z0-9_]{1,28}$/;

function isNonEmptySchemaValue(val: unknown): boolean {
  if (typeof val === "string") return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  return Boolean(val && typeof val === "object");
}

/** Summarizes safe alphanumeric key names and non-empty presence (`+`) without leaking values. */
export function collectSafeSchemaKeys(
  records: Array<Record<string, unknown>>,
  limit = 10,
): string {
  const keys = new Map<string, boolean>();
  for (const rec of records) {
    for (const [k, v] of Object.entries(rec)) {
      if (!SAFE_SCHEMA_KEY_RE.test(k)) continue;
      if (!keys.has(k) && keys.size >= limit) continue;
      const prev = keys.get(k) ?? false;
      keys.set(k, prev || isNonEmptySchemaValue(v));
    }
  }
  if (keys.size === 0) return "-";
  return [...keys.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, nonEmpty]) => (nonEmpty ? `${k}+` : k))
    .join("|");
}

function emptyProviderEntry(widgetIds: string[]): ProviderDiagnosticsEntry {
  return {
    configured: widgetIds.length > 0,
    widgetIds,
    docCount: 0,
    succeeded: false,
    attempts: [],
    warnings: [],
  };
}

export interface ProviderDiagnosticsCollector {
  wrapBridge: (bridge: TaskeroBridge, provider: ProviderName) => TaskeroBridge;
  recordAttempt: (
    provider: ProviderName,
    attempt: ProviderRouteAttempt,
  ) => void;
  recordWarning: (provider: ProviderName, warning: string) => void;
  setDocCount: (provider: ProviderName, count: number) => void;
  build: () => ProviderDiagnostics;
}

export function createProviderDiagnosticsCollector(
  widgets: Record<string, string>,
): ProviderDiagnosticsCollector {
  const discoveredWidgets = Object.entries(widgets).map(([id, name]) => ({
    id,
    name: String(name ?? ""),
  }));
  const pickWidgets = (ids: string[]) => ids.filter((id) => id in widgets);

  const providers: Record<ProviderName, ProviderDiagnosticsEntry> = {
    EasyIQ: emptyProviderEntry(pickWidgets(["0001", "0128", "00142", "0142"])),
    MinUddannelse: emptyProviderEntry(pickWidgets(["0029", "0023", "0030"])),
    Meebook: emptyProviderEntry(pickWidgets(["0004", "0003"])),
    Docendo: emptyProviderEntry(pickWidgets(["0057"])),
    Momo: emptyProviderEntry(pickWidgets(["0062"])),
  };

  function recordAttempt(
    provider: ProviderName,
    attempt: ProviderRouteAttempt,
  ): void {
    const entry = providers[provider];
    if (entry.attempts.length < 24) {
      entry.attempts.push(attempt);
    }
    const isJwtCall = attempt.route.includes("method=aulaToken.getAulaToken");
    const isBootstrapOnly = attempt.route.includes("/UgeplanWidget");
    if (!isJwtCall && !isBootstrapOnly && attempt.ok) {
      entry.succeeded = true;
    }
  }

  function recordWarning(provider: ProviderName, warning: string): void {
    const entry = providers[provider];
    if (!entry.warnings.includes(warning) && entry.warnings.length < 20) {
      entry.warnings.push(warning);
    }
  }

  function setDocCount(provider: ProviderName, count: number): void {
    const entry = providers[provider];
    entry.docCount = count;
    if (count > 0) entry.succeeded = true;
  }

  function wrapBridge(
    bridge: TaskeroBridge,
    provider: ProviderName,
  ): TaskeroBridge {
    return {
      ...bridge,
      aulaHttpRequest: async (req) => {
        try {
          const res = await bridge.aulaHttpRequest(req);
          recordAttempt(provider, {
            route: sanitizeProviderRoute(req.url),
            method: req.method ?? "GET",
            status: res.status,
            ok: res.status >= 200 && res.status < 400,
          });
          return res;
        } catch (err) {
          recordAttempt(provider, {
            route: sanitizeProviderRoute(req.url),
            method: req.method ?? "GET",
            status: 0,
            ok: false,
          });
          throw err;
        }
      },
    };
  }

  return {
    wrapBridge,
    recordAttempt,
    recordWarning,
    setDocCount,
    build: () => ({ discoveredWidgets, providers }),
  };
}
