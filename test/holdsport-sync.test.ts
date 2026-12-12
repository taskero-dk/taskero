import { describe, expect, it, vi } from "vitest";
import type {
  HoldsportRequestParams,
  HoldsportRequestResult,
  TaskeroBridge,
} from "../src/bridge/bridge-types.ts";
import { createBrowserFallbackBridge } from "../src/bridge/browser-fallback-bridge.ts";
import {
  HOLDSPORT_BG_MIN_INTERVAL_MS,
  shouldSkipHoldsportBackgroundSync,
  syncHoldsportNow,
} from "../src/holdsport/holdsport-sync.ts";
import {
  EMPTY_HOLDSPORT_STATE,
  type HoldsportState,
} from "../src/holdsport/holdsport-types.ts";
import type { AulaChild } from "../src/types.ts";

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

const AULA_CHILDREN: AulaChild[] = [
  {
    id: "c1",
    userId: "u1",
    profileId: "p1",
    name: "Freja Hansen",
    firstName: "Freja",
    institutionName: "Birkehøj Skole",
    institutionCode: "123",
    className: "2.B",
    classGroupId: "g1",
  },
];

describe("holdsport-sync ETag cache, 503 backoff & Aula independence", () => {
  it("syncs profiles, teams, activities, tasks, and notes, then preserves cache on 304", async () => {
    const bridge = makeBridge((req) => {
      if (req.path === "/v1/profiles") {
        if (req.ifNoneMatch === '"p-etag"') {
          return {
            status: 304,
            body: "",
            etag: '"p-etag"',
            retryAfter: null,
            wwwAuthenticate: null,
            error: null,
          };
        }
        return {
          status: 200,
          etag: '"p-etag"',
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
          body: JSON.stringify([
            { id: 10, firstname: "Mads", lastname: "Hansen", primary: true },
            { id: 20, firstname: "Freja", lastname: "Hansen", email: false },
          ]),
        };
      }
      if (req.path === "/v1/teams") {
        if (req.ifNoneMatch === '"t-etag"') {
          return {
            status: 304,
            body: "",
            etag: '"t-etag"',
            retryAfter: null,
            wwwAuthenticate: null,
            error: null,
          };
        }
        return {
          status: 200,
          etag: '"t-etag"',
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
          body: JSON.stringify([
            { id: 500, name: "26/27 U10 Piger", club: "true" },
          ]),
        };
      }
      if (req.path.startsWith("/v1/teams/500/activities")) {
        return {
          status: 200,
          etag: '"a-etag"',
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
          body: JSON.stringify([
            {
              id: 700,
              team_id: 500,
              team_name: "26/27 U10 Piger",
              name: "Kamp mod Lyngby",
              starttime: "2026-12-13T10:00:00Z",
              endtime: "",
              pickup_time: "10:15 / 11:00",
              place: "Bane 2",
              comment: "Husk benskinner og drikkedunk",
              user_status: 4,
              actions: [
                {
                  action_method: "POST",
                  action_path: "/v1/activities/700/activities_users",
                  joined_status: 1,
                  picked: 1,
                },
              ],
            },
          ]),
        };
      }
      if (req.path === "/v1/activities/700/tasks") {
        return {
          status: 200,
          etag: '"tk-etag"',
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
          body: JSON.stringify([
            { id: 1, title: "Kage til holdet", assigned_user_id: 20 },
          ]),
        };
      }
      if (req.path === "/v1/teams/500/notes") {
        return {
          status: 200,
          etag: '"n-etag"',
          retryAfter: null,
          wwwAuthenticate: null,
          error: null,
          body: JSON.stringify([
            {
              id: 9,
              title: "Stævneinfo",
              body: "<p>Husk <b>benskinner</b> fredag d. 18/12.</p><script>alert(1)</script>",
            },
          ]),
        };
      }
      return {
        status: 404,
        body: "",
        etag: null,
        retryAfter: null,
        wwwAuthenticate: null,
        error: "not found",
      };
    });

    const initial: HoldsportState = {
      ...EMPTY_HOLDSPORT_STATE,
      mode: "live",
      connected: true,
    };
    const first = await syncHoldsportNow({
      prevState: initial,
      bridge,
      aulaChildren: AULA_CHILDREN,
      todayIso: "2026-12-11",
      nowMs: Date.parse("2026-12-11T10:00:00Z"),
    });
    expect(first.error).toBeNull();
    expect(first.state.profiles).toHaveLength(2);
    expect(first.state.profiles[0]?.enabled).toBe(false);
    expect(first.state.profiles[1]?.linkedChildName).toBe("Freja");
    expect(first.state.activities).toHaveLength(1);
    expect(first.state.activities[0]?.tasks[0]?.assignedToProfile).toBe(true);
    expect(first.state.notes[0]?.cleanText).not.toContain("<script>");

    // Background throttle respects 15-minute minimum interval
    expect(
      shouldSkipHoldsportBackgroundSync(
        first.state,
        Date.parse("2026-12-11T10:05:00Z"),
      ),
    ).toBe(true);
    expect(
      shouldSkipHoldsportBackgroundSync(
        first.state,
        Date.parse("2026-12-11T10:00:00Z") + HOLDSPORT_BG_MIN_INTERVAL_MS + 1,
      ),
    ).toBe(false);

    // Second sync returns 304 on profiles & teams and keeps cached activities intact
    const second = await syncHoldsportNow({
      prevState: first.state,
      bridge,
      aulaChildren: AULA_CHILDREN,
      todayIso: "2026-12-11",
      nowMs: Date.parse("2026-12-11T10:20:00Z"),
    });
    expect(second.state.activities).toHaveLength(1);
    expect(second.state.notes).toHaveLength(1);
  });

  it("respects HTTP 503 Retry-After backoff and skips calls during cooldown", async () => {
    const bridge = makeBridge(() => ({
      status: 503,
      body: "Service Unavailable",
      etag: null,
      retryAfter: "180",
      wwwAuthenticate: null,
      error: null,
    }));
    const now = Date.parse("2026-12-11T12:00:00Z");
    const res = await syncHoldsportNow({
      prevState: { ...EMPTY_HOLDSPORT_STATE, mode: "live", connected: true },
      bridge,
      aulaChildren: AULA_CHILDREN,
      todayIso: "2026-12-11",
      nowMs: now,
    });
    expect(res.state.retryAfterUntilMs).toBe(now + 180_000);

    const skipped = await syncHoldsportNow({
      prevState: res.state,
      bridge,
      aulaChildren: AULA_CHILDREN,
      todayIso: "2026-12-11",
      nowMs: now + 30_000,
    });
    expect(skipped.skipped).toBe(true);
  });
});
