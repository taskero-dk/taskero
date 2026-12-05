import { describe, expect, it } from "vitest";
import { fetchSilentInboxAndPosts } from "../src/aula/aula-inbox-api.ts";
import { fetchThreadMessagesDetail } from "../src/aula/aula-thread-detail.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { runSyncExtractionPipeline } from "../src/aula/sync-pipeline-helpers.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-04";
const FLY_OCR =
  "Trivselsgruppe 2 inviterer til JULEHYGGE for 2.a\nOnsdag d. 9. december kl. 17.15-19.00 i Bevægelsesrummet.\nAlle bedes medbringe deres egen skål og ske.\nS.U. senest d. 4/12.";

const okJson = (data: Record<string, unknown>) => ({
  status: 200,
  body: JSON.stringify({ status: { code: 0 }, data }),
});

describe("multi-message Aula thread attachment retention across reminder replies", () => {
  it("retains Nov 12 invitation flyer after a Dec 3 reminder reply 21 days later", async () => {
    const demo = buildDemoState(TODAY);
    const { bridge: base } = createFakeAulaBridge();
    const imgUrl = "https://media.aula.dk/files/julehygge-2a.jpg?sig=FRESH";
    const thPayload = {
      threads: [
        {
          id: "th-170775892",
          subject: "Juletrivselsarrangement",
          read: true,
          startedTime: "2026-11-12T06:21:20+00:00",
          creator: { fullName: "Kontaktforældre", institutionCode: "INST_2" },
          latestMessage: {
            id: "msg-reply-1",
            sendDateTime: "2026-12-03T20:18:52+00:00",
            text: {
              html: "<p>Vi mangler besked fra cirka halvdelen, om jeres børn kommer med til julehygge onsdag i næste uge.</p>",
            },
            attachments: [],
          },
          regardingChildren: [{ shortName: "Freja" }],
          recipients: [],
        },
      ],
    };
    const msgPayload = {
      messages: [
        {
          id: "msg-reply-1",
          sendDateTime: "2026-12-03T20:18:52+00:00",
          text: {
            html: "<p>Vi mangler besked fra cirka halvdelen, om jeres børn kommer med til julehygge onsdag i næste uge.</p>",
          },
          attachments: [],
        },
        {
          id: "msg-orig-1",
          sendDateTime: "2026-11-12T06:21:20+00:00",
          text: { html: "<p>Invitation 9. december.</p>" },
          attachments: [
            { id: "219302920", name: "invite.jpg", file: { url: imgUrl } },
          ],
        },
      ],
    };

    const ocrCalls: string[] = [];
    const customBridge = {
      ...base,
      aulaHttpRequest: async (req: { url: string }) => {
        if (req.url.includes("messaging.getThreads")) return okJson(thPayload);
        if (req.url.includes("messaging.getMessagesForThread"))
          return okJson(msgPayload);
        if (req.url.includes("posts.getAllPosts")) return okJson({ posts: [] });
        return base.aulaHttpRequest(req);
      },
      extractImageOrPdfText: async (req: { remoteUrl?: string }) => {
        ocrCalls.push(req.remoteUrl ?? "");
        return { ok: true, text: FLY_OCR, pages: 1, engine: "mlkit" };
      },
    };

    const synced = await syncLiveAula(demo, customBridge, TODAY);
    expect(ocrCalls).toEqual([imgUrl]);
    const th = synced.threads.find((t) => t.threadId === "th-170775892");
    expect(th?.attachments.map((a) => a.id)).toEqual(["219302920"]);
    expect(th?.attachments[0]?.ocrText).toContain("skål og ske");
    expect(
      synced.actions.some(
        (a) =>
          a.date === "2026-12-09" &&
          /skål og ske/i.test(`${a.title} ${a.quote}`),
      ),
    ).toBe(true);
  });

  it("scans >5 replies, reads rawThread.firstMessage, and keeps cached flyer OCR on Tak! replies", async () => {
    const { bridge: base } = createFakeAulaBridge();
    const firstMsgUrl = "https://media.aula.dk/files/first-msg-flyer.jpg";
    const replies = Array.from({ length: 7 }, (_, i) => ({
      id: `reply-${i}`,
      sendDateTime: `2026-12-0${Math.min(3, 1 + (i % 3))}T10:00:00Z`,
      text: { html: `<p>Tak for svar #${i}</p>` },
      attachments: [],
    }));
    const detail = await fetchThreadMessagesDetail({
      bridge: {
        ...base,
        aulaHttpRequest: async () => okJson({ messages: replies }),
      },
      apiUrl: "https://www.aula.dk/api/v25",
      threadId: "th-deep",
      subject: "Juletrivselsarrangement",
      rawThread: {
        id: "th-deep",
        subject: "Juletrivselsarrangement",
        firstMessage: {
          sendDateTime: "2026-11-12T06:21:20Z",
          text: { html: "<p>Invitation</p>" },
          attachments: [
            {
              id: "att-first-1",
              name: "first.jpg",
              file: { url: firstMsgUrl },
            },
          ],
        },
      },
      latestMessage: { sendDateTime: "2026-12-03T20:18:52Z" },
      publishedAt: "2026-12-03T20:18:52Z",
      initialBodyText: "Vi deltager gerne.",
      initialAttachments: [],
    });
    expect(detail.attachments.map((a) => a.id)).toEqual(["att-first-1"]);

    const extracted = await runSyncExtractionPipeline({
      bridge: base,
      todayIso: TODAY,
      thisWeek: "2026-W49",
      calendarActions: [],
      calendarLessons: [],
      liveManualActions: [],
      weekPlanDocs: [],
      threads: [
        {
          threadId: "th-tak",
          latestMessageId: "m-tak",
          subject: "Jul på årgangen",
          sender: "Forælder",
          publishedAt: "2026-12-03T20:18:52Z",
          childName: "Alma",
          bodyText: "Tak for info!",
          isSensitive403: false,
          unreadInAula: false,
          actionable: false,
          takeaway: "Ingen handling",
          isMenu: false,
          attachments: [
            {
              id: "att-cached-flyer",
              name: "invite.jpg",
              kind: "image",
              url: firstMsgUrl,
            },
          ],
          contentHash: "h-tak",
        },
      ],
      posts: [],
      attCache: { "att-cached-flyer": FLY_OCR },
      runChunk: async (p) => ({
        actions: [
          {
            id: "a-skal",
            source: "photo",
            date: "2026-12-09",
            deadline: "2026-12-04",
            type: "husk",
            timePlace: "17:15-19:00 · Bevægelsesrummet",
            rsvpPhone: null,
            mobilePayBox: null,
            amountDkk: null,
            url: null,
            title: "Julehygge for 2.a – medbring egen skål og ske",
            quote: FLY_OCR,
            prepLeadDays: 1,
            smsRsvpHref: null,
          },
        ],
        producedBy: "ocr",
        actionProducedBy: { "a-skal": "ocr" },
        cacheHit: false,
        cacheKey: "k1",
        engine: "heuristic",
        trace: {
          sourceId: p.sourceId ?? "",
          source: p.source,
          charsIn: p.text.length,
          truncated: false,
          cacheHit: false,
          ms: 1,
          outcome: "heuristic",
          actionCount: 1,
        },
      }),
    });
    expect(extracted.actions.some((a) => /skål og ske/i.test(a.title))).toBe(
      true,
    );
  });

  it("still drops >4-day old PDFs & prose in recurring Ugebreve digest threads", async () => {
    const demo = buildDemoState(TODAY);
    const { bridge: base } = createFakeAulaBridge();
    const thRes = await fetchSilentInboxAndPosts({
      bridge: {
        ...base,
        aulaHttpRequest: async (req) => {
          if (req.url.includes("messaging.getThreads")) {
            return okJson({
              threads: [
                {
                  id: "th-ugebreve",
                  subject: "Ugebreve 2.a",
                  read: false,
                  latestMessage: {
                    id: "msg-new",
                    sendDateTime: "2026-12-03T12:00:00Z",
                    text: { html: "<p>Uge 49 info</p>" },
                    attachments: [],
                  },
                  regardingChildren: [{ shortName: "Freja" }],
                },
              ],
            });
          }
          if (req.url.includes("messaging.getMessagesForThread")) {
            return okJson({
              messages: [
                {
                  id: "msg-new",
                  sendDateTime: "2026-12-03T12:00:00Z",
                  text: { html: "<p>Uge 49 info</p>" },
                  attachments: [],
                },
                {
                  id: "msg-old",
                  sendDateTime: "2026-11-19T12:00:00Z",
                  text: { html: "<p>Gammel uge 47 tekst</p>" },
                  attachments: [
                    {
                      id: "att-u47",
                      name: "ugebrev-47.pdf",
                      file: { url: "https://media.aula.dk/files/u47.pdf" },
                    },
                  ],
                },
              ],
            });
          }
          return req.url.includes("posts.getAllPosts")
            ? okJson({ posts: [] })
            : base.aulaHttpRequest(req);
        },
      },
      apiUrl: "https://www.aula.dk/api/v25",
      children: demo.children,
      institutionProfileIds: [],
      todayIso: TODAY,
      prevThreads: [
        {
          threadId: "th-ugebreve",
          latestMessageId: "msg-old",
          subject: "Ugebreve 2.a",
          sender: "Lærer",
          publishedAt: "2026-11-19T12:00:00Z",
          childName: "Freja",
          bodyText: "Gammel uge 47 tekst",
          isSensitive403: false,
          unreadInAula: false,
          actionable: false,
          takeaway: "Ingen handling",
          isMenu: false,
          attachments: [
            {
              id: "att-u47",
              name: "ugebrev-47.pdf",
              kind: "pdf",
              url: "https://media.aula.dk/files/u47.pdf",
            },
          ],
          contentHash: "old-h",
        },
      ],
    });
    const ugeTh = thRes.threads.find((t) => t.threadId === "th-ugebreve");
    expect(ugeTh?.attachments).toEqual([]);
    expect(ugeTh?.bodyText).toBe("Uge 49 info");
  });

  it("self-heals legacy Build 49 zero-attachment event threads once and skips repeat fetches on th2 hashes", async () => {
    const demo = buildDemoState(TODAY);
    const { bridge: base } = createFakeAulaBridge();
    const imgUrl = "https://media.aula.dk/files/julehygge-2a.jpg?sig=SELFHEAL";
    let detailCalls = 0;
    const replyMsg = {
      id: "msg-reply-1",
      sendDateTime: "2026-12-03T20:18:52+00:00",
      text: { html: "<p>Vi mangler besked om julehygge onsdag.</p>" },
      attachments: [],
    };
    const origMsg = {
      id: "msg-orig-1",
      sendDateTime: "2026-11-12T06:21:20+00:00",
      text: { html: "<p>Invitation 9. december.</p>" },
      attachments: [
        { id: "219302920", name: "invite.jpg", file: { url: imgUrl } },
      ],
    };
    const mockBridge = {
      ...base,
      aulaHttpRequest: async (req: { url: string }) => {
        if (req.url.includes("messaging.getThreads"))
          return okJson({
            threads: [
              {
                id: "th-170775892",
                subject: "Juletrivselsarrangement",
                read: true,
                latestMessage: replyMsg,
              },
            ],
          });
        if (req.url.includes("messaging.getMessagesForThread")) {
          detailCalls += 1;
          return okJson({ messages: [replyMsg, origMsg] });
        }
        return req.url.includes("posts.getAllPosts")
          ? okJson({ posts: [] })
          : base.aulaHttpRequest(req);
      },
    };
    const legacyCached = {
      threadId: "th-170775892",
      latestMessageId: "msg-reply-1",
      subject: "Juletrivselsarrangement",
      sender: "Kontaktforældre",
      publishedAt: "2026-12-03T20:18:52+00:00",
      childName: "Freja",
      debugMeta: {
        matchedChild: "Freja",
        matchReason: "id-match" as const,
        institutionCode: "INST_2",
        rawKeys: [],
        regardingChildrenRaw: [],
        recipientsRaw: [],
        sharedWithGroupsRaw: [],
      },
      bodyText: "Vi mangler besked om julehygge onsdag.",
      isSensitive403: false,
      unreadInAula: false,
      actionable: true,
      takeaway: "Meld tilbage",
      isMenu: false,
      attachments: [],
      contentHash: "legacy-b49-hash",
    };

    const first = await fetchSilentInboxAndPosts({
      bridge: mockBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      children: demo.children,
      institutionProfileIds: [],
      todayIso: TODAY,
      prevThreads: [legacyCached],
      attCache: {},
    });
    expect(detailCalls).toBe(1);
    const healed = first.threads.find((t) => t.threadId === "th-170775892");
    expect(healed?.attachments.map((a) => a.id)).toEqual(["219302920"]);
    expect(healed?.contentHash.startsWith("th2:")).toBe(true);

    detailCalls = 0;
    await fetchSilentInboxAndPosts({
      bridge: mockBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      children: demo.children,
      institutionProfileIds: [],
      todayIso: TODAY,
      prevThreads: [
        { ...legacyCached, contentHash: healed?.contentHash ?? "th2:ok" },
      ],
      attCache: {},
    });
    expect(detailCalls).toBe(0);
  });
});
