import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const EMIL: AulaChild = {
  id: "2001",
  userId: "u-emil",
  profileId: "p-emil",
  name: "Emil Test",
  firstName: "Emil",
  institutionName: "Birkehøj Skole",
  institutionCode: "SK01",
  className: "0.A",
  classGroupId: "grp-0a",
};

describe("Build 42 EasyIQ auth retry, empty-next-week pin & clean diagnostics", () => {
  it("retries AuthenticateAulaUser with token on 401, suppresses fallback probe warnings in diagnostics, and keeps confirmed 0142 on empty next week", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const calls: string[] = [];
    const runWith = (mode: "retry_auth" | "fallback_0128") => {
      const bridge: TaskeroBridge = {
        ...base,
        aulaHttpRequest: async (req) => {
          calls.push(`${req.url} [${req.sessionKey ?? ""}]`);
          if (req.url.includes("aulaToken.getAulaToken"))
            return {
              status: 200,
              body: JSON.stringify({
                data: `jwt-${new URL(req.url).searchParams.get("widgetId") ?? ""}`,
              }),
            };
          if (req.url.includes("/UgeplanWidget?"))
            return { status: 200, body: "ok" };
          if (req.url.includes("/Aula/AuthenticateAulaUser")) {
            const a = req.headers?.Authorization ?? "";
            const ok =
              mode === "retry_auth"
                ? a === "Bearer jwt-0142" && req.url.includes("?token=jwt-0142")
                : a === "Bearer jwt-0128";
            return ok
              ? { status: 200, body: JSON.stringify({ loginId: "eiq-ok" }) }
              : { status: 401, body: "Unauthorized" };
          }
          if (req.url.includes("/Calendar/CalendarGetWeekplanEvents"))
            return { status: 200, body: "[]" };
          if (req.url.includes("/Calendar/WeekPlan")) {
            return {
              status: 200,
              body: JSON.stringify(
                req.url.includes("2026-11-23")
                  ? { IsVisible: true, Text: "<p>Husk bog.</p>" }
                  : { IsVisible: true, Text: "" },
              ),
            };
          }
          return { status: 404, body: "" };
        },
      };
      return fetchAllProviderWeekplans({
        bridge,
        apiUrl: "https://www.aula.dk/api/v26",
        widgets: { "0142": "EasyIQ 1", "0128": "EasyIQ 2" },
        guardianUserId: "g-1",
        institutionCodes: ["SK01"],
        children: [EMIL],
        thisWeek: "2026-W48",
        nextWeek: "2026-W49",
      });
    };

    const retryRes = await runWith("retry_auth");
    expect([
      retryRes.docs.length,
      retryRes.warnings,
      retryRes.providerDiagnostics.providers.EasyIQ.warnings,
    ]).toEqual([1, [], []]);
    expect(calls.some((c) => c.includes("?token=jwt-0142"))).toBe(true);
    expect(
      calls.filter((c) => c.includes("0128") && c.includes("2026-W49")),
    ).toEqual([]);

    calls.length = 0;
    const fbRes = await runWith("fallback_0128");
    expect([
      fbRes.docs.length,
      fbRes.warnings,
      fbRes.providerDiagnostics.providers.EasyIQ.warnings,
    ]).toEqual([1, [], []]);
    expect(
      fbRes.providerDiagnostics.providers.EasyIQ.attempts.every(
        (a) => !a.route.includes("jwt-"),
      ),
    ).toBe(true);
  });
});
