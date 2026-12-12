import type { TaskeroBridge } from "../bridge/bridge-types.ts";
import type { AulaChild } from "../types.ts";
import {
  fetchHoldsportActivityTasks,
  fetchHoldsportProfiles,
  fetchHoldsportTeamActivities,
  fetchHoldsportTeamNotes,
  fetchHoldsportTeams,
  submitHoldsportRsvp,
} from "./holdsport-client.ts";
import {
  autoLinkProfilesToAulaChildren,
  normalizeHoldsportActivity,
  normalizeHoldsportNote,
} from "./holdsport-mapper.ts";
import { sanitizeHoldsportStateForStorage } from "./holdsport-storage.ts";
import type {
  HoldsportActionButton,
  HoldsportActivity,
  HoldsportAttendanceStatus,
  HoldsportNote,
  HoldsportState,
  RawHoldsportTask,
} from "./holdsport-types.ts";

export {
  clearHoldsportLocalState,
  HOLDSPORT_STORAGE_KEY,
  loadHoldsportState,
  sanitizeHoldsportStateForStorage,
  saveHoldsportState,
} from "./holdsport-storage.ts";

export const HOLDSPORT_BG_MIN_INTERVAL_MS = 15 * 60_000;

export function shouldSkipHoldsportBackgroundSync(
  state: HoldsportState,
  nowMs = Date.now(),
): boolean {
  if (state.mode !== "live" || !state.connected) return true;
  if (state.retryAfterUntilMs && nowMs < state.retryAfterUntilMs) return true;
  if (state.lastSyncAt) {
    const lastMs = Date.parse(state.lastSyncAt);
    if (
      Number.isFinite(lastMs) &&
      nowMs - lastMs < HOLDSPORT_BG_MIN_INTERVAL_MS
    ) {
      return true;
    }
  }
  return false;
}

export interface HoldsportSyncResult {
  state: HoldsportState;
  changed: boolean;
  skipped: boolean;
  error: string | null;
}

