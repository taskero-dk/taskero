import { describe, expect, it, vi } from "vitest";
import type {
  HoldsportRequestParams,
  HoldsportRequestResult,
  TaskeroBridge,
} from "../src/bridge/bridge-types.ts";
import { createBrowserFallbackBridge } from "../src/bridge/browser-fallback-bridge.ts";
import {
  buildRsvpPayload,
  fetchHoldsportProfiles,
  fetchHoldsportTeams,
  hasPositionalActivityUsers,
  mapNumericAttendanceStatus,
  normalizeHoldsportActions,
  normalizeHoldsportApiPath,
  normalizeHoldsportClubFlag,
  normalizeHoldsportEmail,
  normalizeHoldsportEndtime,
  parseRetryAfterMs,
  submitHoldsportRsvp,
} from "../src/holdsport/holdsport-client.ts";

function makeBridge(
  handler: (req: HoldsportRequestParams) => HoldsportRequestResult,
): TaskeroBridge {
  return {
    ...createBrowserFallbackBridge(),
    holdsportHasCredentials: vi.fn(async () => ({ hasCredentials: true })),
    holdsportSaveCredentials: vi.fn(async () => ({
      ok: true,
      status: 200,
      error: null,
    })),
    holdsportClearCredentials: vi.fn(async () => ({ ok: true })),
    holdsportRequest: vi.fn(async (req) => handler(req)),
    holdsportOpenPaymentUrl: vi.fn(async () => ({ ok: true, error: null })),
  };
}

