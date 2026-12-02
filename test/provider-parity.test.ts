import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import type {
  HttpBridgeRequest,
  TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const EMIL: AulaChild = {
  id: "101",
  userId: "u-emil",
  profileId: "p-emil",
  name: "Emil Test",
  firstName: "Emil",
  institutionName: "Nordskolen",
  institutionCode: "NS01",
  className: "2A",
  classGroupId: "grp-2a",
};

const KARLA: AulaChild = {
  id: "102",
  userId: "u-karla",
  profileId: "p-karla",
  name: "Karla Test",
  firstName: "Karla",
  institutionName: "Nordskolen",
  institutionCode: "NS01",
  className: "5A",
  classGroupId: "grp-5a",
};

describe("Cross-school entity & provider parity", () => {
  it("parses Systematic Momo (0062) person-grouped team, assignment & course reminders with Copenhagen dates", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const seenReqs: HttpBridgeRequest[] = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        seenReqs.push(req);
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return {
            status: 200,
            body: JSON.stringify({ data: "Bearer momo-jwt" }),
          };
        }
        if (req.url.includes("systematic-momo.dk/api/aula/reminders/v1")) {
          return {
            status: 200,
            body: JSON.stringify([
              {
                userName: "Karla Test",
                userId: "u-karla",
                teamReminders: [
                  {
                    dueDate: "2026-11-30T23:00:00Z",
                    subjectName: "Dansk",
                    reminderText: "Husk biblioteksbøger med i tasken.",
                  },
                ],
                assignmentReminders: [
                  {
                    dueDate: "2026-12-03T10:00:00Z",
                    courseSubjects: ["Matematik"],
                    assignmentText: "Månedsopgave geometri",
                  },
                ],
                courseReminders: [
                  {
                    dueDate: "2026-12-02T10:00:00Z",
                    subjectName: "Billedkunst",
                    reminderText: "Medbring rengjort konservesglas.",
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
      widgets: { "0062": "Huskelisten" },
      guardianUserId: "guardian-1",
      institutionCodes: ["NS01"],
      children: [EMIL, KARLA],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });

    const momoReq = seenReqs.find((r) => r.url.includes("systematic-momo.dk"));
    expect(momoReq?.headers?.["Aula-Authorization"]).toBe("Bearer momo-jwt");
    expect(momoReq?.headers?.Origin).toBe("https://www.aula.dk");
    expect(res.providers).toContain("Huskelisten");
    const doc = res.docs.find((d) => d.childId === "102");
    expect(doc?.plainText).toContain("2026-12-01 · Dansk");
    expect(doc?.plainText).toContain("Månedsopgave geometri");
    expect(doc?.plainText).toContain("afleveres senest 3/12");
    expect(doc?.plainText).toContain("konservesglas");
  });

  it("fetches Meebook (0004) with array query filters, x-version header, and assignment titles", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const seenUrls: string[] = [];
    const seenHeaders: Array<Record<string, string> | undefined> = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: "mb-jwt" }) };
        }
        if (req.url.includes("app.meebook.com/aulaapi/relatedweekplan/all")) {
          seenUrls.push(req.url);
          seenHeaders.push(req.headers);
          return {
            status: 200,
            body: JSON.stringify([
              {
                name: "Emil Test",
                weekPlan: [
                  {
                    date: "torsdag 3. dec.",
                    tasks: [
                      {
                        type: "assignment",
                        pill: "Ingen fag tilknyttet",
                        title: "Aflevering: Boganmeldelse senest 3/12",
                        content: "",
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
      widgets: { "0004": "Meebook" },
      guardianUserId: "guardian-1",
      institutionCodes: ["NS01"],
      children: [EMIL],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });

    expect(seenUrls[0]).toContain("childFilter[]=u-emil");
    expect(seenUrls[0]).toContain("institutionFilter[]=NS01");
    expect(seenHeaders[0]?.["x-version"]).toBe("1.0");
    expect(seenHeaders[0]?.sessionuuid).toBe("guardian-1");
    expect(res.docs[0]?.plainText).toContain("Aflevering: Boganmeldelse");
    expect(res.docs[0]?.plainText).not.toContain("Ingen fag tilknyttet");
  });

  it("enriches Min Uddannelse (0030) assignments via redirect SSO without leaking Authorization on hop 1", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const targetUrl = "https://www.minuddannelse.net/Node/minuge/554433";
    const encoded = Buffer.from(encodeURIComponent(targetUrl), "utf8").toString(
      "base64",
    );
    const redirectUrl = `https://api.minuddannelse.net/aula/redirect/${encoded}`;
    const muRequests: HttpBridgeRequest[] = [];
    let ssoAuthed = false;

    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: "mu-jwt" }) };
        }
        if (req.url.includes("api.minuddannelse.net/aula/opgaveliste")) {
          return {
            status: 200,
            body: JSON.stringify({
              opgaver: [
                {
                  id: "ABC-123",
                  kuvertnavn: "Emil Test",
                  title: "Matematikprojekt",
                  ugedag: "Torsdag",
                  opgaveType: "Aflevering",
                  afleveringsdato: "2026-12-03",
                  erFaerdig: false,
                  hold: [{ fagNavn: "Matematik" }],
                  url: redirectUrl,
                },
              ],
            }),
          };
        }
        if (req.url.includes("minuddannelse.net")) {
          muRequests.push(req);
          if (req.url.startsWith(redirectUrl)) {
            return {
              status: 302,
              body: "",
              headers: { location: "https://www.minuddannelse.net/sso/done" },
            };
          }
          if (req.url.includes("/sso/done")) {
            ssoAuthed = true;
            return { status: 200, body: "ok" };
          }
          if (
            req.url.includes("/api/forloebsafvikling/opgaver/getOpgaveliste")
          ) {
            if (!ssoAuthed) return { status: 401, body: "Unauthorized" };
            return {
              status: 200,
              body: JSON.stringify({
                opgaver: [
                  {
                    id: "abc123",
                    indholdsType: "text",
                    indhold: JSON.stringify({
                      text: "<p>Husk passer og vinkelmåler til timen.</p>",
                    }),
                  },
                ],
              }),
            };
          }
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0030": "MU Opgaver" },
      guardianUserId: "guardian-1",
      institutionCodes: ["NS01"],
      children: [EMIL],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });

    const redirectHop0 = muRequests.find((r) => r.url.startsWith(redirectUrl));
    const redirectHop1 = muRequests.find((r) => r.url.includes("/sso/done"));
    expect(redirectHop0?.headers?.Authorization).toBe("Bearer mu-jwt");
    expect(redirectHop1?.headers?.Authorization).toBeUndefined();
    expect(res.docs[0]?.plainText).toContain("Husk passer og vinkelmåler");
    expect(res.docs[0]?.plainText).toContain("Afleveres senest 3/12");
  });

  it("handles Docendo UTC->Copenhagen + single-child fallback and EasyIQ omitted IsVisible", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=aulaToken.getAulaToken")) {
          return { status: 200, body: JSON.stringify({ data: "tok-1" }) };
        }
        if (req.url.includes("app.docendo.dk/aula/v2/weekplan")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                weekPlans: [
                  {
                    name: "Hold B",
                    events: [
                      {
                        title: "Idræt",
                        startTime: "2026-12-03T07:00:00",
                        notesForStudents: "Husk idrætstøj",
                      },
                    ],
                  },
                ],
              },
            }),
          };
        }
        if (
          req.url.includes(
            "skoleportal.easyiqcloud.dk/Aula/AuthenticateAulaUser",
          )
        ) {
          return { status: 200, body: JSON.stringify({ loginId: "42" }) };
        }
        if (req.url.includes("skoleportal.easyiqcloud.dk/Calendar/WeekPlan")) {
          return {
            status: 200,
            body: JSON.stringify({ Text: "<p>Husk skovtur fredag 4/12.</p>" }),
          };
        }
        if (
          req.url.includes(
            "skoleportal.easyiqcloud.dk/Calendar/CalendarGetWeekplanEvents",
          )
        ) {
          return { status: 200, body: JSON.stringify([]) };
        }
        return { status: 200, body: "{}" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0057": "Docendo", "0001": "EasyIQ" },
      guardianUserId: "guardian-1",
      institutionCodes: ["NS01"],
      children: [EMIL],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });

    const docendo = res.docs.find((d) => d.provider === "Docendo");
    expect(docendo?.plainText).toContain("2026-12-03 kl. 08:00");
    expect(docendo?.plainText).toContain("Husk idrætstøj");
    const easy = res.docs.find((d) => d.provider === "EasyIQ");
    expect(easy?.plainText).toContain("Husk skovtur fredag 4/12.");
  });
});
