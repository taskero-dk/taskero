import type {
  HoldsportRequestResult,
  TaskeroBridge,
} from "../bridge/bridge-types.ts";
import {
  buildRsvpPayload,
  normalizeHoldsportActions,
  normalizeHoldsportApiPath,
  parseRetryAfterMs,
} from "./holdsport-quirks.ts";
import type {
  HoldsportActionButton,
  RawHoldsportActivity,
  RawHoldsportNote,
  RawHoldsportProfile,
  RawHoldsportTeam,
} from "./holdsport-types.ts";

export {
  buildRsvpPayload,
  HOLDSPORT_API_BASE,
  hasPositionalActivityUsers,
  mapNumericAttendanceStatus,
  normalizeHoldsportActions,
  normalizeHoldsportApiPath,
  normalizeHoldsportClubFlag,
  normalizeHoldsportEmail,
  normalizeHoldsportEndtime,
  parseRetryAfterMs,
} from "./holdsport-quirks.ts";

export type HoldsportClientErrorKind =
  | "auth_invalid"
  | "team_forbidden"
  | "validation_or_stale"
  | "service_unavailable"
  | "bridge_missing"
  | "network"
  | "parse";

export type HoldsportApiResult<T> =
  | {
      ok: true;
      notModified: false;
      status: number;
      etag: string | null;
      data: T;
    }
  | {
      ok: true;
      notModified: true;
      status: 304;
      etag: string | null;
    }
  | {
      ok: false;
      status: number;
      errorKind: HoldsportClientErrorKind;
      error: string;
      retryAfterMs: number | null;
    };

function isEmptyJsonBody(body: string): boolean {
  const t = body.trim();
  return t === "" || t === "{}" || t === "[]";
}

function classifyErrorResponse(
  res: HoldsportRequestResult,
  nowMs = Date.now(),
): {
  errorKind: HoldsportClientErrorKind;
  error: string;
  retryAfterMs: number | null;
} {
  if (res.status === 401) {
    const hasBasicHeader = /basic/i.test(res.wwwAuthenticate ?? "");
    const hasAccessDeniedHtml = /HTTP Basic:\s*Access denied/i.test(res.body);
    if (!hasBasicHeader && !hasAccessDeniedHtml && isEmptyJsonBody(res.body)) {
      return {
        errorKind: "team_forbidden",
        error: "Ingen adgang til dette hold i Holdsport.",
        retryAfterMs: null,
      };
    }
    return {
      errorKind: "auth_invalid",
      error: "Holdsport-login blev afvist. Tjek e-mail/brugernavn og kodeord.",
      retryAfterMs: null,
    };
  }
  if (res.status === 422) {
    return {
      errorKind: "validation_or_stale",
      error: "Aktiviteten er ændret i Holdsport. Prøv igen efter opdatering.",
      retryAfterMs: null,
    };
  }
  if (res.status === 503) {
    const retryAfterMs = parseRetryAfterMs(res.retryAfter, nowMs) ?? 60_000;
    return {
      errorKind: "service_unavailable",
      error: "Holdsport har travlt lige nu. Taskero prøver automatisk igen.",
      retryAfterMs,
    };
  }
  return {
    errorKind: "network",
    error: res.error ?? `Holdsport-fejl (HTTP ${res.status})`,
    retryAfterMs: null,
  };
}

export async function holdsportJsonRequest<T>(
  bridge: TaskeroBridge,
  params: {
    method: "GET" | "POST" | "PUT" | "DELETE";
    path: string;
    profileId?: string | null;
    body?: Record<string, unknown> | null;
    ifNoneMatch?: string | null;
    nowMs?: number;
  },
): Promise<HoldsportApiResult<T>> {
  if (!bridge.holdsportRequest) {
    return {
      ok: false,
      status: 0,
      errorKind: "bridge_missing",
      error: "Holdsport kræver Taskero-appen på telefonen.",
      retryAfterMs: null,
    };
  }
  const safePath = normalizeHoldsportApiPath(params.path);
  if (!safePath) {
    return {
      ok: false,
      status: 403,
      errorKind: "network",
      error: "Ugyldig Holdsport API-sti blokeret.",
      retryAfterMs: null,
    };
  }
  const res = await bridge.holdsportRequest({
    method: params.method,
    path: safePath,
    profileId: params.profileId ?? null,
    body: params.body ? JSON.stringify(params.body) : null,
    ifNoneMatch: params.ifNoneMatch ?? null,
  });
  if (res.status === 304) {
    return { ok: true, notModified: true, status: 304, etag: res.etag };
  }
  if (res.status < 200 || res.status >= 300) {
    const classified = classifyErrorResponse(res, params.nowMs);
    return { ok: false, status: res.status, ...classified };
  }
  if (!res.body.trim()) {
    return {
      ok: true,
      notModified: false,
      status: res.status,
      etag: res.etag,
      data: {} as T,
    };
  }
  try {
    const data = JSON.parse(res.body) as T;
    return {
      ok: true,
      notModified: false,
      status: res.status,
      etag: res.etag,
      data,
    };
  } catch {
    return {
      ok: false,
      status: res.status,
      errorKind: "parse",
      error: "Uventet svar fra Holdsport API.",
      retryAfterMs: null,
    };
  }
}

