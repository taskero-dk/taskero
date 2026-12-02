import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import {
  isAllDayCalendarEvent,
  parseCalendarEventsAndMeetings,
} from "../src/aula/aula-calendar-parser.ts";
import {
  normalizeTimetableLessons,
  OFF_DAY_TITLE_RE,
} from "../src/aula/aula-skema-normalizer.ts";
import { toCopenhagenTime } from "../src/aula/aula-text-utils.ts";
import {
  extractInlineAulaImageAttachments,
  isAllowedAulaInlineImageUrl,
} from "../src/aula/aula-thread-detail.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import { buildCalendarEventsFromState } from "../src/aula/sync-helpers.ts";
import {
  runSyncExtractionPipeline,
  type SyncRunChunkFn,
} from "../src/aula/sync-pipeline-helpers.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import { SilentInboxSection } from "../src/components/AulaInboxAndSchedule.tsx";
import { InboxThreadCard } from "../src/components/AulaInboxCards.tsx";
import type { AulaPostItem, AulaThreadItem } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-26";
const DEMO = buildDemoState(TODAY);
const CHILD = DEMO.children[1] ?? DEMO.children[0];
if (!CHILD) throw new Error("Missing demo child");
const ok = (data: unknown) => ({
  status: 200,
  body: JSON.stringify({ status: { code: 0 }, data }),
});
const mkAtts = (p: string, n: number, kind: "image" | "pdf") =>
  Array.from({ length: n }, (_, i) => ({
    id: `${p}-att-${i}`,
    name: `${p}-${i}.${kind === "pdf" ? "pdf" : "jpg"}`,
    kind,
    url: `https://media.aula.dk/files/${p}-${i}.${kind === "pdf" ? "pdf" : "jpg"}`,
  }));
const mkTh = (
  id: string,
  n: number,
  over: Partial<AulaThreadItem> = {},
): AulaThreadItem => ({
  ...(DEMO.threads[0] as AulaThreadItem),
  threadId: id,
  latestMessageId: `m-${id}`,
  subject: "Udflugt fredag 4/12",
  childName: CHILD.firstName,
  bodyText: "Se vedhæftede bilag.",
  isSensitive403: false,
  actionable: true,
  isMenu: false,
  attachments: mkAtts(id, n, "image"),
  ...over,
});
const mkPost = (id: string, n: number): AulaPostItem => ({
  ...(DEMO.posts[0] as AulaPostItem),
  postId: id,
  title: "Nyhed",
  childName: CHILD.firstName,
  groups: ["1.A"],
  bodyText: "Se bilag",
  actionable: false,
  isMenu: false,
  attachments: mkAtts(id, n, "pdf"),
  googleDocLinks: [],
});
const emptyChunk: SyncRunChunkFn = async (p) => ({
  actions: [],
  producedBy: "heuristic",
  actionProducedBy: {},
  cacheHit: false,
  cacheKey: "k",
  engine: "heuristic",
  trace: {
    sourceId: p.sourceId ?? "",
    source: p.source,
    charsIn: 0,
    truncated: false,
    cacheHit: false,
    ms: 0,
    outcome: "heuristic",
    actionCount: 0,
  },
});
const withOcr = (text: string, extra?: Partial<TaskeroBridge>) => {
  const { bridge } = createFakeAulaBridge();
  const ocrCalls: string[] = [];
  const mocked: TaskeroBridge = {
    ...bridge,
    extractImageOrPdfText: async (req) => {
      ocrCalls.push(req.remoteUrl ?? "");
      return { ok: true, text, pages: 1, engine: "mlkit" };
    },
    ...extra,
  };
  return { base: bridge, bridge: mocked, ocrCalls };
};

