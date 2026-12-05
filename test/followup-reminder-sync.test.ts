import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { AulaPostItem, AulaThreadItem } from "../src/types.ts";

function makeAction(
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction {
  return {
    child: "Freja",
    source: "prose",
    date: "2026-12-09",
    deadline: null,
    type: "husk",
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: over.title,
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...over,
  };
}

const noop = () => undefined;

describe("Follow-up reminder reconciliation inside sync reconciler + Overblik", () => {
  it("folds thread follow-up reply onto flyer action and keeps clean dual-date Overblik cards", () => {
    const flyer = makeAction({
      id: "flyer-julehygge",
      source: "photo",
      type: "husk",
      date: "2026-12-09",
      deadline: "2026-12-04",
      title: "Julehygge for 2.a – medbring egen skål og ske",
      timePlace: "17.15-19.00, Bevægelsesrummet",
      rsvpPhone: "12345678",
      smsRsvpHref: "sms:12345678?body=SU",
      quote:
        "Alle bedes medbringe deres egen skål og ske. SU. senest fredag 4/12 til Lærke på 12345678.",
    });
    const nudge = makeAction({
      id: "reply-nudge",
      source: "prose",
      type: "svarfrist",
      date: "2026-12-09",
      title: "Meld gerne tilbage snarest, så vi ved, hvor meget risengrød…",
      quote:
        "Vi mangler besked fra cirka halvdelen, om jeres børn kommer med til julehygge onsdag i næste uge. Meld gerne tilbage snarest, så vi ved, hvor meget risengrød vi skal lave.",
    });

    const thread: AulaThreadItem = {
      threadId: "170775892",
      subject: "Juletrivselsarrangement",
      sender: "Trivselsgruppe 2",
      childName: "Freja",
      publishedAt: "2026-12-03T20:18:52+00:00",
      latestMessageId: "m-1",
      isSensitive403: false,
      unreadInAula: false,
      isMenu: false,
      bodyText:
        "Vi mangler besked fra cirka halvdelen, om jeres børn kommer med til julehygge onsdag i næste uge. Meld gerne tilbage snarest, så vi ved, hvor meget risengrød vi skal lave.",
      actionable: true,
      takeaway: "",
      attachments: [],
      contentHash: "th2:demo",
    };

    const actionSourceMap: Record<string, string> = {
      [nudge.id]: "th:170775892",
      [flyer.id]: "th:170775892",
    };

    const reconciled = reconcileSkemaAndUgeplan({
      todayIso: "2026-12-04",
      calendarLessons: [],
      weekPlanDocs: [],
      extractedActions: [nudge, flyer],
      threads: [thread],
      posts: [],
      actionSourceMap,
      actionProducedBy: {
        [nudge.id]: "onnx+hybrid",
        [flyer.id]: "ocr",
      },
    });

    expect(reconciled.actions).toHaveLength(1);
    expect(reconciled.actions[0]?.id).toBe(flyer.id);

    const html = renderToString(
      h(OverblikTab, {
        todayIso: "2026-12-04",
        now: "2026-12-04T09:00:00+01:00",
        actions: reconciled.actions,
        checkedIds: [],
        presence: [],
        lunchMenus: [],
        selectedChild: "ALL",
        showTomorrow: false,
        copiedBox: null,
        onToggleChecked: noop,
        onCopyMobilePay: noop,
        onOpenUrl: noop,
        onOpenIntake: noop,
      }),
    );

    expect(html).toContain("Fredag · 4/12");
    expect(html).toContain("S.U. senest 4/12");
    expect(html).toContain("Udført");
    expect(html).toContain("Onsdag · 9/12");
    expect(html).toContain("Pakket");
    expect(html).not.toContain("risengrød");
  });

  it("folds cross-post reminders using post title/body context while preserving replies with new packing items", () => {
    const flyer = makeAction({
      id: "flyer-julehygge",
      source: "photo",
      type: "husk",
      date: "2026-12-09",
      deadline: "2026-12-04",
      title: "Julehygge for 2.a – medbring egen skål og ske",
      timePlace: "17.15-19.00, Bevægelsesrummet",
      rsvpPhone: "12345678",
      quote: "Alle bedes medbringe egen skål og ske. SU senest 4/12.",
    });
    const postNudge = makeAction({
      id: "post-nudge",
      source: "post",
      type: "svarfrist",
      date: "2026-12-09",
      title: "Meld gerne tilbage snarest",
      quote: "Meld gerne tilbage snarest, hvis I deltager.",
    });
    const post: AulaPostItem = {
      postId: "200",
      title: "Påmindelse om julehygge",
      author: "Kontaktforælder",
      institution: "Skolen",
      groups: ["2.a"],
      publishedAt: "2026-12-04T08:00:00Z",
      childName: "Freja",
      bodyText: "Husk at svare om julehygge på onsdag d. 9/12.",
      isImportant: false,
      isMenu: false,
      actionable: true,
      takeaway: "",
      attachments: [],
      googleDocLinks: [],
      contentHash: "post200",
    };

    const collapsed = reconcileSkemaAndUgeplan({
      todayIso: "2026-12-04",
      calendarLessons: [],
      weekPlanDocs: [],
      extractedActions: [flyer, postNudge],
      threads: [],
      posts: [post],
      actionSourceMap: {
        [flyer.id]: "th:170775892",
        [postNudge.id]: "post:200",
      },
      actionProducedBy: {},
    });
    expect(collapsed.actions.map((a) => a.id)).toEqual([flyer.id]);

    const extraItemReply = makeAction({
      id: "reply-nissehue",
      source: "prose",
      type: "husk",
      date: "2026-12-09",
      title: "Husk også nissehue",
      quote: "Meld gerne tilbage snarest. Husk også nissehue til alle børn.",
    });
    const keptDelta = reconcileSkemaAndUgeplan({
      todayIso: "2026-12-04",
      calendarLessons: [],
      weekPlanDocs: [],
      extractedActions: [flyer, extraItemReply],
      threads: [],
      posts: [],
      actionSourceMap: {
        [flyer.id]: "th:170775892",
        [extraItemReply.id]: "th:170775892",
      },
      actionProducedBy: {},
    });
    expect(keptDelta.actions.map((a) => a.id)).toEqual([
      flyer.id,
      extraItemReply.id,
    ]);
  });
});
