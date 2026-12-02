import { describe, expect, it } from "vitest";
import { fetchSilentInboxAndPosts } from "../src/aula/aula-inbox-api.ts";
import {
  doesChildFilterMatch,
  resolveChildAttribution,
} from "../src/aula/child-attribution.ts";
import { narrowMultiChildThreadsByCohort } from "../src/aula/cohort-attribution.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { stripDemoManualActions } from "../src/aula/sync-helpers.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import { createBrowserFallbackBridge } from "../src/bridge/native-bridge.ts";
import type { AulaChild } from "../src/types.ts";

const CHILDREN: AulaChild[] = [
  {
    id: "1001",
    userId: "u-emil",
    profileId: "p-emil",
    name: "Emil Hansen",
    firstName: "Emil",
    institutionName: "Birkehøj Skole",
    institutionCode: "100",
    className: "3.B",
    classGroupId: "grp-3b",
    groupIds: ["grp-3b", "grp-sfo"],
    groupNames: ["3.B", "SFO Nord"],
  },
  {
    id: "1002",
    userId: "u-freja",
    profileId: "p-freja",
    name: "Freja Hansen",
    firstName: "Freja",
    institutionName: "Birkehøj Skole",
    institutionCode: "100",
    className: "0.A",
    classGroupId: "grp-0a",
    groupIds: ["grp-0a"],
    groupNames: ["0.A"],
  },
  {
    id: "2001",
    userId: "u-noah",
    profileId: "p-noah",
    name: "Noah Hansen",
    firstName: "Noah",
    institutionName: "Solstuen Børnehave",
    institutionCode: "200",
    className: "Rød Stue",
    classGroupId: "grp-rod",
    groupIds: ["grp-rod"],
    groupNames: ["Rød Stue"],
  },
];

