import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, ChildPresence } from "../types.ts";
import { normalizePresence } from "./aula-presence-bday-parser.ts";
import { parseJsonObject } from "./aula-text-utils.ts";
import {
  AulaAuthExpiredError,
  inspectAulaHttpResponse,
  isAulaAuthExpiredError,
} from "./sync-diagnostics.ts";

export {
  fetchBirthdaysForChildren,
  fetchCalendarData,
} from "./aula-calendar-api.ts";
export { AulaAuthExpiredError, isAulaAuthExpiredError };

const AULA_API_BASE = "https://www.aula.dk/api/v";

export interface AulaBootstrapContext {
  apiUrl: string;
  apiVersion: number;
  guardianUserId: string;
  institutionProfileIds: string[];
  institutionCodes: string[];
  widgets: Record<string, string>;
  children: AulaChild[];
}

export async function discoverAndBootstrapAula(
  bridge: TaskeroBridge,
  startVersion = 25,
): Promise<AulaBootstrapContext> {
  let apiVersion = Math.max(22, startVersion);
  let profilesData: Record<string, unknown> | null = null;

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const candidate = `${AULA_API_BASE}${apiVersion}`;
    const res = await bridge.aulaHttpRequest({
      url: `${candidate}/?method=profiles.getProfilesByLogin`,
      method: "GET",
      attachAulaToken: true,
    });
    if (res.status === 410) {
      apiVersion += 1;
      continue;
    }
    if (res.status === 401 || res.status === 403) {
      throw new AulaAuthExpiredError();
    }
    if (res.status !== 200) {
      throw new Error(`Aula svarede HTTP ${res.status} på v${apiVersion}.`);
    }
    const json = parseJsonObject(res.body);
    const stCode =
      json?.status && typeof json.status === "object"
        ? (json.status as Record<string, unknown>).code
        : undefined;
    if (stCode === 401 || stCode === 403) {
      throw new AulaAuthExpiredError();
    }
    if (typeof stCode === "number" && stCode !== 0) {
      throw new Error(
        `Aula returnerede fejl (kode ${stCode}) på v${apiVersion}.`,
      );
    }
    const data =
      json?.data && typeof json.data === "object"
        ? (json.data as Record<string, unknown>)
        : null;
    if (!data || !Array.isArray(data.profiles)) {
      throw new Error("Aula returnerede ingen profil-data.");
    }
    profilesData = data;
    break;
  }

  if (!profilesData) {
    throw new Error("Kunne ikke finde aktiv Aula API-version.");
  }

  const apiUrl = `${AULA_API_BASE}${apiVersion}`;
  const ctxRes = await bridge.aulaHttpRequest({
    url: `${apiUrl}/?method=profiles.getProfileContext&portalrole=guardian`,
    method: "GET",
    attachAulaToken: true,
  });
  if (ctxRes.status === 401 || ctxRes.status === 403) {
    throw new AulaAuthExpiredError();
  }
  if (ctxRes.status !== 200) {
    throw new Error(`Aula svarede HTTP ${ctxRes.status} på profil-kontekst.`);
  }
  const ctxJson = parseJsonObject(ctxRes.body);
  const ctxCode =
    ctxJson?.status && typeof ctxJson.status === "object"
      ? (ctxJson.status as Record<string, unknown>).code
      : undefined;
  if (ctxCode === 401 || ctxCode === 403) {
    throw new AulaAuthExpiredError();
  }
  if (typeof ctxCode === "number" && ctxCode !== 0) {
    throw new Error(`Aula profil-kontekst fejl (kode ${ctxCode}).`);
  }
  const ctxData =
    ctxJson?.data && typeof ctxJson.data === "object"
      ? (ctxJson.data as Record<string, unknown>)
      : {};

  const guardianUserId = String(ctxData.userId ?? "");
  const widgets: Record<string, string> = {};
  const pageCfg =
    ctxData.pageConfiguration && typeof ctxData.pageConfiguration === "object"
      ? (ctxData.pageConfiguration as Record<string, unknown>)
      : {};
  const widgetConfigs = Array.isArray(pageCfg.widgetConfigurations)
    ? (pageCfg.widgetConfigurations as Array<Record<string, unknown>>)
    : [];
  for (const w of widgetConfigs) {
    const inner =
      w.widget && typeof w.widget === "object"
        ? (w.widget as Record<string, unknown>)
        : null;
    if (inner?.widgetId) {
      widgets[String(inner.widgetId)] = String(inner.name ?? "");
    }
  }

  const children: AulaChild[] = [];
  const seenIds = new Set<string>();
  const instProfileIds = new Set<string>();
  const instCodes = new Set<string>();

  for (const profile of (profilesData.profiles as Array<
    Record<string, unknown>
  >) ?? []) {
    for (const ip of (profile.institutionProfiles as Array<
      Record<string, unknown>
    >) ?? []) {
      if (ip.id) instProfileIds.add(String(ip.id));
      if (ip.institutionCode) instCodes.add(String(ip.institutionCode));
    }
    for (const rawChild of (profile.children as Array<
      Record<string, unknown>
    >) ?? []) {
      const id = String(rawChild.id ?? "");
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      instProfileIds.add(id);
      const ip =
        rawChild.institutionProfile &&
        typeof rawChild.institutionProfile === "object"
          ? (rawChild.institutionProfile as Record<string, unknown>)
          : {};
      const name = String(rawChild.name ?? "Barn");
      const code = String(ip.institutionCode ?? rawChild.institutionCode ?? "");
      if (code) instCodes.add(code);
      children.push({
        id,
        userId: String(rawChild.userId ?? ""),
        profileId: String(rawChild.profileId ?? ""),
        name,
        firstName: name.split(/\s+/)[0] ?? name,
        institutionName: String(ip.institutionName ?? ""),
        institutionCode: code,
        className:
          typeof ip.metadata === "string" && ip.metadata ? ip.metadata : null,
        classGroupId: null,
      });
    }
  }

  for (const inst of (ctxData.institutions as Array<Record<string, unknown>>) ??
    []) {
    const instName = String(inst.name ?? "");
    for (const rawChild of (inst.children as Array<Record<string, unknown>>) ??
      []) {
      const id = String(rawChild.id ?? "");
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);
      instProfileIds.add(id);
      const name = String(rawChild.name ?? "Barn");
      const code = String(
        rawChild.institutionCode ?? inst.institutionCode ?? "",
      );
      if (code) instCodes.add(code);
      children.push({
        id,
        userId: String(rawChild.userId ?? ""),
        profileId: String(rawChild.profileId ?? ""),
        name,
        firstName: name.split(/\s+/)[0] ?? name,
        institutionName: instName,
        institutionCode: code,
        className: null,
        classGroupId: null,
      });
    }
  }

  if (children.length > 0) {
    const groupQuery = children
      .map((c) => `childInstitutionProfileIds[]=${encodeURIComponent(c.id)}`)
      .join("&");
    const grpRes = await bridge.aulaHttpRequest({
      url: `${apiUrl}/?method=groups.getGroupsByContext&${groupQuery}`,
      method: "GET",
      attachAulaToken: true,
    });
    const grpCheck = inspectAulaHttpResponse(grpRes, "Grupper");
    const grpJson = grpCheck.ok ? grpCheck.json : null;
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

  return {
    apiUrl,
    apiVersion,
    guardianUserId,
    institutionProfileIds: [...instProfileIds],
    institutionCodes: [...instCodes],
    widgets,
    children,
  };
}

