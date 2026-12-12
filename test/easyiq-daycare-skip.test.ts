import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import { buildCalendarSlimEvents } from "../src/aula/calendar-events-model.ts";
import { isMetadataDaycareChild } from "../src/aula/daycare-mode.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const okJson = (d: unknown) => ({ status: 200, body: JSON.stringify(d) });

const DAYCARE_CHILD: AulaChild = {
  id: "101",
  userId: "u-daycare-1",
  profileId: "p-101",
  name: "Maja Test",
  firstName: "Maja",
  institutionName: "Solstrålen Børnehave",
  institutionCode: "DC01",
  className: "Rød stue",
  classGroupId: "g-stue",
  groupNames: ["Rød stue", "Børnehaven"],
};

const SCHOOL_B: AulaChild = {
  id: "201",
  userId: "u-school-1",
  profileId: "p-201",
  name: "Emil Test",
  firstName: "Emil",
  institutionName: "Birkehøj Skole",
  institutionCode: "SC01",
  className: "2.A",
  classGroupId: "g-2a",
  groupNames: ["2.A", "SFO"],
};

const SCHOOL_C: AulaChild = {
  id: "202",
  userId: "u-school-2",
  profileId: "p-202",
  name: "Freja Test",
  firstName: "Freja",
  institutionName: "Birkehøj Skole",
  institutionCode: "SC01",
  className: "5.B",
  classGroupId: "g-5b",
  groupNames: ["5.B"],
};