/** Syncs Holdsport profiles, teams, activities, tasks, and notes independently of Aula. */
export async function syncHoldsportNow(params: {
  prevState: HoldsportState;
  bridge: TaskeroBridge;
  aulaChildren: AulaChild[];
  todayIso: string;
  background?: boolean;
  nowMs?: number;
}): Promise<HoldsportSyncResult> {
  const { prevState, bridge, aulaChildren, todayIso } = params;
  const nowMs = params.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (prevState.mode !== "live") {
    return { state: prevState, changed: false, skipped: true, error: null };
  }
  if (
    params.background &&
    shouldSkipHoldsportBackgroundSync(prevState, nowMs)
  ) {
    return { state: prevState, changed: false, skipped: true, error: null };
  }
  if (prevState.retryAfterUntilMs && nowMs < prevState.retryAfterUntilMs) {
    return {
      state: prevState,
      changed: false,
      skipped: true,
      error: prevState.lastError,
    };
  }

  const nextEtags = { ...prevState.etags };
  let profiles = prevState.profiles;

  const profRes = await fetchHoldsportProfiles(
    bridge,
    nextEtags.profiles?.etag ?? null,
  );
  if (!profRes.ok) {
    if (profRes.errorKind === "service_unavailable") {
      const next: HoldsportState = {
        ...prevState,
        lastError: profRes.error,
        retryAfterUntilMs: nowMs + (profRes.retryAfterMs ?? 60_000),
      };
      return {
        state: next,
        changed: false,
        skipped: false,
        error: profRes.error,
      };
    }
    const next: HoldsportState = {
      ...prevState,
      connected:
        profRes.errorKind === "auth_invalid" ? false : prevState.connected,
      lastError: profRes.error,
    };
    return {
      state: next,
      changed: false,
      skipped: false,
      error: profRes.error,
    };
  }
  if (!profRes.notModified) {
    profiles = autoLinkProfilesToAulaChildren(
      Array.isArray(profRes.data) ? profRes.data : [],
      aulaChildren,
      prevState.profiles,
      prevState.includeAdultProfile,
    );
    if (profRes.etag) {
      nextEtags.profiles = { etag: profRes.etag, updatedAt: nowIso };
    }
  }

  const activeProfiles = profiles.filter((p) => p.enabled);
  const nextActivities: HoldsportActivity[] = [];
  const nextNotes: HoldsportNote[] = [];
  let retryAfterUntilMs: number | null = null;
  let lastSoftError: string | null = null;

  for (const profile of activeProfiles) {
    const teamsKey = `teams:${profile.profileId}`;
    const teamsRes = await fetchHoldsportTeams(
      bridge,
      profile.profileId,
      nextEtags[teamsKey]?.etag ?? null,
    );
    if (!teamsRes.ok) {
      if (teamsRes.errorKind === "service_unavailable") {
        retryAfterUntilMs = nowMs + (teamsRes.retryAfterMs ?? 60_000);
        lastSoftError = teamsRes.error;
        break;
      }
      if (teamsRes.errorKind === "team_forbidden") continue;
      lastSoftError = teamsRes.error;
      continue;
    }
    if (teamsRes.notModified) {
      nextActivities.push(
        ...prevState.activities.filter(
          (a) => a.profileId === profile.profileId,
        ),
      );
      nextNotes.push(
        ...prevState.notes.filter((n) => n.profileId === profile.profileId),
      );
      continue;
    }
    if (teamsRes.etag) {
      nextEtags[teamsKey] = { etag: teamsRes.etag, updatedAt: nowIso };
    }

    const teams = Array.isArray(teamsRes.data) ? teamsRes.data : [];
    for (const team of teams) {
      const teamId = Number(team.id);
      if (!Number.isFinite(teamId)) continue;
      const actKey = `acts:${profile.profileId}:${teamId}:${todayIso}`;
      const actRes = await fetchHoldsportTeamActivities(bridge, {
        teamId,
        profileId: profile.profileId,
        dateFromIso: todayIso,
        page: 1,
        perPage: 50,
        ifNoneMatch: nextEtags[actKey]?.etag ?? null,
      });

      if (!actRes.ok) {
        if (actRes.errorKind === "service_unavailable") {
          retryAfterUntilMs = nowMs + (actRes.retryAfterMs ?? 60_000);
          lastSoftError = actRes.error;
          break;
        }
        if (actRes.errorKind === "team_forbidden") continue;
        lastSoftError = actRes.error;
        continue;
      }
      if (actRes.notModified) {
        nextActivities.push(
          ...prevState.activities.filter(
            (a) => a.profileId === profile.profileId && a.teamId === teamId,
          ),
        );
      } else {
        if (actRes.etag) {
          nextEtags[actKey] = { etag: actRes.etag, updatedAt: nowIso };
        }
        const rawList = Array.isArray(actRes.data) ? actRes.data : [];
        for (const raw of rawList) {
          const aid = Number(raw.id);
          let rawTasks: RawHoldsportTask[] = [];
          if (Number.isFinite(aid)) {
            const tKey = `tasks:${profile.profileId}:${aid}`;
            const tRes = await fetchHoldsportActivityTasks(
              bridge,
              aid,
              profile.profileId,
              nextEtags[tKey]?.etag ?? null,
            );
            if (tRes.ok && !tRes.notModified && Array.isArray(tRes.data)) {
              rawTasks = tRes.data as RawHoldsportTask[];
              if (tRes.etag) {
                nextEtags[tKey] = { etag: tRes.etag, updatedAt: nowIso };
              }
            }
          }
          const normalized = normalizeHoldsportActivity({
            raw,
            profile,
            teamNameFallback: team.name,
            rawTasks,
          });
          if (normalized) nextActivities.push(normalized);
        }
      }

      const noteKey = `notes:${profile.profileId}:${teamId}`;
      const noteRes = await fetchHoldsportTeamNotes(
        bridge,
        teamId,
        profile.profileId,
        nextEtags[noteKey]?.etag ?? null,
      );
      if (noteRes.ok && noteRes.notModified) {
        nextNotes.push(
          ...prevState.notes.filter(
            (n) => n.profileId === profile.profileId && n.teamId === teamId,
          ),
        );
      } else if (noteRes.ok && !noteRes.notModified) {
        if (noteRes.etag) {
          nextEtags[noteKey] = { etag: noteRes.etag, updatedAt: nowIso };
        }
        const rawNotes = Array.isArray(noteRes.data) ? noteRes.data : [];
        for (const rn of rawNotes) {
          const normNote = normalizeHoldsportNote(rn, profile, teamId);
          if (normNote) nextNotes.push(normNote);
        }
      }
    }
    if (retryAfterUntilMs) break;
  }

  const nextState = sanitizeHoldsportStateForStorage({
    ...prevState,
    connected: true,
    lastSyncAt: nowIso,
    lastError: lastSoftError,
    retryAfterUntilMs,
    profiles,
    activities:
      retryAfterUntilMs && nextActivities.length === 0
        ? prevState.activities
        : nextActivities,
    notes:
      retryAfterUntilMs && nextNotes.length === 0 ? prevState.notes : nextNotes,
    etags: nextEtags,
  });
  return {
    state: nextState,
    changed: true,
    skipped: false,
    error: lastSoftError,
  };
}

function applyStatusUpdate(
  state: HoldsportState,
  activityId: string,
  action: HoldsportActionButton,
): HoldsportState {
  const nextStatus: HoldsportAttendanceStatus | null =
    action.kind === "attend"
      ? "attending"
      : action.kind === "decline"
        ? "declined"
        : action.kind === "available"
          ? "available"
          : null;
  if (!nextStatus) return { ...state, lastError: null };
  return {
    ...state,
    lastError: null,
    activities: state.activities.map((a) =>
      a.id === activityId ? { ...a, attendanceStatus: nextStatus } : a,
    ),
  };
}

/** Handles 1-tap RSVP in Demo Mode (local state) or Live Mode (direct native HTTPS). */
export async function executeHoldsportRsvp(params: {
  state: HoldsportState;
  bridge: TaskeroBridge;
  activity: HoldsportActivity;
  action: HoldsportActionButton;
}): Promise<{
  ok: boolean;
  nextState: HoldsportState;
  message: string | null;
}> {
  const { state, bridge, activity, action } = params;
  if (state.mode === "demo") {
    if (action.isPayment) {
      return {
        ok: true,
        nextState: state,
        message:
          "Demo-tilstand: Betalingsaktivitet åbnes i Holdsport i systembrowseren ved rigtigt login.",
      };
    }
    return {
      ok: true,
      nextState: applyStatusUpdate(state, activity.id, action),
      message: null,
    };
  }
  const res = await submitHoldsportRsvp(bridge, {
    activityId: activity.activityId,
    profileId: activity.profileId,
    action,
  });
  if (!res.ok) {
    return {
      ok: false,
      nextState: { ...state, lastError: res.error },
      message: res.error,
    };
  }
  return {
    ok: true,
    nextState: applyStatusUpdate(state, activity.id, action),
    message: null,
  };
}