describe("holdsport-client quirks & error handling", () => {
  it("normalizes all documented x-holdsport-quirk fields", () => {
    expect(normalizeHoldsportEndtime("")).toBeNull();
    expect(normalizeHoldsportEndtime("   ")).toBeNull();
    expect(normalizeHoldsportEndtime("2026-12-12T17:30:00Z")).toBe(
      "2026-12-12T17:30:00Z",
    );

    expect(normalizeHoldsportClubFlag("true")).toBe(true);
    expect(normalizeHoldsportClubFlag("false")).toBe(false);
    expect(normalizeHoldsportClubFlag(true)).toBe(true);
    expect(normalizeHoldsportClubFlag(null)).toBe(false);

    expect(normalizeHoldsportEmail(false)).toBeNull();
    expect(normalizeHoldsportEmail("invalid")).toBeNull();
    expect(normalizeHoldsportEmail("parent@example.dk")).toBe(
      "parent@example.dk",
    );

    expect(mapNumericAttendanceStatus(0)).toBe("unknown");
    expect(mapNumericAttendanceStatus(1)).toBe("attending");
    expect(mapNumericAttendanceStatus(2)).toBe("declined");
    expect(mapNumericAttendanceStatus(3)).toBe("available");
    expect(mapNumericAttendanceStatus(4)).toBe("picked_unanswered");

    expect(
      hasPositionalActivityUsers([
        { id: 1, name: "A" },
        { id: 2, name: "B" },
        { id: 3, name: "C" },
      ]),
    ).toBe(true);
    expect(
      hasPositionalActivityUsers([
        { id: 48210, name: "A" },
        { id: 48299, name: "B" },
      ]),
    ).toBe(false);
  });

  it("blocks non-holdsport external API paths and strips payment action_path", () => {
    expect(normalizeHoldsportApiPath("/v1/profiles")).toBe("/v1/profiles");
    expect(
      normalizeHoldsportApiPath("https://api.holdsport.dk/v1/teams/42"),
    ).toBe("/v1/teams/42");
    expect(
      normalizeHoldsportApiPath("https://evil.example/v1/profiles"),
    ).toBeNull();

    const btns = normalizeHoldsportActions([
      {
        name: "Betal",
        action_method: "GET",
        action_path:
          "https://www.holdsport.dk/login?token=secret-one-time-token",
      },
      {
        name: "Kan ikke",
        action_method: "POST",
        action_path: "/v1/activities/55/activities_users",
        joined_status: 2,
        picked: 0,
      },
    ]);
    expect(btns).toHaveLength(2);
    expect(btns[0]?.isPayment).toBe(true);
    expect(btns[0]?.path).toBe("");
    expect(btns[1]?.kind).toBe("decline");
    expect(btns[1]?.path).toBe("/v1/activities/55/activities_users");
  });

  it("handles HTTP 304 Not Modified without JSON parse error", async () => {
    const bridge = makeBridge(() => ({
      status: 304,
      body: "",
      etag: '"etag-v2"',
      retryAfter: null,
      wwwAuthenticate: null,
      error: null,
    }));
    const res = await fetchHoldsportProfiles(bridge, '"etag-v1"');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.notModified).toBe(true);
      expect(res.status).toBe(304);
      expect(res.etag).toBe('"etag-v2"');
    }
  });

  it("distinguishes 401 Basic auth failure from 401 empty-body team permission error", async () => {
    const invalidAuthBridge = makeBridge(() => ({
      status: 401,
      body: "HTTP Basic: Access denied.",
      etag: null,
      retryAfter: null,
      wwwAuthenticate: 'Basic realm="Application"',
      error: null,
    }));
    const r1 = await fetchHoldsportProfiles(invalidAuthBridge);
    expect(r1.ok).toBe(false);
    if (!r1.ok) expect(r1.errorKind).toBe("auth_invalid");

    const forbiddenTeamBridge = makeBridge(() => ({
      status: 401,
      body: "{}",
      etag: null,
      retryAfter: null,
      wwwAuthenticate: null,
      error: null,
    }));
    const r2 = await fetchHoldsportTeams(forbiddenTeamBridge, "100");
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(r2.errorKind).toBe("team_forbidden");
  });

  it("parses Retry-After seconds and HTTP-date for 503 responses", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    expect(parseRetryAfterMs("120", now)).toBe(120_000);
    expect(parseRetryAfterMs("Fri, 11 Dec 2026 12:05:00 GMT", now)).toBe(
      300_000,
    );
    expect(parseRetryAfterMs(null, now)).toBeNull();
  });

  it("builds RSVP payload without `name`, retries after 422 re-fetch, and routes payment via native browser", async () => {
    const payload = buildRsvpPayload(1, 1);
    expect(payload).toEqual({
      activities_user: { joined_status: 1, picked: 1 },
    });
    expect("name" in payload.activities_user).toBe(false);

    let postCalls = 0;
    const bridge = makeBridge((req) => {
      if (req.method === "POST" && postCalls === 0) {
        postCalls += 1;
        return {
          status: 422,
          body: '{"error":"stale"}',
          etag: null,
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
        };
      }
      if (req.method === "GET" && req.path === "/v1/activities/77") {
        return {
          status: 200,
          body: JSON.stringify({
            id: 77,
            actions: [
              {
                action_method: "PUT",
                action_path: "/v1/activities/77/activities_users/888",
                joined_status: 1,
                picked: 1,
              },
            ],
          }),
          etag: null,
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
        };
      }
      return {
        status: 200,
        body: '{"ok":true}',
        etag: null,
        retryAfter: null,
        wwwAuthenticate: null,
        error: null,
      };
    });

    const rsvp = await submitHoldsportRsvp(bridge, {
      activityId: 77,
      profileId: "202",
      action: {
        kind: "attend",
        label: "Tilmeld",
        method: "POST",
        path: "/v1/activities/77/activities_users",
        joinedStatus: 1,
        picked: 1,
        isPayment: false,
      },
    });
    expect(rsvp.ok).toBe(true);

    const pay = await submitHoldsportRsvp(bridge, {
      activityId: 77,
      profileId: "202",
      action: {
        kind: "pay",
        label: "Betal i Holdsport",
        method: "GET",
        path: "",
        joinedStatus: null,
        picked: null,
        isPayment: true,
      },
    });
    expect(pay.ok).toBe(true);
    expect(bridge.holdsportOpenPaymentUrl).toHaveBeenCalledWith({
      activityId: 77,
      profileId: "202",
    });
  });
});