describe("All-day calendar kl. 01:00 fix & Erstatningsfri off-day handling", () => {
  it("returns null from toCopenhagenTime on date-only strings and detects all-day spans", () => {
    expect([
      toCopenhagenTime("2026-12-01"),
      toCopenhagenTime("2026-12-01T08:30:00Z"),
      toCopenhagenTime("14:15:00"),
    ]).toEqual([null, "09:30", "14:15"]);
    const spans: Array<
      [Record<string, unknown>, string, string | undefined, boolean]
    > = [
      [{ allDay: true }, "2026-12-01T00:00:00Z", undefined, true],
      [{}, "2026-12-01", undefined, true],
      [{}, "2026-12-01T00:00:00Z", "2026-12-01T23:59:59Z", true],
      [{}, "2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", true],
      [{}, "2026-12-01T00:00:00+01:00", "2026-12-01T23:59:00+01:00", true],
      [{}, "2026-12-01T08:00:00+01:00", "2026-12-01T14:00:00+01:00", false],
    ];
    expect(spans.map(([ev, s, e]) => isAllDayCalendarEvent(ev, s, e))).toEqual(
      spans.map((x) => x[3]),
    );
  });

  it("omits kl. 01:00, suppresses lessons, avoids Heldags duplicate, and classifies Erstatningsfri as aendring", () => {
    expect([
      OFF_DAY_TITLE_RE.test("Erstatningsfri (for Fællesskabsdag)"),
      OFF_DAY_TITLE_RE.test("Erstatningsfridag"),
    ]).toEqual([true, true]);
    const ev = (
      id: string,
      title: string,
      start: string,
      extra: Record<string, unknown> = {},
    ) => ({
      id,
      type: "event",
      title,
      startDateTime: start,
      belongsToProfiles: [CHILD.id],
      ...extra,
    });
    const parsed = parseCalendarEventsAndMeetings({
      todayIso: TODAY,
      children: [CHILD],
      events: [
        ev(
          "e1",
          "Erstatningsfri (for Fællesskabsdag)",
          "2026-12-01T00:00:00Z",
          { endDateTime: "2026-12-01T23:59:59Z", allDay: true },
        ),
        ev("e2", "Juleklip i 1.A", "2026-12-03"),
        ev("e3", "Forældrehygge i salen", "2026-12-04T16:00:00+01:00", {
          endDateTime: "2026-12-04T18:00:00+01:00",
          primaryResource: { name: "Festsalen" },
        }),
        ev("l1", "DAN", "2026-12-01T08:00:00+01:00", {
          type: "lesson",
          endDateTime: "2026-12-01T09:30:00+01:00",
        }),
        ev("l2", "Idræt", "2026-12-02T00:00:00Z", {
          type: "lesson",
          endDateTime: "2026-12-02T23:59:00Z",
          lesson: { lessonStatus: "cancelled", participants: [] },
        }),
      ],
    });
    expect(parsed.lessons).toEqual([]);
    const byT = (sub: string) =>
      parsed.calendarActions.find((a) => a.title.includes(sub));
    expect(byT("Erstatningsfri")).toMatchObject({
      type: "aendring",
      timePlace: null,
      date: "2026-12-01",
    });
    expect(byT("Juleklip")?.timePlace).toBeNull();
    expect(byT("Forældrehygge")?.timePlace).toBe("kl. 16:00, Festsalen");
    expect(byT("Idræt aflyst")?.timePlace).toBe("Heldags");
    const lsn = (subject: string, note: string) => ({
      child: CHILD.firstName,
      date: "2026-12-07",
      subject,
      note,
    });
    expect(
      normalizeTimetableLessons(
        [
          lsn("Erstatningsfri (for Fællesskabsdag)", "Heldags"),
          lsn("MAT", "08:00-09:30"),
        ],
        { todayIso: TODAY },
      ),
    ).toEqual([]);
  });

  it("drops pure time labels from calendar event locations while keeping physical places", () => {
    const sample = DEMO.actions[0];
    if (!sample) throw new Error("Missing demo action");
    const mk = (id: string, timePlace: string | null) => ({
      ...sample,
      id,
      date: "2026-12-01",
      deadline: "2026-11-30",
      timePlace,
    });
    const events = buildCalendarEventsFromState({
      ...DEMO,
      meetings: [],
      actions: [
        mk("a1", "kl. 01:00"),
        mk("a2", "Heldags"),
        mk("a3", "08:00-09:30"),
        mk("a4", "kl. 15:00 - 17:30 · Skovvej 12"),
      ],
    });
    const loc = (id: string) =>
      events.find((e) => e.externalId === `taskero:${id}`)?.location;
    expect([
      loc("a1"),
      loc("a1:deadline"),
      loc("a2"),
      loc("a3"),
      loc("a4"),
    ]).toEqual([null, null, null, null, "kl. 15:00 - 17:30 · Skovvej 12"]);
  });
});

