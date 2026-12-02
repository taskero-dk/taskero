import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { fetchEasyIqForChild } from "../src/aula/widget-easyiq-docendo.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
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

describe("EasyIQ redirect cookies, sanitized warnings & weekplan fallback", () => {
  it("captures EasyIQ hop-0 redirect cookie with followRedirects:false and blocks non-easyiq redirects", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const scopedCookies = new Map<string, string>();
    const seenReqs: HttpBridgeRequest[] = [];

    const redirectBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        seenReqs.push(req);
        if (req.url.includes("skoleportal.easyiqcloud.dk/UgeplanWidget?")) {
          expect(req.followRedirects).toBe(false);
          if (req.followRedirects === false && req.sessionKey) {
            scopedCookies.set(req.sessionKey, "eiq_sid=cookie-ok");
          }
          return {
            status: 302,
            body: "",
            headers: {
              Location:
                "https://skoleportal.easyiqcloud.dk/UgeplanWidget/Ready",
            },
          };
        }
        if (
          req.url === "https://skoleportal.easyiqcloud.dk/UgeplanWidget/Ready"
        ) {
          return { status: 200, body: "ok" };
        }
        if (req.url.includes("/Aula/AuthenticateAulaUser")) {
          if (
            !req.sessionKey ||
            scopedCookies.get(req.sessionKey) !== "eiq_sid=cookie-ok"
          ) {
            return { status: 401, body: "Missing cookie" };
          }
          return { status: 200, body: JSON.stringify({ loginId: "eiq-9" }) };
        }
        return base.aulaHttpRequest(req);
      },
    };

    const warnings: string[] = [];
    const doc = await fetchEasyIqForChild({
      bridge: redirectBridge,
      jwt: "jwt-1",
      guardianUserId: "guardian-1",
      institutionCodes: ["SK01"],
      children: [EMIL],
      child: EMIL,
      isoWeek: "2026-W48",
      weekKey: "denne_uge",
      onWarning: (w) => warnings.push(w),
    });

    expect(doc?.plainText).toContain("Juleklippedag fredag 27/11");
    expect(warnings).toEqual([]);
    const hop0 = seenReqs.find((r) => r.url.includes("/UgeplanWidget?"));
    const hop1 = seenReqs.find((r) => r.url.endsWith("/UgeplanWidget/Ready"));
    expect(hop0?.followRedirects).toBe(false);
    expect(hop1?.sessionKey).toBe(hop0?.sessionKey);

    const evilUrls: string[] = [];
    const evilBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        evilUrls.push(req.url);
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: "jwt-1" }) };
        }
        if (req.url.includes("/UgeplanWidget?")) {
          return {
            status: 302,
            body: "",
            headers: { location: "https://evil.example.com/phish" },
          };
        }
        if (req.url.includes("/Aula/AuthenticateAulaUser")) {
          return { status: 403, body: "" };
        }
        return { status: 404, body: "" };
      },
    };
    const evilRes = await fetchAllProviderWeekplans({
      bridge: evilBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0001": "EasyIQ" },
      guardianUserId: "guardian-1",
      institutionCodes: ["SK01"],
      children: [EMIL],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });
    expect(evilUrls.some((u) => u.includes("evil.example.com"))).toBe(false);
    expect(evilRes.warnings).toContain("EasyIQ: widget-redirect blokeret");
    expect(evilRes.warnings).toContain("EasyIQ: auth HTTP 403");
    expect(
      evilRes.warnings.every((w) => !/Emil|Birkehøj|SK01|jwt-1/i.test(w)),
    ).toBe(true);
  });

  it("preserves thisWeek/nextWeek ugeplaner & providers on transient widget outage and logs dynamic channel count", async () => {
    const { bridge } = createFakeAulaBridge();
    const initial = buildDemoState(TODAY);
    const liveOk = await syncLiveAula(initial, bridge, TODAY);
    expect(liveOk.ugeplaner.length).toBeGreaterThan(0);
    expect(liveOk.diagnostics.providers).toEqual(["EasyIQ", "Docendo"]);
    expect(
      liveOk.diagnostics.logLines.some((l) =>
        l.includes("4 kanaler synkroniseret"),
      ),
    ).toBe(true);

    const firstDoc = liveOk.ugeplaner[0];
    if (!firstDoc) throw new Error("Expected at least one ugeplan doc");
    const withExpiredWeek = {
      ...liveOk,
      ugeplaner: [
        ...liveOk.ugeplaner,
        {
          ...firstDoc,
          id: "EasyIQ:2001:old",
          isoWeek: "2026-W46",
        },
      ],
    };

    const outageBridge: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("/Aula/AuthenticateAulaUser")) {
          return { status: 500, body: "Upstream error" };
        }
        if (req.url.includes("api.easyiqcloud.dk/api/aula/weekplaninfo")) {
          return { status: 502, body: "Bad Gateway" };
        }
        if (req.url.includes("app.docendo.dk/aula/v2/weekplan")) {
          return { status: 503, body: "Unavailable" };
        }
        return bridge.aulaHttpRequest(req);
      },
    };

    const recovered = await syncLiveAula(withExpiredWeek, outageBridge, TODAY);
    expect(recovered.ugeplaner).toHaveLength(liveOk.ugeplaner.length);
    expect(recovered.ugeplaner.some((d) => d.isoWeek === "2026-W46")).toBe(
      false,
    );
    expect(recovered.diagnostics.providers).toEqual(["EasyIQ", "Docendo"]);
    expect(
      recovered.diagnostics.logLines.some((l) =>
        l.includes(
          "Ugeplaner fejlede midlertidigt — bevarer seneste ugeplaner",
        ),
      ),
    ).toBe(true);
    const newLogs = recovered.diagnostics.logLines.slice(
      0,
      recovered.diagnostics.logLines.length -
        liveOk.diagnostics.logLines.length,
    );
    expect(newLogs.some((l) => l.includes("EasyIQ: auth HTTP 500"))).toBe(true);
    expect(newLogs.some((l) => l.includes("Docendo: weekplan HTTP 503"))).toBe(
      true,
    );
    expect(newLogs.every((l) => !/Emil|Freja|Birkehøj|SK01/i.test(l))).toBe(
      true,
    );

    const noWidgetsBridge: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=profiles.getProfileContext")) {
          return {
            status: 200,
            body: JSON.stringify({
              status: { code: 0, message: "OK" },
              data: {
                userId: "guardian-1",
                pageConfiguration: { widgetConfigurations: [] },
                institutions: [],
              },
            }),
          };
        }
        return bridge.aulaHttpRequest(req);
      },
    };
    const threeChan = await syncLiveAula(initial, noWidgetsBridge, TODAY);
    expect(threeChan.diagnostics.channels).toHaveLength(3);
    expect(
      threeChan.diagnostics.logLines.some((l) =>
        l.includes("3 kanaler synkroniseret"),
      ),
    ).toBe(true);
  });
});