export interface PresenceFetchResult {
  items: ChildPresence[];
  failedChildIds: string[];
  degraded: boolean;
  warnings: string[];
}

export async function fetchPresenceForChildrenWithStatus(
  bridge: TaskeroBridge,
  apiUrl: string,
  children: AulaChild[],
): Promise<PresenceFetchResult> {
  const items: ChildPresence[] = [];
  const failedChildIds: string[] = [];
  const warnings = new Set<string>();
  let degraded = false;
  for (const child of children) {
    const res = await bridge.aulaHttpRequest({
      url: `${apiUrl}/?method=presence.getDailyOverview&childIds[]=${encodeURIComponent(child.id)}`,
      method: "GET",
      attachAulaToken: true,
    });
    const check = inspectAulaHttpResponse(res, "Tilstedeværelse");
    if (!check.ok) {
      degraded = true;
      failedChildIds.push(child.id);
      if (check.warning) warnings.add(check.warning);
      continue;
    }
    const first = Array.isArray(check.json?.data) ? check.json.data[0] : null;
    if (first && typeof first === "object") {
      items.push(normalizePresence(first as Record<string, unknown>, child));
    }
  }
  return { items, failedChildIds, degraded, warnings: [...warnings] };
}

export async function fetchPresenceForChildren(
  bridge: TaskeroBridge,
  apiUrl: string,
  children: AulaChild[],
): Promise<ChildPresence[]> {
  const res = await fetchPresenceForChildrenWithStatus(
    bridge,
    apiUrl,
    children,
  );
  return res.items;
}

/** Preserves cached live presence for any child whose live fetch failed transiently. */
export function resolvePresenceFallback(params: {
  canPreserveLive: boolean;
  children: AulaChild[];
  presenceRes: PresenceFetchResult;
  prevPresence: ChildPresence[];
}): { presence: ChildPresence[]; preserved: boolean } {
  const { canPreserveLive, children, presenceRes, prevPresence } = params;
  if (!presenceRes.degraded || !canPreserveLive) {
    return { presence: presenceRes.items, preserved: false };
  }
  const prevById = new Map(prevPresence.map((p) => [p.childId, p]));
  const freshById = new Map(presenceRes.items.map((p) => [p.childId, p]));
  const presence = children
    .map((c) => freshById.get(c.id) ?? prevById.get(c.id))
    .filter((p): p is ChildPresence => Boolean(p));
  return { presence, preserved: presence.length > 0 };
}
