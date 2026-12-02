import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { submitBenchmarkBundleReport } from "../src/auth/beta-feedback-api.ts";
import {
  refreshTaskeroEntitlement,
  TASKERO_API_BASE,
} from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../src/types.ts";

describe("taskero-mobile weekly school pioneer feedback", () => {
  const nowMs = Date.parse("2026-11-27T12:00:00.000Z");

  it("persists schoolPioneer status on entitlement refresh and submits anonymized weekly feedback to production first", async () => {
    const requests: HttpBridgeRequest[] = [];
    let stored: TaskeroAccountState | null = {
      token: "sess-pioneer-1",
      email: "pioner@eksempel.dk",
      plan: "trial_5d",
      planLabel: "Skole-pioner · Gratis skoleår",
      expiresAt: "2027-07-31T23:59:59.000Z",
      expiresAtMs: Date.parse("2027-07-31T23:59:59.000Z"),
      quotedProRataDkk: 87,
      active: true,
      checkedAtMs: nowMs - 120_000,
    };

    const base = createBrowserFallbackBridge();
    const bridge: TaskeroBridge = {
      ...base,
      isAndroid: () => true,
      getTaskeroAccount: async () => stored,
      saveTaskeroAccount: async (next) => {
        stored = next;
      },
      aulaHttpRequest: async (req) => {
        requests.push(req);
        if (req.url === `${TASKERO_API_BASE}/api/auth/entitlement`) {
          return {
            status: 200,
            body: JSON.stringify({
              ok: true,
              entitlement: {
                active: true,
                userId: "u-pioner",
                email: "pioner@eksempel.dk",
                plan: "trial_5d",
                planLabel: "Skole-pioner · Gratis skoleår",
                expiresAt: "2027-07-31T23:59:59.000Z",
                daysRemaining: 246,
                quotedProRataDkk: 87,
                isBetaFounder: true,
                isLifetime: false,
                schoolPioneer: {
                  schoolCode: "101003",
                  schoolName: "Nyboder Skole",
                  status: "active",
                  compliance: "due",
                  claimedAt: "2026-11-19T12:00:00.000Z",
                  expiresAt: "2027-07-31T23:59:59.000Z",
                  lastFullFeedbackAt: null,
                  nextFeedbackDueAt: "2026-11-26T12:00:00.000Z",
                  fullFeedbackCount: 0,
                  daysUntilDue: 0,
                  daysOverdue: 1,
                },
              },
            }),
          };
        }
        if (req.url === `${TASKERO_API_BASE}/api/beta-feedback`) {
          return {
            status: 201,
            body: JSON.stringify({
              ok: true,
              reportId: "rep1234567890abcdef1234",
              fullFeedbackCounted: true,
              schoolPioneer: {
                schoolCode: "101003",
                schoolName: "Nyboder Skole",
                status: "active",
                compliance: "on_track",
                claimedAt: "2026-11-19T12:00:00.000Z",
                expiresAt: "2027-07-31T23:59:59.000Z",
                lastFullFeedbackAt: "2026-11-27T12:00:00.000Z",
                nextFeedbackDueAt: "2026-12-04T12:00:00.000Z",
                fullFeedbackCount: 1,
                daysUntilDue: 7,
                daysOverdue: 0,
              },
            }),
          };
        }
        return { status: 404, body: "{}" };
      },
    };

    const refreshed = await refreshTaskeroEntitlement(bridge, stored, nowMs);
    expect(refreshed?.schoolPioneer?.schoolCode).toBe("101003");
    expect(refreshed?.schoolPioneer?.compliance).toBe("due");
    expect(stored?.schoolPioneer?.daysOverdue).toBe(1);

    const state = buildDemoState("2026-11-27");
    if (state.threads[0]) {
      state.threads[0].bodyText =
        "Husk at kontakte Emil på 12 34 56 78 inden fredag.";
    }
    const res = await submitBenchmarkBundleReport({
      bridge,
      token: refreshed?.token ?? "",
      state,
      todayIso: "2026-11-27",
      anonymize: true,
      reasonCode: "weekly_pioneer_feedback",
      note: "Ugeplan manglede torsdag",
    });

    expect(res.ok).toBe(true);
    expect(res.schoolPioneer?.compliance).toBe("on_track");
    expect(res.schoolPioneer?.fullFeedbackCount).toBe(1);

    const fbReq = requests.find((r) => r.url.endsWith("/api/beta-feedback"));
    expect(fbReq?.url).toBe(`${TASKERO_API_BASE}/api/beta-feedback`);
    expect(fbReq?.attachAulaToken).toBe(false);
    expect(fbReq?.body).toContain('"reasonCode":"weekly_pioneer_feedback"');
    expect(fbReq?.body).toContain("Ugeplan manglede torsdag");
    expect(fbReq?.body).not.toContain("12 34 56 78");
    expect(fbReq?.body).not.toContain('"Emil"');
  });
});