describe("Thread inline <img> extraction, bounded thread OCR & Inbox scan pills", () => {
  it("extracts allowlisted *.aula.dk inline images and rejects external/asset/pixel URLs", () => {
    expect(
      [
        "https://media.aula.dk/u/123/invite.png",
        "https://www.aula.dk/files/seddel.jpg",
        "https://www.aula.dk/api/v25/?method=media.get&id=42",
      ].map(isAllowedAulaInlineImageUrl),
    ).toEqual([true, true, true]);
    expect(
      [
        "https://evil.com/media/x.jpg",
        "https://aula.dk.evil.com/media/x.jpg",
        "http://media.aula.dk/invite.jpg",
        "https://www.aula.dk/assets/icon.svg",
        "https://login.aula.dk/media/logo.png",
      ].map(isAllowedAulaInlineImageUrl),
    ).toEqual([false, false, false, false, false]);
    const html =
      '<img src="https://media.aula.dk/99/invite.jpg?v=1&amp;size=lg" alt="Invitation"><img src="https://www.aula.dk/files/seddel.png"><img src="https://media.aula.dk/99/invite.jpg?v=1&amp;size=lg"><img src="https://media.aula.dk/px.png" width="1" height="1"><img src="https://tracker.example.com/pixel.png"><img src="data:image/png;base64,AAAA">';
    const extracted = extractInlineAulaImageAttachments(html);
    expect(extracted.map((a) => a.name)).toEqual(["invite.jpg", "seddel.png"]);
    expect(extracted[0]?.url).toBe(
      "https://media.aula.dk/99/invite.jpg?v=1&size=lg",
    );
  });

  it("extracts inline <img> without duplicates and runs bounded thread OCR with cache & provenance", async () => {
    const imgUrl = "https://media.aula.dk/files/invite_inline.jpg";
    const mkRaw = (id: string, subject: string, html: string) => ({
      id,
      read: false,
      subject,
      creator: { fullName: "Forælder" },
      regardingChildren: [{ displayName: "Freja" }],
      latestMessage: {
        id: `m-${id}`,
        sendDateTime: "2026-11-26T08:00:00Z",
        text: { html },
        attachments: [],
      },
    });
    const thPayload = {
      threads: [
        mkRaw(
          "th-img-1",
          "Fødselsdagsinvitation",
          `<p>Se invitation:</p><img src="${imgUrl}">`,
        ),
        mkRaw(
          "th-nonact",
          "Billeder fra skovturen",
          '<p>Hyggelig dag!</p><img src="https://media.aula.dk/files/skovtur.jpg">',
        ),
      ],
    };
    const msgPayload = {
      messages: [
        {
          sendDateTime: "2026-11-26T08:00:00Z",
          text: { html: `<img src="${imgUrl}">` },
          attachments: [
            { id: "formal-att-1", name: "bday.jpg", file: { url: imgUrl } },
          ],
        },
      ],
    };
    const {
      base,
      bridge: customBridge,
      ocrCalls,
    } = withOcr(
      "6 års fødselsdag fredag d. 4/12 kl. 14:00-17:00 på Skovvej 12. SU til 22334455.",
      {
        aulaHttpRequest: async (req) => {
          if (req.url.includes("messaging.getThreads")) return ok(thPayload);
          if (req.url.includes("messaging.getMessagesForThread"))
            return ok(
              req.url.includes("th-img-1") ? msgPayload : { messages: [] },
            );
          return req.url.includes("posts.getAllPosts")
            ? ok({ posts: [] })
            : base.aulaHttpRequest(req);
        },
      },
    );
    const synced = await syncLiveAula(DEMO, customBridge, TODAY);
    expect(ocrCalls).toEqual([imgUrl]);
    expect(synced.attachmentTextCache["formal-att-1"]).toContain("Skovvej 12");
    const syncedTh = synced.threads.find((t) => t.threadId === "th-img-1");
    expect(syncedTh?.attachments.map((a) => a.id)).toEqual(["formal-att-1"]);
    expect(syncedTh?.attachments[0]?.ocrText).toContain("Skovvej 12");
    expect(syncedTh?.actionable).toBe(true);
    const ocrAction = synced.actions.find(
      (a) => a.rsvpPhone === "22334455" || a.timePlace?.includes("Skovvej 12"),
    );
    expect(ocrAction).toBeDefined();
    if (ocrAction)
      expect(synced.actionSourceMap?.[ocrAction.id]).toBe("th:th-img-1");
    const resynced = await syncLiveAula(synced, customBridge, TODAY);
    expect(ocrCalls).toHaveLength(1);
    expect(
      resynced.threads.find((t) => t.threadId === "th-img-1")?.attachments[0]
        ?.ocrText,
    ).toContain("Skovvej 12");
  });

  it("enforces shared OCR budget (6) across actionable threads and posts", async () => {
    const { bridge, ocrCalls } = withOcr("Husk madpakke fredag 4/12.");
    await runSyncExtractionPipeline({
      bridge,
      todayIso: TODAY,
      thisWeek: "2026-W48",
      calendarActions: [],
      calendarLessons: [],
      liveManualActions: [],
      weekPlanDocs: [],
      threads: [
        mkTh("th-b1", 4),
        mkTh("th-skip", 2, { actionable: false, subject: "Ugens billeder" }),
      ],
      posts: [mkPost("post-b1", 4)],
      attCache: {},
      runChunk: emptyChunk,
    });
    expect(ocrCalls).toHaveLength(6);
    expect(ocrCalls.slice(0, 4).every((u) => u.includes("th-b1"))).toBe(true);
    expect(ocrCalls.slice(4, 6).every((u) => u.includes("post-b1"))).toBe(true);
  });

  it("renders attachment scan pills inside InboxThreadCard and wires SilentInboxSection", () => {
    const th = mkTh("th-ui-1", 1);
    const noop = () => {};
    const baseProps = {
      th,
      focused: false,
      expanded: false,
      setCardRef: noop,
      onToggleExpand: noop,
      onMarkSeen: noop,
      onScanAtt: noop,
    };
    expect(
      renderToString(h(InboxThreadCard, { ...baseProps, scanningId: null })),
    ).toContain("Scan th-ui-1-0.jpg");
    expect(
      renderToString(
        h(InboxThreadCard, { ...baseProps, scanningId: "th-ui-1-att-0" }),
      ),
    ).toContain("Scanner lokalt…");
    expect(
      renderToString(
        h(SilentInboxSection, {
          threads: [th],
          posts: [],
          seenKeys: [],
          selectedChild: "ALL",
          onMarkSeen: noop,
          onScanAttachment: async () => {},
          onOpenUrl: noop,
        }),
      ),
    ).toContain("Scan th-ui-1-0.jpg");
  });
});
