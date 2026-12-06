import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  APP_VERSION,
  APP_VERSION_CODE,
  buildActionReportTarget,
  buildPostReportTarget,
  buildSyncSnapshotTarget,
  buildThreadReportTarget,
  buildUgeplanReportTarget,
  submitBenchmarkBundleReport,
  submitBetaFeedback,
  submitQuickActionFlag,
} from "../src/auth/beta-feedback-api.ts";
import { TASKERO_API_BASE } from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("beta-feedback host policy (taskero.dk only, zero workers.dev fallback)", () => {
  it("removes TASKERO_BETA_PREVIEW_BASE and any workers.dev host from beta-feedback-api.ts while keeping exports", () => {
    const src = readFileSync(
      join(MOBILE_ROOT, "src/auth/beta-feedback-api.ts"),
      "utf8",
    );
    expect(src).not.toContain("workers.dev");
    expect(src).not.toContain("TASKERO_BETA_PREVIEW_BASE");
    expect(APP_VERSION).toBe("0.3.14-beta");
    expect(APP_VERSION_CODE).toBe(54);
    expect(typeof submitBetaFeedback).toBe("function");
    expect(typeof buildSyncSnapshotTarget).toBe("function");
    expect(typeof buildActionReportTarget).toBe("function");
    expect(typeof buildThreadReportTarget).toBe("function");
    expect(typeof buildPostReportTarget).toBe("function");
    expect(typeof buildUgeplanReportTarget).toBe("function");
    expect(typeof submitQuickActionFlag).toBe("function");
    expect(typeof submitBenchmarkBundleReport).toBe("function");
  });

  it("posts strictly once to https://taskero.dk on native bridge errors without falling back to workers.dev", async () => {
    const base = createBrowserFallbackBridge();
    for (const status of [400, 404, 413, 500, 503, 0]) {
      const requests: HttpBridgeRequest[] = [];
      const bridge: TaskeroBridge = {
        ...base,
        isAndroid: () => true,
        aulaHttpRequest: async (req) => {
          requests.push(req);
          return {
            status,
            body:
              status === 413
                ? JSON.stringify({ error: "Payload too large" })
                : "",
          };
        },
      };

      const res = await submitBetaFeedback(bridge, "tok-1", {
        appVersion: APP_VERSION,
        itemKind: "action",
        reasonCode: "noise",
        assignedChild: "Barn A",
        expectedChild: null,
        note: null,
        payload: { test: true },
      });

      expect(res.ok).toBe(false);
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe(`${TASKERO_API_BASE}/api/beta-feedback`);
      expect(requests[0]?.attachAulaToken).toBe(false);
      expect(requests.some((r) => r.url.includes("workers.dev"))).toBe(false);
    }
  });

  it("posts strictly once in browser fetch path and supports an explicit baseUrl override", async () => {
    const bridge = createBrowserFallbackBridge();
    const fetchCalls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        fetchCalls.push(url);
        if (url.startsWith(TASKERO_API_BASE)) {
          return new Response("upstream failure", { status: 502 });
        }
        return new Response(
          JSON.stringify({ ok: true, reportId: "rep-custom" }),
          {
            status: 201,
          },
        );
      }),
    );

    const failed = await submitBetaFeedback(bridge, "tok-web", {
      appVersion: APP_VERSION,
      itemKind: "post",
      reasonCode: "wrong_date",
      assignedChild: null,
      expectedChild: null,
      note: null,
      payload: {},
    });
    expect(failed.ok).toBe(false);
    expect(fetchCalls).toEqual([`${TASKERO_API_BASE}/api/beta-feedback`]);

    const okRes = await submitBetaFeedback(
      bridge,
      "tok-web",
      {
        appVersion: APP_VERSION,
        itemKind: "post",
        reasonCode: "other",
        assignedChild: null,
        expectedChild: null,
        note: null,
        payload: {},
      },
      "https://staging.taskero.example/",
    );
    expect(okRes).toEqual({ ok: true, reportId: "rep-custom" });
    expect(fetchCalls).toEqual([
      `${TASKERO_API_BASE}/api/beta-feedback`,
      "https://staging.taskero.example/api/beta-feedback",
    ]);
    expect(fetchCalls.some((u) => u.includes("workers.dev"))).toBe(false);
  });

  it("routes submitQuickActionFlag and submitBenchmarkBundleReport exclusively to taskero.dk", async () => {
    const state = buildDemoState("2026-11-26");
    const action = state.actions[0];
    if (!action) throw new Error("Missing demo action");

    const requests: HttpBridgeRequest[] = [];
    const base = createBrowserFallbackBridge();
    const bridge: TaskeroBridge = {
      ...base,
      isAndroid: () => true,
      aulaHttpRequest: async (req) => {
        requests.push(req);
        return { status: 500, body: "" };
      },
    };

    const flagRes = await submitQuickActionFlag({
      bridge,
      token: "tok-flag",
      state,
      action,
      reasonCode: "noise",
    });
    const bundleRes = await submitBenchmarkBundleReport({
      bridge,
      token: "tok-bundle",
      state,
      todayIso: "2026-11-26",
      anonymize: true,
    });

    expect(flagRes.ok).toBe(false);
    expect(bundleRes.ok).toBe(false);
    expect(requests).toHaveLength(2);
    for (const req of requests) {
      expect(req.url).toBe("https://taskero.dk/api/beta-feedback");
      expect(req.attachAulaToken).toBe(false);
      expect(req.url).not.toContain("workers.dev");
    }
  });
});
