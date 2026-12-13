import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { submitBenchmarkBundleReport } from "../src/auth/beta-feedback-api.ts";
import { TASKERO_API_BASE } from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";

describe("taskero-mobile anonymized benchmark bundle feedback (2C)", () => {
  it("submits PII-scrubbed snapshot anonymously without Bearer token and with Bearer token when signed in", async () => {
    const requests: HttpBridgeRequest[] = [];
    const base = createBrowserFallbackBridge();
    const bridge: TaskeroBridge = {
      ...base,
      isAndroid: () => true,
      aulaHttpRequest: async (req) => {
        requests.push(req);
        if (req.url === `${TASKERO_API_BASE}/api/beta-feedback`) {
          return {
            status: 201,
            body: JSON.stringify({
              ok: true,
              reportId: "rep1234567890abcdef1234",
            }),
          };
        }
        return { status: 404, body: "{}" };
      },
    };

    const state = buildDemoState("2026-11-27");
    if (state.threads[0]) {
      state.threads[0].bodyText =
        "Husk at kontakte Emil på 12 34 56 78 inden fredag.";
    }

    const anonRes = await submitBenchmarkBundleReport({
      bridge,
      token: null,
      state,
      todayIso: "2026-11-27",
      anonymize: true,
      note: "Ugeplan manglede torsdag",
    });

    expect(anonRes.ok).toBe(true);
    expect(anonRes.reportId).toBe("rep1234567890abcdef1234");
    const anonReq = requests[0];
    expect(anonReq?.url).toBe(`${TASKERO_API_BASE}/api/beta-feedback`);
    expect(anonReq?.attachAulaToken).toBe(false);
    expect(anonReq?.headers?.Authorization).toBeUndefined();
    expect(anonReq?.headers?.["X-Taskero-Device-Hash"]).toMatch(
      /^[a-f0-9]{64}$/,
    );
    const anonBody = JSON.parse(anonReq?.body ?? "{}") as {
      reasonCode?: string;
      deviceHash?: string;
    };
    expect(anonBody.reasonCode).toBe("benchmark_capture");
    expect(anonBody.deviceHash).toBe(
      anonReq?.headers?.["X-Taskero-Device-Hash"],
    );
    expect(anonReq?.body).toContain("Ugeplan manglede torsdag");
    expect(anonReq?.body).not.toContain("12 34 56 78");
    expect(anonReq?.body).not.toContain('"Emil"');

    const authRes = await submitBenchmarkBundleReport({
      bridge,
      token: "sess-optional-1",
      state,
      todayIso: "2026-11-27",
      anonymize: true,
    });
    expect(authRes.ok).toBe(true);
    const authReq = requests[1];
    expect(authReq?.headers?.Authorization).toBe("Bearer sess-optional-1");
    expect(authReq?.headers?.["X-Taskero-Device-Hash"]).toBeUndefined();
  });
});
