import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { appendSkoleportalSections } from "../src/aula/easyiq-parser.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { fetchEasyIqForChild } from "../src/aula/widget-easyiq-docendo.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-26";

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

describe("P2.4 quiet EasyIQ 401/404 fallback logs & P1.5 providerDiagnostics", () => {
  it("suppresses expected EasyIQ auth 401 when legacy 200 succeeds in direct and sync calls", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const legacyFallbackBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("skoleportal.easyiqcloud.dk/UgeplanWidget?")) {
          return { status: 200, body: "ok" };
        }
        if (
          req.url.includes(
            "skoleportal.easyiqcloud.dk/Aula/AuthenticateAulaUser",
          )
        ) {
          return { status: 401, body: "Unauthorized" };
        }
        if (req.url.includes("api.easyiqcloud.dk/api/aula/weekplaninfo")) {
          return {
            status: 200,
            body: JSON.stringify({
              Events: [
                {
                  start: "2026-11-27T08:00:00",
                  title: "Skovtur",
                  description: "Husk gummistøvler fredag 27/11.",
                },
              ],
            }),
          };
        }
        return base.aulaHttpRequest(req);
      },
    };

    const directWarnings: string[] = [];
    const doc = await fetchEasyIqForChild({
      bridge: legacyFallbackBridge,
      jwt: "jwt-1",
      guardianUserId: "guardian-1",
      institutionCodes: ["SK01"],
      children: [EMIL],
      child: EMIL,
      isoWeek: "2026-W48",
      weekKey: "denne_uge",
      onWarning: (w) => directWarnings.push(w),
    });
    expect(doc?.plainText).toContain("Husk gummistøvler");
    expect(directWarnings).toEqual([]);

    const synced = await syncLiveAula(
      buildDemoState(TODAY),
      legacyFallbackBridge,
      TODAY,
    );
    expect(synced.ugeplaner.some((u) => u.provider === "EasyIQ")).toBe(true);
    expect(
      synced.diagnostics.logLines.some((l) =>
        l.includes("EasyIQ: auth HTTP 401"),
      ),
    ).toBe(false);

    const easyDiag = synced.diagnostics.providerDiagnostics?.providers.EasyIQ;
    expect(easyDiag?.configured).toBe(true);
    expect(easyDiag?.widgetIds).toEqual(["0001"]);
    expect(easyDiag?.succeeded).toBe(true);
    expect(
      easyDiag?.attempts.some(
        (a) =>
          a.route.includes("AuthenticateAulaUser") && a.status === 401 && !a.ok,
      ),
    ).toBe(true);
    expect(
      easyDiag?.attempts.some(
        (a) => a.route.includes("weekplaninfo") && a.status === 200 && a.ok,
      ),
    ).toBe(true);
  });

  it("suppresses expected EasyIQ events/legacy HTTP 404 when skoleportal succeeds, even if next week returns 401+404", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const partialProbeBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: "secret-jwt" }) };
        }
        if (req.url.includes("skoleportal.easyiqcloud.dk/UgeplanWidget?")) {
          return { status: 200, body: "ok" };
        }
        if (
          req.url.includes(
            "skoleportal.easyiqcloud.dk/Aula/AuthenticateAulaUser",
          )
        ) {
          return req.sessionKey?.includes("2026-W48")
            ? { status: 200, body: JSON.stringify({ loginId: "eiq-1" }) }
            : { status: 401, body: "" };
        }
        if (req.url.includes("/Calendar/CalendarGetWeekplanEvents")) {
          return { status: 404, body: "" };
        }
        if (req.url.includes("/Calendar/WeekPlan")) {
          return {
            status: 200,
            body: JSON.stringify({
              IsVisible: true,
              Text: "<p>Husk drikkedunk fredag 27/11.</p>",
            }),
          };
        }
        if (req.url.includes("api.easyiqcloud.dk/api/aula/weekplaninfo")) {
          return { status: 404, body: "" };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge: partialProbeBridge,
      apiUrl: "https://www.aula.dk/api/v26",
      widgets: { "0001": "EasyIQ" },
      guardianUserId: "guardian-1",
      institutionCodes: ["SK01"],
      children: [EMIL],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });

    expect(res.docs).toHaveLength(1);
    expect(res.warnings).toEqual([]);
    const easyDiag = res.providerDiagnostics.providers.EasyIQ;
    expect(easyDiag.attempts.some((a) => a.status === 404)).toBe(true);
    expect(easyDiag.attempts.some((a) => a.status === 200)).toBe(true);
    expect(
      easyDiag.attempts.every((a) => !a.route.includes("secret-jwt")),
    ).toBe(true);
  });

  it("still logs EasyIQ 401/404 when ALL EasyIQ routes fail, and records all 5 providers in providerDiagnostics", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const allProvidersBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: "jwt-all" }) };
        }
        if (req.url.includes("skoleportal.easyiqcloud.dk/UgeplanWidget?")) {
          return { status: 200, body: "ok" };
        }
        if (
          req.url.includes(
            "skoleportal.easyiqcloud.dk/Aula/AuthenticateAulaUser",
          )
        ) {
          return { status: 401, body: "" };
        }
        if (req.url.includes("api.easyiqcloud.dk/api/aula/weekplaninfo")) {
          return { status: 404, body: "" };
        }
        if (req.url.includes("api.minuddannelse.net/aula/ugebrev")) {
          return { status: 200, body: JSON.stringify({ personer: [] }) };
        }
        if (req.url.includes("api.minuddannelse.net/aula/opgaveliste")) {
          return { status: 200, body: JSON.stringify({ opgaver: [] }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan")) {
          return { status: 200, body: JSON.stringify([]) };
        }
        if (req.url.includes("app.docendo.dk/aula/v2/weekplan")) {
          return {
            status: 200,
            body: JSON.stringify({ data: { weekPlans: [] } }),
          };
        }
        if (req.url.includes("systematic-momo.dk/api/aula/reminders/v1")) {
          return { status: 200, body: JSON.stringify([]) };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge: allProvidersBridge,
      apiUrl: "https://www.aula.dk/api/v26",
      widgets: {
        "0001": "EasyIQ",
        "0029": "MinUddannelse",
        "0004": "Meebook",
        "0057": "Docendo",
        "0062": "Huskelisten",
      },
      guardianUserId: "guardian-1",
      institutionCodes: ["SK01"],
      children: [EMIL],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });

    expect(res.warnings).toContain("EasyIQ: auth HTTP 401");
    expect(res.warnings).toContain("EasyIQ: legacy HTTP 404");
    expect(res.warnings).toContain("EasyIQ: 0 ugeplaner returneret");

    expect(res.providerDiagnostics.discoveredWidgets.map((w) => w.id)).toEqual([
      "0001",
      "0029",
      "0004",
      "0057",
      "0062",
    ]);
    for (const pName of [
      "EasyIQ",
      "MinUddannelse",
      "Meebook",
      "Docendo",
      "Momo",
    ] as const) {
      const entry = res.providerDiagnostics.providers[pName];
      expect(entry.configured).toBe(true);
      expect(entry.attempts.length).toBeGreaterThan(0);
    }
    expect(res.providerDiagnostics.providers.EasyIQ.succeeded).toBe(false);
    expect(res.providerDiagnostics.providers.MinUddannelse.succeeded).toBe(
      true,
    );
    expect(res.providerDiagnostics.providers.Meebook.succeeded).toBe(true);
    expect(res.providerDiagnostics.providers.Docendo.succeeded).toBe(true);
    expect(res.providerDiagnostics.providers.Momo.succeeded).toBe(true);
  });

  it("drops blank EasyIQ placeholder rows instead of emitting empty YYYY-MM-DD · Ugeplan lines", async () => {
    const sections: Array<{ heading: string; body: string }> = [];
    const blankRows = Array.from({ length: 16 }, (_, idx) => ({
      StartTime: `2026-12-0${(idx % 5) + 1}T08:00:00`,
      Title:
        idx % 4 === 0
          ? ""
          : idx % 4 === 1
            ? "Ugeplan"
            : idx % 4 === 2
              ? "<p>&nbsp;</p>"
              : null,
      Description:
        idx % 3 === 0 ? "" : idx % 3 === 1 ? "<p><br/></p>" : "\u200b",
    }));
    appendSkoleportalSections(
      sections,
      "{}",
      JSON.stringify([
        ...blankRows,
        {
          StartTime: "2026-12-03T08:00:00",
          IsVisible: false,
          Title: "Skjult post",
          Description: "Skal ikke med",
        },
        {
          StartTime: "2026-12-04T08:00:00",
          Title: "",
          Description: "Husk gummistøvler til skovtur.",
        },
        {
          StartTime: "2026-12-02T09:00:00",
          Title: "Svømning",
          Description: "",
        },
      ]),
    );
    expect(sections).toEqual([
      {
        heading: "2026-12-04 · Ugeplan",
        body: "Husk gummistøvler til skovtur.",
      },
      { heading: "2026-12-02 · Svømning", body: "" },
    ]);

    const { bridge: base } = createFakeAulaBridge();
    const blankHeavyBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("CalendarGetWeekplanEvents")) {
          return {
            status: 200,
            body: JSON.stringify([
              ...blankRows,
              {
                StartTime: "2026-12-04T08:00:00",
                Description: "Husk drikkedunk fredag.",
              },
            ]),
          };
        }
        if (req.url.includes("/Calendar/WeekPlan")) {
          return { status: 200, body: "{}" };
        }
        return base.aulaHttpRequest(req);
      },
    };
    const doc = await fetchEasyIqForChild({
      bridge: blankHeavyBridge,
      jwt: "jwt-1",
      guardianUserId: "guardian-1",
      institutionCodes: ["SK01"],
      children: [EMIL],
      child: EMIL,
      isoWeek: "2026-W49",
      weekKey: "naeste_uge",
    });
    expect(doc?.sections).toHaveLength(1);
    expect(doc?.plainText).toBe(
      "2026-12-04 · Ugeplan\nHusk drikkedunk fredag.",
    );
  });
});
