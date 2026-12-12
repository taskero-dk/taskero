import { describe, expect, it } from "vitest";
import {
  fetchMeebook,
  fetchMeebookWeeklyBooks,
} from "../src/aula/widget-meebook.ts";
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

describe("b58 Aula live-widget parity for Meebook 0004 & 0003", () => {
  it("zero-pads single-digit ISO week on 0004, sends content-type header, keeps title+content on non-assignments, and reads camelCase linkText", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const seenUrls: string[] = [];
    const seenHeaders: Array<Record<string, string> | undefined> = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        seenUrls.push(req.url);
        seenHeaders.push(req.headers);
        return {
          status: 200,
          body: JSON.stringify([
            {
              unilogin: "uni0123",
              weekPlan: [
                {
                  date: "mandag 4. jan.",
                  tasks: [
                    {
                      type: "comment",
                      pill: "Dansk",
                      title: "Læsning uge 1",
                      content: "Husk den røde mappe i tasken.",
                      linkText: "Åbn læseplan",
                    },
                    {
                      type: "task",
                      pill: "Matematik",
                      title: "Regneopgave",
                      content: "Side 14 i hæftet.",
                      link_text: "Gå til opgave",
                    },
                  ],
                },
              ],
            },
          ]),
        };
      },
    };

    const docs = await fetchMeebook({
      bridge,
      jwt: "jwt-0004",
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      isoWeek: "2027-W1",
      weekKey: "denne_uge",
    });

    expect(seenUrls).toHaveLength(1);
    expect(seenUrls[0]).toContain("currentWeekNumber=2027-W01");
    expect(seenUrls[0]).toContain("userProfile=guardian");
    expect(seenHeaders[0]?.["content-type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(docs).toHaveLength(1);
    expect(docs[0]?.plainText).toContain(
      "Læsning uge 1 - Husk den røde mappe i tasken. · Åbn læseplan",
    );
    expect(docs[0]?.plainText).toContain(
      "Regneopgave - Side 14 i hæftet. · Gå til opgave",
    );
  });

  it("zero-pads single-digit ISO week on 0003 and omits userProfile=guardian while keeping childFilter[] & institutionFilter[]", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const seenUrls: string[] = [];
    const seenHeaders: Array<Record<string, string> | undefined> = [];
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        seenUrls.push(req.url);
        seenHeaders.push(req.headers);
        return {
          status: 200,
          body: JSON.stringify([
            {
              unilogin: "UnI0123",
              books: [
                {
                  id: 11,
                  title: "Brøker i hverdagen",
                  category: "Matematik",
                },
              ],
            },
          ]),
        };
      },
    };

    const docs = await fetchMeebookWeeklyBooks({
      bridge,
      jwt: "jwt-0003",
      guardianUserId: "guard-1",
      institutionCodes: ["NS01"],
      children: [SCHOOL_KID],
      isoWeek: "2027-W2",
      weekKey: "naeste_uge",
    });

    expect(seenUrls).toHaveLength(1);
    expect(seenUrls[0]).toContain("relatedweeklybook/all");
    expect(seenUrls[0]).toContain("currentWeekNumber=2027-W02");
    expect(seenUrls[0]).not.toContain("userProfile=");
    expect(seenUrls[0]).toContain("childFilter[]=UnI0123");
    expect(seenUrls[0]).toContain("institutionFilter[]=NS01");
    expect(seenHeaders[0]?.["content-type"]).toBe(
      "application/x-www-form-urlencoded",
    );
    expect(docs).toHaveLength(1);
    expect(docs[0]?.plainText).toContain("Ugens forløb · Matematik");
    expect(docs[0]?.plainText).toContain("Brøker i hverdagen");
  });
});