describe("EasyIQ daycare skip & birthday dedupe polish", () => {
  it("classifies daycare vs børnehaveklasse/landsbyordning metadata accurately", () => {
    expect(isMetadataDaycareChild(DAYCARE_CHILD)).toBe(true);
    expect(isMetadataDaycareChild(SCHOOL_B)).toBe(false);
    expect(
      isMetadataDaycareChild({
        ...SCHOOL_B,
        institutionName: "Birkehøj Skole",
        className: "0.A",
        groupNames: ["Børnehaveklasse", "0.A"],
      }),
    ).toBe(false);
    expect(
      isMetadataDaycareChild({
        ...SCHOOL_B,
        institutionName: "Landsby Skole & Børnehus",
        className: "1.B",
        groupNames: ["1.B"],
      }),
    ).toBe(false);
  });

  it("skips EasyIQ probes for daycare children when widgetInstitutions is absent while keeping Momo open", async () => {
    const authChildren: string[] = [];
    const momoChildren: string[] = [];
    const bridge: TaskeroBridge = {
      ...createFakeAulaBridge().bridge,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("aulaToken.getAulaToken")) {
          const w = new URL(req.url).searchParams.get("widgetId") ?? "";
          return okJson({ data: `jwt-${w}` });
        }
        if (req.url.includes("/UgeplanWidget?")) {
          return { status: 200, body: "ok" };
        }
        if (req.url.includes("/AuthenticateAulaUser")) {
          const cid = req.headers?.["X-Child"] ?? "";
          authChildren.push(cid);
          if (cid === DAYCARE_CHILD.userId) return { status: 401, body: "" };
          return okJson({ loginId: `eiq-${cid}` });
        }
        if (req.url.includes("/Calendar/WeekPlan")) {
          return okJson({ IsVisible: true, Text: "<p>Husk drikkedunk.</p>" });
        }
        if (req.url.includes("/Calendar/CalendarGetWeekplanEvents")) {
          return okJson([]);
        }
        if (req.url.includes("systematic-momo.dk/api/aula/reminders/v1")) {
          momoChildren.push(req.headers?.["X-Child"] ?? "all");
          return okJson([]);
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: {
        "0142": "EasyIQ",
        "0128": "EasyIQ Opgaver",
        "0062": "Huskelisten",
      },
      guardianUserId: "g-1",
      institutionCodes: ["DC01", "SC01"],
      children: [DAYCARE_CHILD, SCHOOL_B, SCHOOL_C],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(authChildren).not.toContain(DAYCARE_CHILD.userId);
    expect(authChildren).toContain(SCHOOL_B.userId);
    expect(authChildren).toContain(SCHOOL_C.userId);
    expect(
      res.providerDiagnostics.providers.EasyIQ.attempts.some(
        (a) => a.status === 401 || a.status === 404,
      ),
    ).toBe(false);
    expect(res.docs.length).toBeGreaterThanOrEqual(4);
    expect(momoChildren.length).toBeGreaterThan(0);
  });

  it("skips both 0142 and 0128 for a second child at a generic non-EasyIQ institution after 401+404", async () => {
    const genericA: AulaChild = {
      ...DAYCARE_CHILD,
      id: "301",
      userId: "u-gen-a",
      firstName: "Liva",
      institutionName: "Troldehuset",
      institutionCode: "GEN1",
      className: null,
      groupNames: ["Blå"],
    };
    const genericB: AulaChild = {
      ...genericA,
      id: "302",
      userId: "u-gen-b",
      firstName: "Oscar",
    };
    const authSeen: Array<{ wid: string; cid: string }> = [];
    const bridge: TaskeroBridge = {
      ...createFakeAulaBridge().bridge,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("aulaToken.getAulaToken")) {
          const w = new URL(req.url).searchParams.get("widgetId") ?? "";
          return okJson({ data: `jwt-${w}` });
        }
        if (req.url.includes("/UgeplanWidget?")) {
          return { status: 200, body: "ok" };
        }
        if (req.url.includes("/AuthenticateAulaUser")) {
          const wid = (req.headers?.Authorization ?? "").replace(
            "Bearer jwt-",
            "",
          );
          const cid = req.headers?.["X-Child"] ?? "";
          authSeen.push({ wid, cid });
          if (cid.startsWith("u-gen-")) return { status: 401, body: "" };
          return okJson({ loginId: `eiq-${cid}` });
        }
        if (req.url.includes("/Calendar/WeekPlan")) {
          return okJson({ IsVisible: true, Text: "<p>Ugebrev.</p>" });
        }
        if (req.url.includes("/Calendar/CalendarGetWeekplanEvents")) {
          return okJson([]);
        }
        return { status: 404, body: "" };
      },
    };

    const res = await fetchAllProviderWeekplans({
      bridge,
      apiUrl: "https://www.aula.dk/api/v25",
      widgets: { "0142": "EasyIQ", "0128": "EasyIQ Opgaver" },
      guardianUserId: "g-1",
      institutionCodes: ["GEN1", "SC01"],
      children: [genericA, genericB, SCHOOL_B],
      thisWeek: "2026-W50",
      nextWeek: "2026-W51",
    });

    expect(authSeen.some((a) => a.cid === genericB.userId)).toBe(false);
    expect(res.docs.some((d) => d.childId === SCHOOL_B.id)).toBe(true);
  });

  it("dedupes possessive and quote-named photo birthday actions against ClassmateBirthday in Calendar", () => {
    const action: ExtractedAction = {
      id: "photo-freja",
      child: "Freja",
      source: "photo",
      date: "2026-12-19",
      deadline: null,
      type: "foedselsdag",
      title: "Børnefødselsdag",
      timePlace: "kl. 10-13",
      rsvpPhone: null,
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      quote: "Kære piger, Albertes fødselsdag holdes d. 19/12.",
      prepLeadDays: 1,
      smsRsvpHref: null,
    };
    const events = buildCalendarSlimEvents({
      actions: [action],
      birthdays: [
        {
          profileId: "p-alb",
          name: "Alberte Holm",
          childName: "Freja",
          nextDateIso: "2026-12-19",
          daysUntil: 8,
          turningAge: 9,
        },
      ],
    });
    expect(events).toHaveLength(1);
    expect(events[0]?.id).toBe("act:photo-freja");
  });
});
