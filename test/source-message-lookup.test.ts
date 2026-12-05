import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  filterActionsWithNoiseProfile,
  recordNoiseFlag,
} from "../src/aula/noise-learning.ts";
import {
  resolveActionSource,
  resolveLunchMenuSource,
} from "../src/aula/source-message-lookup.ts";

const TODAY = "2026-11-27";

function makeAction(
  overrides: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction {
  return {
    source: "prose",
    date: TODAY,
    deadline: null,
    type: "husk",
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: overrides.title,
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

describe("source-message-lookup for Menu & Overblik cards", () => {
  it("resolves demo LunchMenuNote by postId to full post and indbakke jump target", () => {
    const state = buildDemoState(TODAY);
    const menu = state.lunchMenus[0];
    expect(menu).toBeDefined();
    if (!menu) return;

    const view = resolveLunchMenuSource(state, menu, "Emil");
    expect(view.kind).toBe("post");
    expect(view.matchedBy).toBe("id");
    expect(view.title).toBe("Menuplan uge 48");
    expect(view.senderOrAuthor).toBe("Birkehøj Madbod");
    expect(view.institution).toBe("Solstuen SFO");
    expect(view.cohortBadges).toEqual(["Solstuen"]);
    expect(view.bodyText).toContain("Mandag: Kylling i karry");
    expect(view.aulaTarget).toEqual({
      subTab: "indbakke",
      focusKey: "post:demo-post2",
      includeAllInInbox: true,
      includeSharedInInbox: true,
    });
  });

  it("matches legacy LunchMenuNote without postId by title/timestamp and falls back when unbacked", () => {
    const state = buildDemoState(TODAY);
    const legacyMenu = {
      title: "Menuplan uge 48",
      institution: "Solstuen SFO",
      summary: "Torsdag: Rugbrød · Fredag: Salatbar lukket",
      publishedAt: `${TODAY}T07:30:00+01:00`,
    };
    const matched = resolveLunchMenuSource(state, legacyMenu, "ALL");
    expect(matched.kind).toBe("post");
    expect(matched.matchedBy).toBe("menu_match");
    expect(matched.sourceKey).toBe("post:demo-post2");

    const orphanMenu = {
      title: "Sommermenu",
      institution: "Solstuen SFO",
      summary: "Frugtsalat og boller",
      publishedAt: `${TODAY}T08:00:00+01:00`,
    };
    const fallback = resolveLunchMenuSource(
      { ...state, posts: [], threads: [] },
      orphanMenu,
      "ALL",
    );
    expect(fallback.kind).toBe("menu_note");
    expect(fallback.matchedBy).toBe("menu_fallback");
    expect(fallback.bodyText).toBe("Frugtsalat og boller");
    expect(fallback.aulaTarget).toBeNull();
  });

  it("resolves Overblik ActionCard and suppressed items via actionSourceMap and quote fallback", () => {
    const state = buildDemoState(TODAY);
    const postAction = state.actions.find(
      (a) => state.actionSourceMap?.[a.id] === "post:demo-post1",
    );
    expect(postAction).toBeDefined();
    if (!postAction) return;

    const postView = resolveActionSource(state, postAction, "Emil");
    expect(postView?.kind).toBe("post");
    expect(postView?.matchedBy).toBe("source_map");
    expect(postView?.childName).toBe("Freja");
    expect(postView?.cohortBadges).toEqual(["Alle forældre"]);
    expect(postView?.aulaTarget).toEqual({
      subTab: "indbakke",
      focusKey: "post:demo-post1",
      includeAllInInbox: false,
      includeSharedInInbox: false,
      nextSelectedChild: "ALL",
    });

    const { nextProfile } = recordNoiseFlag(
      state.noiseProfile,
      postAction,
      `${TODAY}T12:00:00Z`,
    );
    const { suppressed } = filterActionsWithNoiseProfile(
      state.actions,
      nextProfile,
    );
    expect(suppressed).toHaveLength(1);
    const suppressedView = suppressed[0]
      ? resolveActionSource(state, suppressed[0].action, "ALL")
      : null;
    expect(suppressedView?.sourceKey).toBe("post:demo-post1");

    const noMapState = { ...state, actionSourceMap: undefined };
    const threadAction = state.actions.find((a) => /skole-hjem/i.test(a.title));
    expect(threadAction).toBeDefined();
    if (threadAction) {
      const thView = resolveActionSource(noMapState, threadAction, "Freja");
      expect(thView?.kind).toBe("thread");
      expect(thView?.matchedBy).toBe("quote_match");
      expect(thView?.sourceKey).toBe("th:demo-th1");
    }

    const timetableAction = state.actions.find((a) => a.source === "timetable");
    if (timetableAction) {
      expect(resolveActionSource(state, timetableAction, "ALL")).toBeNull();
    }
    const manualPhoto = makeAction({
      id: "manual-1",
      source: "photo",
      child: "Emil",
      title: "Fødselsdag hos Maja",
      quote: "Invitation til min 7 års fødselsdag",
    });
    const manualPhotoView = resolveActionSource(state, manualPhoto, "Emil");
    expect(manualPhotoView).toMatchObject({
      kind: "post",
      sourceKey: "photo:manual-1",
      senderOrAuthor: "Indscannet papirseddel",
      bodyText: "Invitation til min 7 års fødselsdag",
      aulaTarget: null,
    });
    const emptyPhoto = makeAction({
      id: "manual-empty",
      source: "photo",
      child: "Emil",
      title: "Tom seddel",
      quote: "   ",
    });
    expect(resolveActionSource(state, emptyPhoto, "Emil")).toBeNull();
  });

  it("hydrates OCR attachment text, chunk quote fallback, and ugeplan week targeting", () => {
    const state = buildDemoState(TODAY);
    const photoFromPost = makeAction({
      id: "ocr-act-1",
      source: "photo",
      child: "Freja",
      title: "Betal 150 kr. til klassekasse",
      quote: "Klassekasse: 150 kr. overføres til MobilePay 9876XY",
    });
    const basePost = state.posts[0];
    expect(basePost).toBeDefined();
    if (!basePost) return;
    const stateWithOcr = {
      ...state,
      posts: [
        {
          ...basePost,
          postId: "post-ocr-1",
          attachments: [
            {
              id: "att-ocr-1",
              name: "seddel.pdf",
              kind: "pdf" as const,
              url: "https://www.aula.dk/files/seddel.pdf",
            },
          ],
        },
      ],
      attachmentTextCache: {
        "att-ocr-1": "Klassekasse: 150 kr. overføres til MobilePay 9876XY",
      },
      actionSourceMap: { "ocr-act-1": "post:post-ocr-1" },
    };
    const ocrView = resolveActionSource(stateWithOcr, photoFromPost, "Freja");
    expect(ocrView?.attachments[0]?.ocrText).toContain("MobilePay 9876XY");

    const baseThread = state.threads[0];
    expect(baseThread).toBeDefined();
    if (!baseThread) return;
    const blankThreadAction = makeAction({
      id: "th-blank-act",
      source: "prose",
      child: "Freja",
      title: "Medbring støvler",
      quote: "Husk støvler",
    });
    const chunkFallbackState = {
      ...state,
      threads: [{ ...baseThread, threadId: "th-blank", bodyText: "" }],
      actionSourceMap: { "th-blank-act": "th:th-blank" },
      chunkActionCache: {
        c1: [
          makeAction({
            id: "th-blank-act",
            source: "prose",
            child: "Freja",
            title: "Medbring støvler",
            quote: "Husk gummistøvler til skovturen på torsdag.",
          }),
        ],
      },
    };
    const blankView = resolveActionSource(
      chunkFallbackState,
      blankThreadAction,
      "Freja",
    );
    expect(blankView?.bodyText).toBe(
      "Husk gummistøvler til skovturen på torsdag.",
    );

    const nextWeekAction = makeAction({
      id: "uge-next-1",
      source: "prose",
      child: "Freja",
      title: "Husk svømmetøj",
    });
    const ugeState = {
      ...state,
      actionSourceMap: { "uge-next-1": "uge:EasyIQ:demo-c2:naeste_uge" },
    };
    const ugeView = resolveActionSource(ugeState, nextWeekAction, "Emil");
    expect(ugeView?.kind).toBe("ugeplan");
    expect(ugeView?.aulaTarget).toEqual({
      subTab: "ugeplaner",
      focusKey: "uge:EasyIQ:demo-c2:naeste_uge",
      weekKey: "naeste_uge",
      includeAllInInbox: false,
      includeSharedInInbox: false,
      nextSelectedChild: "ALL",
    });
  });
});