export function fetchHoldsportProfiles(
  bridge: TaskeroBridge,
  ifNoneMatch?: string | null,
) {
  return holdsportJsonRequest<RawHoldsportProfile[]>(bridge, {
    method: "GET",
    path: "/v1/profiles",
    ifNoneMatch,
  });
}

export function fetchHoldsportTeams(
  bridge: TaskeroBridge,
  profileId: string | null,
  ifNoneMatch?: string | null,
) {
  return holdsportJsonRequest<RawHoldsportTeam[]>(bridge, {
    method: "GET",
    path: "/v1/teams",
    profileId,
    ifNoneMatch,
  });
}

export function fetchHoldsportTeamActivities(
  bridge: TaskeroBridge,
  params: {
    teamId: number;
    profileId: string | null;
    dateFromIso: string;
    page?: number;
    perPage?: number;
    ifNoneMatch?: string | null;
  },
) {
  const page = params.page ?? 1;
  const perPage = params.perPage ?? 50;
  const path = `/v1/teams/${params.teamId}/activities?date=${encodeURIComponent(params.dateFromIso)}&page=${page}&per_page=${perPage}`;
  return holdsportJsonRequest<RawHoldsportActivity[]>(bridge, {
    method: "GET",
    path,
    profileId: params.profileId,
    ifNoneMatch: params.ifNoneMatch,
  });
}

export function fetchHoldsportActivity(
  bridge: TaskeroBridge,
  activityId: number,
  profileId: string | null,
) {
  return holdsportJsonRequest<RawHoldsportActivity>(bridge, {
    method: "GET",
    path: `/v1/activities/${activityId}`,
    profileId,
  });
}

export function fetchHoldsportActivityTasks(
  bridge: TaskeroBridge,
  activityId: number,
  profileId: string | null,
  ifNoneMatch?: string | null,
) {
  return holdsportJsonRequest<unknown[]>(bridge, {
    method: "GET",
    path: `/v1/activities/${activityId}/tasks`,
    profileId,
    ifNoneMatch,
  });
}

export function fetchHoldsportTeamNotes(
  bridge: TaskeroBridge,
  teamId: number,
  profileId: string | null,
  ifNoneMatch?: string | null,
) {
  return holdsportJsonRequest<RawHoldsportNote[]>(bridge, {
    method: "GET",
    path: `/v1/teams/${teamId}/notes`,
    profileId,
    ifNoneMatch,
  });
}

/** Submits 1-tap RSVP with 422 re-fetch retry and safe POST -> PUT payment decline fallback. */
export async function submitHoldsportRsvp(
  bridge: TaskeroBridge,
  params: {
    activityId: number;
    profileId: string | null;
    action: HoldsportActionButton;
  },
): Promise<HoldsportApiResult<unknown>> {
  if (params.action.isPayment) {
    const opened = await bridge.holdsportOpenPaymentUrl?.({
      activityId: params.activityId,
      profileId: params.profileId,
    });
    if (opened?.ok) {
      return {
        ok: true,
        notModified: false,
        status: 200,
        etag: null,
        data: { opened: true },
      };
    }
    return {
      ok: false,
      status: 0,
      errorKind: "network",
      error: opened?.error ?? "Kunne ikke åbne betaling i Holdsport.",
      retryAfterMs: null,
    };
  }

  const joined =
    params.action.joinedStatus ??
    (params.action.kind === "decline"
      ? 2
      : params.action.kind === "available"
        ? 3
        : 1);
  const body = buildRsvpPayload(joined, params.action.picked);
  const initialPath =
    params.action.path ||
    `/v1/activities/${params.activityId}/activities_users`;
  const first = await holdsportJsonRequest<unknown>(bridge, {
    method: params.action.method === "PUT" ? "PUT" : "POST",
    path: initialPath,
    profileId: params.profileId,
    body,
  });
  if (first.ok) return first;

  if (first.status === 422 || first.status === 409 || first.status === 0) {
    const refreshed = await fetchHoldsportActivity(
      bridge,
      params.activityId,
      params.profileId,
    );
    if (refreshed.ok && !refreshed.notModified) {
      const freshActions = normalizeHoldsportActions(refreshed.data.actions);
      const matching = freshActions.find(
        (a) => !a.isPayment && a.kind === params.action.kind,
      );
      if (matching?.path) {
        return holdsportJsonRequest<unknown>(bridge, {
          method: matching.method === "PUT" ? "PUT" : "POST",
          path: matching.path,
          profileId: params.profileId,
          body: buildRsvpPayload(
            matching.joinedStatus ?? joined,
            matching.picked,
          ),
        });
      }
      if (params.action.kind === "decline" && params.action.method === "POST") {
        return holdsportJsonRequest<unknown>(bridge, {
          method: "PUT",
          path: `/v1/activities/${params.activityId}/activities_users`,
          profileId: params.profileId,
          body,
        });
      }
    }
  }
  return first;
}
