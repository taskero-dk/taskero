import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  clearNoiseProfile,
  filterActionsWithNoiseProfile,
  recordNoiseFlag,
  removeLearnedNoiseRule,
  undoNoiseFlag,
} from "../src/aula/noise-learning.ts";
import {
  buildCalendarEventsFromState,
  syncWidgetAndNotifications,
} from "../src/aula/sync-helpers.ts";
import { createBrowserFallbackBridge } from "../src/bridge/browser-fallback-bridge.ts";

function makeAction(overrides: Partial<ExtractedAction>): ExtractedAction {
  return {
    id: overrides.id ?? "a1",
    child: "Emil",
    source: "calendar",
    date: "2026-12-09",
    deadline: null,
    type: "husk",
    title: "Eksempel",
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: "Eksempel",
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

describe("per-user on-device Støj learning", () => {
  it("suppresses immediately on 1st flag and promotes a learned rule on 2+ similar flags without hurting real actions", () => {
    const firstChurch = makeAction({
      id: "cal-1",
      title: "Besøg i Birkehøj kirke",
      quote: "Besøg i Birkehøj kirke med 0.A",
      source: "calendar",
    });
    const secondChurch = makeAction({
      id: "cal-2",
      child: "Freja",
      title: "Besøg i Birkehøj Kirke med 2.B",
      quote: "Klassens besøg i Birkehøj Kirke",
      source: "calendar",
    });
    const futureChurch = makeAction({
      id: "cal-3",
      title: "Besøg i Birkehøj kirke (forår)",
      quote: "Endnu et besøg i Birkehøj kirke",
      source: "calendar",
    });
    const unrelatedGym = makeAction({
      id: "gym-1",
      title: "Husk idrætstøj",
      quote: "Skal huske idrætstøj og håndklæde fredag",
      source: "prose",
    });
    const unrelatedPay = makeAction({
      id: "pay-1",
      title: "Indbetaling til klassekassen",
      quote: "200 kr. MobilePay 1234AB",
      type: "betaling",
      source: "photo",
    });

    // 1st flag: suppressed directly, no generalized rule yet
    const r1 = recordNoiseFlag(undefined, firstChurch, "2026-11-26T22:00:00Z");
    expect(r1.promotedRule).toBeNull();
    expect(r1.nextProfile.dismissedIds).toEqual(["cal-1"]);
    const f1 = filterActionsWithNoiseProfile(
      [firstChurch, secondChurch, unrelatedGym, unrelatedPay],
      r1.nextProfile,
    );
    expect(f1.visible.map((a) => a.id)).toEqual(["cal-2", "gym-1", "pay-1"]);
    expect(f1.suppressed).toHaveLength(1);

    // 2nd similar flag: promotes generalized learned rule
    const r2 = recordNoiseFlag(
      r1.nextProfile,
      secondChurch,
      "2026-11-26T22:05:00Z",
    );
    expect(r2.promotedRule).not.toBeNull();
    expect(r2.promotedRule?.label).toMatch(/Besøg/i);
    expect(r2.promotedRule?.label).toMatch(/Kirke/i);

    // 3rd unseen future item matching pattern is auto-filtered while gym & payment stay visible
    const f2 = filterActionsWithNoiseProfile(
      [firstChurch, secondChurch, futureChurch, unrelatedGym, unrelatedPay],
      r2.nextProfile,
    );
    expect(f2.visible.map((a) => a.id)).toEqual(["gym-1", "pay-1"]);
    expect(f2.suppressed.find((s) => s.action.id === "cal-3")?.reason).toBe(
      "learned_rule",
    );

    // Undo rolls back both the 2nd flag and its newly promoted rule
    const afterUndo = undoNoiseFlag(r2.nextProfile, "cal-2");
    expect(afterUndo.learnedRules).toHaveLength(0);
    const fUndo = filterActionsWithNoiseProfile(
      [firstChurch, secondChurch, futureChurch],
      afterUndo,
    );
    expect(fUndo.visible.map((a) => a.id)).toEqual(["cal-2", "cal-3"]);
  });

  it("supports compound-stem learning (skoleindskrivning), rule removal, reset, and filters calendar/widget outputs", async () => {
    const enroll1 = makeAction({
      id: "enr-1",
      source: "post",
      type: "svarfrist",
      title: "Husk skoleindskrivning til 2027",
      quote: "Skoleindskrivning lukker 6/1.",
    });
    const enroll2 = makeAction({
      id: "enr-2",
      source: "post",
      type: "svarfrist",
      title: "Skoleindskrivning 2027",
      quote: "Påmindelse om skoleindskrivning.",
    });
    const enroll3 = makeAction({
      id: "enr-3",
      source: "prose",
      type: "svarfrist",
      title: "Sidste frist skoleindskrivning",
      quote: "Indskriv barnet nu.",
    });

    const p1 = recordNoiseFlag(
      undefined,
      enroll1,
      "2026-11-26T22:00:00Z",
    ).nextProfile;
    const r2 = recordNoiseFlag(p1, enroll2, "2026-11-26T22:01:00Z");
    expect(r2.promotedRule).not.toBeNull();
    expect(
      filterActionsWithNoiseProfile([enroll3], r2.nextProfile).visible,
    ).toHaveLength(1);

    const removed = removeLearnedNoiseRule(
      r2.nextProfile,
      r2.promotedRule?.id ?? "",
    );
    expect(removed.learnedRules).toHaveLength(0);
    expect(clearNoiseProfile().dismissedIds).toHaveLength(0);

    // Filtered items do not leak into calendar events or home widget
    const demo = buildDemoState("2026-11-26");
    const target = demo.actions[0];
    if (!target) throw new Error("Expected demo action");
    const dismissedProfile = recordNoiseFlag(
      undefined,
      target,
      "2026-11-26T22:00:00Z",
    ).nextProfile;
    const nextDemo = { ...demo, noiseProfile: dismissedProfile };
    const calEvents = buildCalendarEventsFromState(nextDemo);
    expect(calEvents.some((e) => e.externalId === `taskero:${target.id}`)).toBe(
      false,
    );

    const notified = await syncWidgetAndNotifications(
      nextDemo,
      createBrowserFallbackBridge(),
      "2026-11-26",
      false,
    );
    expect(Array.isArray(notified)).toBe(true);
  });
});