describe("multi-child Aula attribution & filtering", () => {
  it("attributes a body/subject addressed to one sibling cleanly even when regardingChildren is empty", () => {
    const res = resolveChildAttribution({
      children: CHILDREN,
      regardingChildren: [],
      subjectOrTitle: "Svømmetøj på fredag",
      bodyText: "Hej familie, husk svømmetaske til Emils hold på fredag kl. 9.",
    });

    expect(res.childName).toBe("Emil");
    expect(res.debugMeta.matchReason).toBe("text-name-or-class");
    expect(doesChildFilterMatch(res.childName, "Emil")).toBe(true);
    expect(doesChildFilterMatch(res.childName, "Freja")).toBe(false);
    expect(doesChildFilterMatch(res.childName, "Noah")).toBe(false);
  });

  it("matches explicit regardingChildren fullName and profile IDs cleanly", () => {
    const byName = resolveChildAttribution({
      children: CHILDREN,
      regardingChildren: [{ fullName: "Freja Hansen" }],
      subjectOrTitle: "Forældresamtale",
      bodyText: "Husk at vælge tid i næste uge.",
    });
    expect(byName.childName).toBe("Freja");
    expect(byName.debugMeta.matchReason).toBe("meta-name");

    const byId = resolveChildAttribution({
      children: CHILDREN,
      regardingChildren: [{ profileId: "p-noah" }],
      subjectOrTitle: "Skovdag",
      bodyText: "Medbring gummistøvler.",
    });
    expect(byId.childName).toBe("Noah");
    expect(byId.debugMeta.matchReason).toBe("id-match");
  });

  it("narrows school-wide vs daycare posts by institutionCode and excludes unrelated siblings", () => {
    const daycarePost = resolveChildAttribution({
      children: CHILDREN,
      institutionCode: "200",
      institutionName: "Solstuen Børnehave",
      subjectOrTitle: "Lukket pga. pædagogisk dag",
      bodyText: "Vi holder lukket hele dagen.",
    });
    expect(daycarePost.childName).toBe("Noah");
    expect(daycarePost.debugMeta.matchReason).toBe("institution-narrowing");
    expect(doesChildFilterMatch(daycarePost.childName, "Emil")).toBe(false);
    expect(doesChildFilterMatch(daycarePost.childName, "Noah")).toBe(true);

    const schoolPost = resolveChildAttribution({
      children: CHILDREN,
      institutionCode: "100",
      institutionName: "Birkehøj Skole",
      subjectOrTitle: "Juleafslutning på skolen",
      bodyText: "Velkommen i gymnastiksalen kl. 17.",
    });
    expect(schoolPost.childName).toBe("Emil & Freja");
    expect(schoolPost.debugMeta.matchReason).toBe("institution-narrowing");
    expect(doesChildFilterMatch(schoolPost.childName, "Emil")).toBe(true);
    expect(doesChildFilterMatch(schoolPost.childName, "Freja")).toBe(true);
    expect(doesChildFilterMatch(schoolPost.childName, "Noah")).toBe(false);
  });

  it("prevents unattributed items from leaking across all 3 child tabs unless includeUnassigned is true", () => {
    expect(doesChildFilterMatch(undefined, "Emil", false)).toBe(false);
    expect(doesChildFilterMatch(undefined, "Freja", false)).toBe(false);
    expect(doesChildFilterMatch(undefined, "ALL", false)).toBe(true);
    expect(doesChildFilterMatch(undefined, "Emil", true)).toBe(true);
  });

  it("resolves thread attribution AFTER getMessagesForThread enriches recipients/body", async () => {
    const base = createBrowserFallbackBridge();
    const bridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async (req) => {
        if (req.url.includes("method=messaging.getThreads")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                threads: [
                  {
                    id: "th-emil-1",
                    read: false,
                    subject: "Husk ekstra tøj",
                    creator: { fullName: "Klasselærer" },
                    regardingChildren: [],
                    latestMessage: {
                      id: "msg-1",
                      sendDateTime: "2026-11-26T08:00:00Z",
                      text: "",
                    },
                  },
                ],
              },
            }),
          };
        }
        if (req.url.includes("method=messaging.getMessagesForThread")) {
          return {
            status: 200,
            body: JSON.stringify({
              data: {
                regardingChildren: [{ fullName: "Emil Hansen" }],
                messages: [
                  {
                    text: {
                      html: "<p>Hej, husk regntøj til i morgen til Emil.</p>",
                    },
                    attachments: [],
                  },
                ],
              },
            }),
          };
        }
        return { status: 200, body: JSON.stringify({ data: { posts: [] } }) };
      },
    };

    const res = await fetchSilentInboxAndPosts({
      bridge,
      apiUrl: "https://www.aula.dk/api/v26",
      children: CHILDREN,
      institutionProfileIds: [],
      todayIso: "2026-11-26",
    });
    expect(res.threads).toHaveLength(1);
    expect(res.threads[0]?.childName).toBe("Emil");
    expect(res.threads[0]?.debugMeta?.matchReason).toBe("meta-name");
  });

  it("narrows same-school multi-child regardingChildren by class/subject and recipient cohort", () => {
    const classNarrowed = resolveChildAttribution({
      children: CHILDREN,
      regardingChildren: [
        { profileId: "p-emil", fullName: "Emil Hansen" },
        { profileId: "p-freja", fullName: "Freja Hansen" },
      ],
      institutionCode: "100",
      subjectOrTitle: "Ugebreve 3B",
      bodyText: "Nye plancher i klassen.",
    });
    expect(classNarrowed.childName).toBe("Emil");
    expect(classNarrowed.debugMeta.matchReason).toBe("id-narrowed-subject");

    const nameNarrowed = resolveChildAttribution({
      children: CHILDREN,
      regardingChildren: [
        { profileId: "p-emil", fullName: "Emil Hansen" },
        { profileId: "p-freja", fullName: "Freja Hansen" },
      ],
      institutionCode: "100",
      subjectOrTitle: "Kontaktbog Freja",
      bodyText: "God weekend!",
    });
    expect(nameNarrowed.childName).toBe("Freja");
    expect(nameNarrowed.debugMeta.matchReason).toBe("id-narrowed-subject");

    const entries = [
      {
        thread: {
          threadId: "t-emil",
          latestMessageId: "",
          subject: "Tur i 3B",
          sender: "Lærer",
          publishedAt: "",
          childName: "Emil",
          debugMeta: {
            matchedChild: "Emil",
            matchReason: "id-match",
            institutionCode: "100",
            rawKeys: [],
            regardingChildrenRaw: [],
            recipientsRaw: [],
            sharedWithGroupsRaw: [],
          },
          bodyText: "",
          isSensitive403: false,
          unreadInAula: false,
          actionable: false,
          takeaway: "",
          isMenu: false,
          attachments: [],
          contentHash: "",
        },
        recipients: [
          { fullName: "Anders Jensen" },
          { fullName: "Birthe Jensen" },
          { fullName: "Carsten Jensen" },
        ],
      },
      {
        thread: {
          threadId: "t-freja",
          latestMessageId: "",
          subject: "Legegruppe 0A",
          sender: "Lærer",
          publishedAt: "",
          childName: "Freja",
          debugMeta: {
            matchedChild: "Freja",
            matchReason: "id-match",
            institutionCode: "100",
            rawKeys: [],
            regardingChildrenRaw: [],
            recipientsRaw: [],
            sharedWithGroupsRaw: [],
          },
          bodyText: "",
          isSensitive403: false,
          unreadInAula: false,
          actionable: false,
          takeaway: "",
          isMenu: false,
          attachments: [],
          contentHash: "",
        },
        recipients: [
          { fullName: "Dorthe Nielsen" },
          { fullName: "Erik Nielsen" },
          { fullName: "Fie Nielsen" },
          { fullName: "Gitte Nielsen" },
        ],
      },
      {
        thread: {
          threadId: "t-ambig",
          latestMessageId: "",
          subject: "Ugebrev 48",
          sender: "Lærer",
          publishedAt: "",
          childName: "Emil & Freja",
          debugMeta: {
            matchedChild: "Emil & Freja",
            matchReason: "id-match",
            institutionCode: "100",
            rawKeys: [],
            regardingChildrenRaw: [],
            recipientsRaw: [],
            sharedWithGroupsRaw: [],
          },
          bodyText: "",
          isSensitive403: false,
          unreadInAula: false,
          actionable: false,
          takeaway: "",
          isMenu: false,
          attachments: [],
          contentHash: "",
        },
        recipients: [
          { fullName: "Dorthe Nielsen" },
          { fullName: "Erik Nielsen" },
          { fullName: "Fie Nielsen" },
          { fullName: "Gitte Nielsen" },
        ],
      },
    ];
    const narrowed = narrowMultiChildThreadsByCohort(entries, CHILDREN);
    expect(narrowed.has("t-ambig")).toBe(true);
    expect(entries[2]?.thread.childName).toBe("Freja");
    expect(entries[2]?.thread.debugMeta?.matchReason).toBe(
      "id-narrowed-cohort",
    );
  });

  it("strips leaked demo manual actions and builds anonymized benchmark bundles", () => {
    const demoState = buildDemoState("2026-11-26");
    const liveChildren = CHILDREN.slice(2); // Noah only
    const cleaned = stripDemoManualActions(
      demoState.manualActions,
      liveChildren,
    );
    expect(cleaned).toHaveLength(0);

    const anonBundle = buildBenchmarkBundlePayload(
      demoState,
      "2026-11-26",
      true,
    );
    const json = JSON.stringify(anonBundle);
    expect(json).toContain("Barn A");
    expect(json).toContain("2026-12-03");
    expect(json).not.toContain("Emil");
    expect(json).not.toContain("Freja");
    expect(json).not.toContain("12345678");
    expect(json.length).toBeLessThan(108_000);
  });
});
