import type {
  HttpBridgeResponse,
  TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { AulaChild } from "../types.ts";
import { parseJsonObject } from "./aula-text-utils.ts";
import { isMetadataDaycareChild } from "./daycare-mode.ts";
import {
  type createProviderDiagnosticsCollector,
  isExpectedEasyIqProbeWarning,
} from "./provider-diagnostics.ts";
import type { ProviderDiagnostics, ProviderName } from "./telemetry-types.ts";
import { fetchWidgetJwtWithWarning } from "./weekplan-resilience.ts";

export function formatBootstrapHttpError(
  status: number,
  fallback: string,
): Error {
  if (status === 429) {
    return new Error("Aula har travlt lige nu - prøver igen om få sek.");
  }
  if (status === 599) {
    return new Error("Ingen forbindelse til Aula lige nu - prøv igen om lidt.");
  }
  return new Error(fallback);
}

export function extractAulaAuthCode(res: HttpBridgeResponse): number | null {
  if (res.status === 401 || res.status === 403) return res.status;
  const json = parseJsonObject(res.body);
  const code =
    json?.status && typeof json.status === "object"
      ? (json.status as Record<string, unknown>).code
      : null;
  return code === 401 || code === 403 ? code : null;
}

function addInstCodesFromObj(
  obj: Record<string, unknown> | null | undefined,
  profileIdToCode: Map<string, string>,
  target: Set<string>,
): void {
  if (!obj) return;
  const addCode = (v: unknown) => {
    const s =
      typeof v === "string" || typeof v === "number" ? String(v).trim() : "";
    if (s) target.add(s);
  };
  addCode(obj.institutionCode);
  for (const key of ["institutionCodes", "institutions"] as const) {
    if (!Array.isArray(obj[key])) continue;
    for (const item of obj[key] as unknown[]) {
      if (item && typeof item === "object") {
        addCode((item as Record<string, unknown>).institutionCode);
      } else {
        addCode(item);
      }
    }
  }
  if (Array.isArray(obj.institutionProfileIds)) {
    for (const pid of obj.institutionProfileIds as unknown[]) {
      const mapped = profileIdToCode.get(String(pid ?? ""));
      if (mapped) target.add(mapped);
    }
  }
}

export function extractWidgetInstitutions(params: {
  widgetConfigs: Array<Record<string, unknown>>;
  institutions: Array<Record<string, unknown>>;
  profileIdToCode: Map<string, string>;
}): Record<string, string[]> {
  const map = new Map<string, Set<string>>();
  const ensure = (id: string) => {
    let set = map.get(id);
    if (!set) {
      set = new Set<string>();
      map.set(id, set);
    }
    return set;
  };
  for (const w of params.widgetConfigs) {
    const inner =
      w.widget && typeof w.widget === "object"
        ? (w.widget as Record<string, unknown>)
        : null;
    if (!inner?.widgetId) continue;
    const set = ensure(String(inner.widgetId));
    addInstCodesFromObj(w, params.profileIdToCode, set);
    addInstCodesFromObj(inner, params.profileIdToCode, set);
  }
  for (const inst of params.institutions) {
    const code = String(inst.institutionCode ?? "").trim();
    if (!code) continue;
    for (const key of ["widgets", "widgetConfigurations"] as const) {
      if (!Array.isArray(inst[key])) continue;
      for (const rawW of inst[key] as Array<Record<string, unknown>>) {
        const inner =
          rawW.widget && typeof rawW.widget === "object"
            ? (rawW.widget as Record<string, unknown>)
            : rawW;
        const wid = inner?.widgetId ?? inner?.id;
        if (wid) ensure(String(wid)).add(code);
      }
    }
  }
  const out: Record<string, string[]> = {};
  for (const [wid, codes] of map.entries()) {
    if (codes.size > 0) out[wid] = [...codes];
  }
  return out;
}

export function applyGroupContextsToChildren(
  children: AulaChild[],
  grpJson: Record<string, unknown> | null,
): void {
  const contexts = Array.isArray(grpJson?.data)
    ? (grpJson.data as Array<Record<string, unknown>>)
    : [];
  for (const child of children) {
    const ctx = contexts.find(
      (c) =>
        String(c.profileId ?? "") === child.profileId ||
        String(c.institutionProfileId ?? "") === child.id,
    );
    const groups = Array.isArray(ctx?.groups)
      ? (ctx.groups as Array<Record<string, unknown>>)
      : [];
    child.groupIds = groups.map((g) => String(g.id ?? "")).filter(Boolean);
    child.groupNames = [
      ...new Set(
        groups
          .flatMap((g) => [String(g.name ?? ""), String(g.shortName ?? "")])
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ];
    const match =
      (child.className
        ? groups.find((g) => g.name === child.className)
        : undefined) ?? groups.find((g) => g.mainGroup === true);
    if (match?.id) child.classGroupId = String(match.id);
    if (!child.className && typeof match?.name === "string" && match.name) {
      child.className = match.name;
    }
  }
}

export function filterChildrenForWidgets(
  widgetIds: Array<string | undefined>,
  children: AulaChild[],
  widgetInstitutions?: Record<string, string[]>,
  opts?: { schoolOnly?: boolean },
): AulaChild[] {
  const scoped = new Set<string>();
  let hasAnyRule = false;
  if (widgetInstitutions) {
    for (const wid of widgetIds) {
      if (!wid) continue;
      const codes = widgetInstitutions[wid];
      if (codes && codes.length > 0) {
        hasAnyRule = true;
        for (const c of codes) scoped.add(c);
      }
    }
  }
  if (hasAnyRule) {
    return children.filter(
      (c) => !c.institutionCode || scoped.has(c.institutionCode),
    );
  }
  if (opts?.schoolOnly) {
    return children.filter((c) => !isMetadataDaycareChild(c));
  }
  return children;
}

export function scopeInstCodes(
  scopedChildren: AulaChild[],
  fallbackCodes: string[],
): string[] {
  const codes = [
    ...new Set(scopedChildren.map((c) => c.institutionCode).filter(Boolean)),
  ];
  return codes.length > 0 ? codes : fallbackCodes;
}

export function shouldSkipEasyWidgetForChild(params: {
  widgetId: string;
  child: AulaChild;
  weekKey: "denne_uge" | "naeste_uge";
  widgetInstitutions?: Record<string, string[]>;
  skippedWidgetChildPairs: Set<string>;
  skippedWidgetInstPairs: Set<string>;
  workingWidgetByInst: Map<string, string>;
  ignoreWorkingInstPin?: boolean;
}): boolean {
  const { widgetId, child, weekKey, widgetInstitutions } = params;
  const inst = child.institutionCode;
  const allowed = widgetInstitutions?.[widgetId];
  if (allowed && allowed.length > 0 && inst && !allowed.includes(inst)) {
    return true;
  }
  if (
    weekKey === "naeste_uge" &&
    params.skippedWidgetChildPairs.has(`${widgetId}|${child.id}`)
  ) {
    return true;
  }
  if (inst && params.skippedWidgetInstPairs.has(`${widgetId}|${inst}`)) {
    return true;
  }
  if (inst && !params.ignoreWorkingInstPin) {
    const knownWid = params.workingWidgetByInst.get(inst);
    if (knownWid && knownWid !== widgetId) return true;
  }
  return false;
}

export function createEasyJwtManager(params: {
  easyBridge: TaskeroBridge;
  apiUrl: string;
  onWarning: (w: string, widgetId?: string) => void;
}) {
  const cache = new Map<string, Promise<string | null>>();
  const refreshed = new Set<string>();
  const getEasyJwt = (widgetId: string): Promise<string | null> => {
    const cached = cache.get(widgetId);
    if (cached) return cached;
    const pending = fetchWidgetJwtWithWarning({
      bridge: params.easyBridge,
      apiUrl: params.apiUrl,
      widgetId,
      providerLabel: "EasyIQ",
      onWarning: (w) => params.onWarning(w, widgetId),
    });
    cache.set(widgetId, pending);
    return pending;
  };
  const refreshEasyJwt = async (widgetId: string): Promise<string | null> => {
    if (refreshed.has(widgetId)) return null;
    refreshed.add(widgetId);
    cache.delete(widgetId);
    const fresh = await fetchWidgetJwtWithWarning({
      bridge: params.easyBridge,
      apiUrl: params.apiUrl,
      widgetId,
      providerLabel: "EasyIQ",
      forceFreshSession: true,
      onWarning: (w) => params.onWarning(w, widgetId),
    });
    if (fresh) cache.set(widgetId, Promise.resolve(fresh));
    return fresh;
  };
  return { getEasyJwt, refreshEasyJwt };
}

export function isEasyTokenProbeWarning(warning: string): boolean {
  return /^EasyIQ: token HTTP (?:401|404)$/.test(warning.trim());
}

export function finalizeWidgetSyncDiagnostics(params: {
  collector: ReturnType<typeof createProviderDiagnosticsCollector>;
  warnings: Set<string>;
  addWarning: (provider: ProviderName, warning: string) => void;
  easyPendingWarnings: string[];
  easySucceeded: boolean;
  counts: {
    easyCount: number;
    muCount: number;
    docendoCount: number;
    meebookCount: number;
    momoCount: number;
  };
  flags: {
    hasEasy: boolean;
    hasMu: boolean;
    hasDocendo: boolean;
    hasMeebook: boolean;
    hasMomo: boolean;
  };
}): ProviderDiagnostics {
  const { collector, warnings, addWarning, counts, flags } = params;
  for (const ew of params.easyPendingWarnings) {
    if (
      params.easySucceeded &&
      (isExpectedEasyIqProbeWarning(ew) || isEasyTokenProbeWarning(ew))
    ) {
      continue;
    }
    collector.recordWarning("EasyIQ", ew);
    warnings.add(ew);
  }
  if (flags.hasEasy && counts.easyCount === 0) {
    addWarning("EasyIQ", "EasyIQ: 0 ugeplaner returneret");
  }
  if (flags.hasMu && counts.muCount === 0) {
    addWarning("MinUddannelse", "MinUddannelse: 0 ugeplaner returneret");
  }
  if (flags.hasDocendo && counts.docendoCount === 0) {
    addWarning("Docendo", "Docendo: 0 ugeplaner returneret");
  }
  if (flags.hasMeebook && counts.meebookCount === 0) {
    addWarning("Meebook", "Meebook: 0 ugeplaner returneret");
  }
  if (flags.hasMomo && counts.momoCount === 0) {
    addWarning("Momo", "Huskelisten: 0 ugeplaner returneret");
  }
  collector.setDocCount("EasyIQ", counts.easyCount);
  collector.setDocCount("MinUddannelse", counts.muCount);
  collector.setDocCount("Docendo", counts.docendoCount);
  collector.setDocCount("Meebook", counts.meebookCount);
  collector.setDocCount("Momo", counts.momoCount);
  return collector.build();
}
