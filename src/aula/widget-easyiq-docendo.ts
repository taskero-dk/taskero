import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import {
  decodeJwtSub,
  decodeJwtTtlSec,
  getMondayOfIsoWeek,
  parseJsonObject,
  stripHtmlToText,
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "./aula-text-utils.ts";
import {
  appendSkoleportalSections,
  findJsonString,
  normalizeUtcIso,
} from "./easyiq-parser.ts";
import { isExpectedEasyIqProbeWarning } from "./provider-diagnostics.ts";
import {
  authenticateEasyIqWithBootstrap,
  makeUgeplanDoc,
  summarizeEasyIqAuthFailure,
} from "./weekplan-resilience.ts";

export { makeUgeplanDoc };

const EASYIQ_LEGACY_API = "https://api.easyiqcloud.dk/api/aula";
const EASYIQ_SKOLEPORTAL_API = "https://skoleportal.easyiqcloud.dk";
const DOCENDO_API = "https://app.docendo.dk/aula/v2";

export async function fetchEasyIqForChild(params: {
  bridge: TaskeroBridge;
  jwt: string;
  widgetId?: string;
  guardianUserId: string;
  institutionCodes: string[];
  children: AulaChild[];
  child: AulaChild;
  isoWeek: string;
  weekKey: "denne_uge" | "naeste_uge";
  refreshJwt?: () => Promise<string | null>;
  refreshOnExpiredOnly?: boolean;
  onWarning?: (warning: string) => void;
  onEasyIqOutcome?: (info: {
    docSucceeded: boolean;
    routeSucceeded: boolean;
    probeFailed401And404: boolean;
    warnings: string[];
  }) => void;
}): Promise<UgeplanDocument | null> {
  const monday = `${getMondayOfIsoWeek(params.isoWeek)}T00:00:00`;
  const sessionKey = params.widgetId
    ? `easyiq:${params.widgetId}:${params.child.id}:${params.isoWeek}`
    : `easyiq:${params.child.id}:${params.isoWeek}`;
  const childInstCodes = params.child.institutionCode
    ? [params.child.institutionCode]
    : params.institutionCodes;
  const sameInstChildren = params.child.institutionCode
    ? params.children.filter(
        (c) => c.institutionCode === params.child.institutionCode,
      )
    : [params.child];
  const childFilter =
    sameInstChildren
      .map((c) => c.userId)
      .filter(Boolean)
      .join(",") || params.child.userId;
  const makeBaseHeaders = (jwt: string): Record<string, string> => ({
    Authorization: `Bearer ${jwt}`,
    Referer: `${EASYIQ_SKOLEPORTAL_API}/UgeplanWidget`,
    Origin: EASYIQ_SKOLEPORTAL_API,
    "X-UserProfile": "guardian",
    "X-Login": params.guardianUserId,
    "X-InstitutionFilter": childInstCodes.join(","),
    "X-ChildFilter": childFilter,
    "X-Child": params.child.userId,
    "X-WidgetInstanceId": `taskero-${params.child.id}`,
    "X-Requested-With": "XMLHttpRequest",
    "Content-Type": "application/json",
    Accept: "application/json, text/plain, */*",
  });

  const pendingWarnings: string[] = [];
  const warn = (msg: string) => pendingWarnings.push(msg);
  let skoleportalOk = false;
  let legacyOk = false;

  const finalize = (
    doc: UgeplanDocument | null,
    probeFailed401And404 = false,
  ): UgeplanDocument | null => {
    const routeSucceeded = Boolean(doc) || skoleportalOk || legacyOk;
    params.onEasyIqOutcome?.({
      docSucceeded: Boolean(doc),
      routeSucceeded,
      probeFailed401And404,
      warnings: pendingWarnings,
    });
    if (params.onWarning && !params.onEasyIqOutcome) {
      for (const w of pendingWarnings) {
        if (!(routeSucceeded && isExpectedEasyIqProbeWarning(w))) {
          params.onWarning(w);
        }
      }
    }
    return doc;
  };

  let activeJwt = params.jwt;
  let activeSessionKey = sessionKey;
  let attempt = await authenticateEasyIqWithBootstrap({
    bridge: params.bridge,
    skoleportalApi: EASYIQ_SKOLEPORTAL_API,
    jwt: activeJwt,
    sessionKey: activeSessionKey,
    baseHeaders: makeBaseHeaders(activeJwt),
    onWarning: warn,
  });
  let refreshedJwt = false;
  const initialTtl = decodeJwtTtlSec(activeJwt);
  const shouldAttemptRefresh =
    attempt.authRes.status === 401 &&
    Boolean(params.refreshJwt) &&
    (!params.refreshOnExpiredOnly || (initialTtl !== null && initialTtl <= 30));
  if (shouldAttemptRefresh && params.refreshJwt) {
    const fresh = await params.refreshJwt();
    if (fresh && fresh !== activeJwt) {
      refreshedJwt = true;
      activeJwt = fresh;
      activeSessionKey = `${sessionKey}:refresh`;
      attempt = await authenticateEasyIqWithBootstrap({
        bridge: params.bridge,
        skoleportalApi: EASYIQ_SKOLEPORTAL_API,
        jwt: activeJwt,
        sessionKey: activeSessionKey,
        baseHeaders: makeBaseHeaders(activeJwt),
        onWarning: warn,
      });
    }
  }

  const { authRes, headers } = attempt;
  const sections: Array<{ heading: string; body: string }> = [];
  if (authRes.status !== 200) {
    warn(`EasyIQ: auth HTTP ${authRes.status}`);
    if (authRes.status === 401) {
      warn(
        summarizeEasyIqAuthFailure({
          status: authRes.status,
          body: authRes.body,
          jwtTtlSec: decodeJwtTtlSec(activeJwt),
          bootstrapStatus: attempt.bootstrapStatus,
          hasVerifyToken: attempt.hasVerifyToken,
          refreshedJwt,
        }),
      );
    }
  } else {
    const authJson = parseJsonObject(authRes.body);
    const authChild = String(authJson?.child ?? authJson?.Child ?? "");
    const wrongChildSession =
      Boolean(authChild) && authChild !== params.child.userId;
    const loginId = wrongChildSession
      ? ""
      : String(
          authJson?.loginId ??
            authJson?.LoginId ??
            authJson?.id ??
            authJson?.Id ??
            findJsonString(authJson, ["loginId", "id"]),
        );
    const activityFilter = String(
      authJson?.activityFilter ??
        authJson?.ActivityFilter ??
        findJsonString(authJson, ["activityFilter"]),
    );
    if (wrongChildSession) {
      warn("EasyIQ: auth barn-mismatch");
    } else if (!loginId) {
      warn("EasyIQ: auth manglede loginId");
    }
    if (loginId) {
      const evRes = await params.bridge.aulaHttpRequest({
        url:
          `${EASYIQ_SKOLEPORTAL_API}/Calendar/CalendarGetWeekplanEvents` +
          `?loginId=${encodeURIComponent(loginId)}&date=${encodeURIComponent(monday)}` +
          `&courseFilter=-1&textFilter=&ownWeekPlan=false` +
          (activityFilter
            ? `&activityFilter=${encodeURIComponent(activityFilter)}`
            : ""),
        method: "GET",
        headers,
        sessionKey: activeSessionKey,
      });
      if (evRes.status !== 200) {
        warn(`EasyIQ: events HTTP ${evRes.status}`);
      } else {
        skoleportalOk = true;
      }
      const letterRes = await params.bridge.aulaHttpRequest({
        url:
          `${EASYIQ_SKOLEPORTAL_API}/Calendar/WeekPlan` +
          `?loginId=${encodeURIComponent(loginId)}` +
          `&activityFilter=${encodeURIComponent(activityFilter)}` +
          `&date=${encodeURIComponent(monday)}`,
        method: "GET",
        headers,
        sessionKey: activeSessionKey,
      });
      if (letterRes.status !== 200) {
        warn(`EasyIQ: letter HTTP ${letterRes.status}`);
      } else {
        skoleportalOk = true;
      }
      appendSkoleportalSections(sections, letterRes.body, evRes.body);
      const doc = makeUgeplanDoc({
        child: params.child,
        weekKey: params.weekKey,
        isoWeek: params.isoWeek,
        provider: "EasyIQ",
        sections,
      });
      if (doc) return finalize(doc);
    }
  }

  const legacyRes = await params.bridge.aulaHttpRequest({
    url: `${EASYIQ_LEGACY_API}/weekplaninfo`,
    method: "POST",
    headers: {
      ...headers,
      "x-aula-institutionfilter": childInstCodes[0] ?? "",
      "x-aula-userprofile": "guardian",
    },
    body: JSON.stringify({
      sessionId: params.guardianUserId,
      currentWeekNr: params.isoWeek,
      userProfile: "guardian",
      institutionFilter: childInstCodes,
      childFilter: [params.child.userId],
    }),
    sessionKey: activeSessionKey,
  });
  if (legacyRes.status !== 200) {
    warn(`EasyIQ: legacy HTTP ${legacyRes.status}`);
  } else {
    legacyOk = true;
    const legacyJson = parseJsonObject(legacyRes.body);
    const events = Array.isArray(legacyJson?.Events)
      ? (legacyJson.Events as Array<Record<string, unknown>>)
      : [];
    for (const ev of events) {
      const desc = stripHtmlToText(ev.description ?? ev.title);
      if (desc) {
        sections.push({
          heading:
            `${String(ev.start ?? "").slice(0, 10)} ${String(ev.title ?? "")}`.trim(),
          body: desc,
        });
      }
    }
  }
  return finalize(
    makeUgeplanDoc({
      child: params.child,
      weekKey: params.weekKey,
      isoWeek: params.isoWeek,
      provider: "EasyIQ",
      sections,
    }),
    authRes.status === 401 && legacyRes.status === 404,
  );
}

export async function fetchDocendo(params: {
  bridge: TaskeroBridge;
  jwt: string;
  children: AulaChild[];
  isoWeek: string;
  weekKey: "denne_uge" | "naeste_uge";
  onWarning?: (warning: string) => void;
}): Promise<UgeplanDocument[]> {
  const sub = decodeJwtSub(params.jwt);
  const url = `${DOCENDO_API}/weekplan?currentWeekNumber=${encodeURIComponent(params.isoWeek)}&userProfile=guardian`;
  const makeHeaders = (scheme: string): Record<string, string> => ({
    accept: "application/json",
    authorization: `${scheme} ${params.jwt}`,
    origin: "https://www.aula.dk",
    referer: "https://www.aula.dk/",
    ...(sub ? { aulasessionuuid: sub } : {}),
  });

  let res = await params.bridge.aulaHttpRequest({
    url,
    method: "GET",
    headers: makeHeaders("Baerer"),
  });
  if (res.status === 401 || res.status === 403) {
    res = await params.bridge.aulaHttpRequest({
      url,
      method: "GET",
      headers: makeHeaders("Bearer"),
    });
  }
  if (res.status !== 200) {
    params.onWarning?.(`Docendo: weekplan HTTP ${res.status}`);
    return [];
  }

  const json = parseJsonObject(res.body);
  const data =
    json?.data && typeof json.data === "object"
      ? (json.data as Record<string, unknown>)
      : null;
  const plans = Array.isArray(data?.weekPlans)
    ? (data.weekPlans as Array<Record<string, unknown>>)
    : [];
  const norm = (s: string | null) =>
    (s ?? "").replace(/[\W_]/g, "").toLowerCase();

  const docs: UgeplanDocument[] = [];
  for (const child of params.children) {
    const wanted = norm(child.className);
    const byClass = wanted
      ? plans.filter((p) => norm(String(p.name ?? "")) === wanted)
      : [];
    const matched =
      byClass.length > 0 ? byClass : params.children.length === 1 ? plans : [];
    const sections: Array<{ heading: string; body: string }> = [];
    for (const plan of matched) {
      const note = stripHtmlToText(plan.note);
      if (note) {
        sections.push({
          heading: `Ugeplan ${String(plan.name ?? "")}`,
          body: note,
        });
      }
      const evs = Array.isArray(plan.events)
        ? (plan.events as Array<Record<string, unknown>>)
        : [];
      for (const ev of evs) {
        const desc = stripHtmlToText(ev.description);
        const goal = stripHtmlToText(ev.learningGoal);
        const prep = stripHtmlToText(ev.notesForStudents);
        const body = [
          desc,
          goal ? `Læringsmål: ${goal}` : "",
          prep ? `Elevforberedelse: ${prep}` : "",
        ]
          .filter(Boolean)
          .join("\n");
        if (body) {
          const utcStart = normalizeUtcIso(ev.startTime);
          const localDate =
            toCopenhagenDateIso(utcStart) ?? utcStart.slice(0, 10);
          const localTime = toCopenhagenTime(utcStart);
          sections.push({
            heading: `${localDate}${localTime ? ` kl. ${localTime}` : ""} · ${String(ev.title ?? "Lektion")}`,
            body,
          });
        }
      }
    }
    const doc = makeUgeplanDoc({
      child,
      weekKey: params.weekKey,
      isoWeek: params.isoWeek,
      provider: "Docendo",
      sections,
    });
    if (doc) docs.push(doc);
  }
  return docs;
}
