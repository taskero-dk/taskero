import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const SCHOOL_KID: AulaChild = {
  id: "101",
  userId: "UnI0123",
  profileId: "p-101",
  name: "Signe Jensen",
  firstName: "Signe",
  institutionName: "Nordskolen",
  institutionCode: "NS01",
  className: "2A",
  classGroupId: "grp-2a",
};

const DAYCARE_KID: AulaChild = {
  id: "102",
  userId: "",
  profileId: "p-102",
  name: "Lillebror Jensen",
  firstName: "Lillebror",
  institutionName: "Solstrålen",
  institutionCode: "BH02",
  className: null,
  classGroupId: null,
};

function makeJwt(expOffsetSec: number): string {
  const b64 = (obj: Record<string, unknown>) =>
    Buffer.from(JSON.stringify(obj), "utf8").toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${b64({ alg: "HS256" })}.${b64({ sub: "guard-1", exp: now + expOffsetSec })}.sig`;
}

describe("Build 57 Meebook (0004 + 0003) matching, JWT expiry retry & diagnostics", () => {
  it("matches case-insensitive unilogin even without name, omits empty childFilter[], and converts literal newlines", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const seenUrls: string[] = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: makeJwt(3600) }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          seenUrls.push(req.url);
          return {
            status: 200,
            body: JSON.stringify([
              {
                name: "",
                unilogin: "uni0123",
                weekPlan: [
                  {
                    date: "torsdag 10. dec.",
                    tasks: [
                      {
                        type: "comment",
                        pill: "Dansk",
                        content: "Læs s. 12\\nHusk biblioteksbøger",
                      },
                    ],
                  },
                ],
              },
            ]),
          };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0004": "Ugeplan forældre" },
      guardianUserId: "guard-1",
      institutionCodes: ["NS01", "BH02"],
      children: [SCHOOL_KID, DAYCARE_KID],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(seenUrls[0]).toContain("childFilter[]=UnI0123");
    expect(seenUrls[0]).not.toMatch(/childFilter\[\]=(?:&|$)/);
    expect(res.providers).toContain("Meebook");
    expect(res.docs.length).toBe(2);
    expect(res.docs[0]?.plainText).toContain("Læs s. 12\nHusk biblioteksbøger");
  });

  it("refreshes and retries once when Meebook returns HTTP 200 JWT-Token expired object, reusing fresh JWT on nextWeek", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const initialJwt = makeJwt(300);
    const freshJwt = makeJwt(3600);
    let meebookCalls = 0;
    let refreshedSession = false;
    const authHeaders: string[] = [];

    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=profiles.getProfilesByLogin")) {
          if (req.forceRefreshAulaToken) refreshedSession = true;
          return {
            status: 200,
            body: JSON.stringify({ data: { profiles: [] } }),
          };
        }
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: refreshedSession ? freshJwt : initialJwt,
            }),
          };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          meebookCalls += 1;
          authHeaders.push(req.headers?.authorization ?? "");
          if (req.headers?.authorization === `Bearer ${initialJwt}`) {
            return {
              status: 200,
              body: JSON.stringify({
                message: "JWT-Token expired, please renew.",
              }),
            };
          }
          return {
            status: 200,
            body: JSON.stringify([
              {
                unilogin: "uni0123",
                weekPlan: [
                  {
                    date: "torsdag 10. dec.",
                    tasks: [{ type: "task", pill: "Mat", content: "Side 4" }],
                  },
                ],
              },
            ]),
          };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0004": "Ugeplan forældre" },
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(meebookCalls).toBe(3);
    expect(authHeaders).toEqual([
      `Bearer ${initialJwt}`,
      `Bearer ${freshJwt}`,
      `Bearer ${freshJwt}`,
    ]);
    expect(res.docs).toHaveLength(2);
    expect(res.providers).toContain("Meebook");
  });

  it("emits strictly PII-free reason tag on HTTP 200 activation exceptionMessage", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const secretChild = "HEMMELIGT_BARN_NAVN";
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: makeJwt(600) }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          return {
            status: 200,
            body: JSON.stringify({
              exceptionMessage: `Du skal åbne Meebook første gang i Aula for ${secretChild}`,
            }),
          };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0004": "Ugeplan forældre" },
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(res.docs).toEqual([]);
    expect(
      res.warnings.some((w) => w.includes("reason=first_time_activation")),
    ).toBe(true);
    expect(res.warnings.every((w) => !w.includes(secretChild))).toBe(true);
  });

  it("falls back to widget 0003 (relatedweeklybook/all) when 0004 returns empty weekPlan, and records both widgetIds", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const calls: string[] = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        calls.push(req.url);
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: makeJwt(3600) }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          return {
            status: 200,
            body: JSON.stringify([
              {
                name: "Signe Jensen",
                unilogin: "UnI0123",
                weekPlan: [{ date: "torsdag 10. dec.", tasks: [] }],
              },
            ]),
          };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweeklybook/all")) {
          return {
            status: 200,
            body: JSON.stringify([
              {
                name: "Signe Jensen",
                unilogin: "UnI0123",
                books: [
                  {
                    id: 7,
                    title: "Julens fortællinger",
                    category: "Dansk",
                    description: "Husk læsebog fredag d. 11/12.",
                  },
                ],
              },
            ]),
          };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: {
        "0004": "Ugeplan forældre",
        "0003": "Ugens forløb - Meebook Forældre",
      },
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(calls.some((u) => u.includes("relatedweeklybook/all"))).toBe(true);
    expect(res.docs).toHaveLength(2);
    expect(res.docs[0]?.plainText).toContain("Ugens forløb · Dansk");
    expect(res.docs[0]?.plainText).toContain("Julens fortællinger");
    expect(res.providerDiagnostics.providers.Meebook.widgetIds).toEqual([
      "0004",
      "0003",
    ]);
    expect(
      res.warnings.some((w) =>
        w.includes(
          "Meebook: tom ugeplan (w=denne_uge, persons=1, unmatched=0, days=1, tasks=0, pKeys=name+|unilogin+|weekPlan+, dKeys=date+|tasks)",
        ),
      ),
    ).toBe(true);
  });

  it("emits PII-free pKeys/dKeys on tom ugeplan without leaking custom field values", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: makeJwt(3600) }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          return {
            status: 200,
            body: JSON.stringify([
              {
                unilogin: "UnI0123",
                weekNote: "Hemmeligt Barn Navn",
                weekPlan: [
                  {
                    date: "torsdag 10. dec.",
                    tasks: [],
                    dayComment: "Privat dagsnote",
                  },
                ],
              },
            ]),
          };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweeklybook/all")) {
          return { status: 200, body: "[]" };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0004": "Ugeplan forældre" },
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    const w = res.warnings.find((x) => x.includes("Meebook: tom ugeplan"));
    expect(w).toContain("pKeys=unilogin+|weekNote+|weekPlan+");
    expect(w).toContain("dKeys=date+|dayComment+|tasks");
    expect(w).not.toMatch(/Hemmeligt|Barn|Navn|Privat|dagsnote/);
  });

  it("skips widget 0003 request when 0004 already returns plans for every child", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const calls: string[] = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        calls.push(req.url);
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: makeJwt(3600) }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          return {
            status: 200,
            body: JSON.stringify([
              {
                unilogin: "UnI0123",
                weekPlan: [
                  {
                    date: "torsdag 10. dec.",
                    tasks: [{ type: "task", pill: "Dansk", content: "Side 3" }],
                  },
                ],
              },
            ]),
          };
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: {
        "0004": "Ugeplan forældre",
        "0003": "Ugens forløb - Meebook Forældre",
      },
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(res.docs).toHaveLength(2);
    expect(calls.some((u) => u.includes("relatedweeklybook/all"))).toBe(false);
    expect(calls.some((u) => u.includes("widgetId=0003"))).toBe(false);
  });
});
