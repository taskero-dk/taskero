import { describe, expect, it } from "vitest";
import {
  loginTaskeroAccount,
  logoutTaskeroAccount,
  refreshTaskeroEntitlement,
} from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type HttpBridgeResponse,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../src/types.ts";

function createAccountMockBridge(
  responder: (req: HttpBridgeRequest) => HttpBridgeResponse,
): {
  bridge: TaskeroBridge;
  requests: HttpBridgeRequest[];
  getStored: () => TaskeroAccountState | null;
} {
  let stored: TaskeroAccountState | null = null;
  const requests: HttpBridgeRequest[] = [];
  const base = createBrowserFallbackBridge();

  const bridge: TaskeroBridge = {
    ...base,
    isAndroid: () => true,
    aulaHttpRequest: async (req) => {
      requests.push(req);
      return responder(req);
    },
    getTaskeroAccount: async () => stored,
    saveTaskeroAccount: async (account) => {
      stored = account;
    },
  };

  return { bridge, requests, getStored: () => stored };
}

describe("taskero-mobile account gate & entitlement sync", () => {
  const nowMs = Date.parse("2026-11-26T12:00:00.000Z");

  it("logs in without leaking Aula tokens, refreshes entitlement, and handles expired / 401 / offline", async () => {
    let mode: "active" | "expired" | "unauthorized" | "offline" = "active";

    const { bridge, requests, getStored } = createAccountMockBridge((req) => {
      if (req.url.endsWith("/api/auth/login")) {
        return {
          status: 200,
          body: JSON.stringify({
            ok: true,
            sessionToken: "sess-abc-123",
            entitlement: {
              active: true,
              userId: "u1",
              email: "foraelder@example.dk",
              plan: "trial_5d",
              planLabel: "5 dages gratis prøve",
              expiresAt: "2026-12-01T12:00:00.000Z",
              daysRemaining: 5,
              quotedProRataDkk: 87,
            },
          }),
        };
      }
      if (req.url.endsWith("/api/auth/entitlement")) {
        if (mode === "unauthorized") {
          return { status: 401, body: JSON.stringify({ error: "Expired" }) };
        }
        if (mode === "offline") {
          return { status: 599, body: JSON.stringify({ error: "Timeout" }) };
        }
        return {
          status: 200,
          body: JSON.stringify({
            ok: true,
            entitlement: {
              active: mode === "active",
              userId: "u1",
              email: "foraelder@example.dk",
              plan: "trial_5d",
              planLabel: "5 dages gratis prøve",
              expiresAt: "2026-12-01T12:00:00.000Z",
              daysRemaining: mode === "active" ? 5 : 0,
              quotedProRataDkk: 87,
            },
          }),
        };
      }
      return { status: 200, body: JSON.stringify({ ok: true }) };
    });

    const loggedIn = await loginTaskeroAccount(
      bridge,
      "Foraelder@Example.dk",
      "password123",
      nowMs,
    );
    expect(loggedIn.active).toBe(true);
    expect(loggedIn.email).toBe("foraelder@example.dk");
    expect(getStored()?.token).toBe("sess-abc-123");
    expect(
      requests.every(
        (r) =>
          r.url.startsWith("https://taskero.dk/api/auth/") &&
          r.attachAulaToken === false,
      ),
    ).toBe(true);

    // Offline grace before expiry stays active, and locks after expiry
    mode = "offline";
    const offlineBefore = await refreshTaskeroEntitlement(
      bridge,
      loggedIn,
      nowMs + 86_400_000,
    );
    expect(offlineBefore?.active).toBe(true);

    const offlineAfter = await refreshTaskeroEntitlement(
      bridge,
      loggedIn,
      Date.parse("2026-12-02T00:00:00.000Z"),
    );
    expect(offlineAfter?.active).toBe(false);

    // Server returning active: false locks account immediately (expiresAtMs = 0)
    mode = "expired";
    const locked = await refreshTaskeroEntitlement(bridge, loggedIn, nowMs);
    expect(locked?.active).toBe(false);
    expect(locked?.expiresAtMs).toBe(0);

    // Server returning 401 wipes stored account completely
    mode = "unauthorized";
    const wiped = await refreshTaskeroEntitlement(bridge, loggedIn, nowMs);
    expect(wiped).toBeNull();
    expect(getStored()).toBeNull();

    await logoutTaskeroAccount(bridge, loggedIn);
    expect(getStored()).toBeNull();
  });

  it("preserves Beta Founder unlimited and time-limited entitlement flags", async () => {
    let lifetime = true;
    const { bridge } = createAccountMockBridge((req) => {
      if (req.url.endsWith("/api/auth/login")) {
        return {
          status: 200,
          body: JSON.stringify({
            ok: true,
            sessionToken: "sess-bf",
            entitlement: {
              active: true,
              userId: "u-bf",
              email: "founder@example.dk",
              plan: "trial_5d",
              planLabel: "Beta Founder · Fuld adgang",
              expiresAt: lifetime
                ? "2099-12-31T23:59:59.000Z"
                : "2027-11-27T23:59:59.000Z",
              daysRemaining: lifetime ? 26000 : 365,
              quotedProRataDkk: 87,
              isBetaFounder: true,
              isLifetime: lifetime,
            },
          }),
        };
      }
      return { status: 200, body: JSON.stringify({ ok: true }) };
    });

    const unlimited = await loginTaskeroAccount(
      bridge,
      "founder@example.dk",
      "password123",
      nowMs,
    );
    expect(unlimited.active).toBe(true);
    expect(unlimited.isBetaFounder).toBe(true);
    expect(unlimited.isLifetime).toBe(true);
    expect(unlimited.planLabel).toBe("Beta Founder · Fuld adgang");

    lifetime = false;
    const limited = await loginTaskeroAccount(
      bridge,
      "founder@example.dk",
      "password123",
      nowMs,
    );
    expect(limited.active).toBe(true);
    expect(limited.isBetaFounder).toBe(true);
    expect(limited.isLifetime).toBe(false);
    expect(limited.expiresAt).toBe("2027-11-27T23:59:59.000Z");
  });
});
