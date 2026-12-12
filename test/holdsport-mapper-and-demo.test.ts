import { describe, expect, it } from "vitest";
import { buildCalendarSlimEvents } from "../src/aula/calendar-events-model.ts";
import { createBrowserFallbackBridge } from "../src/bridge/browser-fallback-bridge.ts";
import { buildHoldsportDemoState } from "../src/holdsport/holdsport-demo-fixtures.ts";
import {
  cleanHoldsportTeamName,
  extractHoldsportGearHint,
  getChildrenWithUpcomingSport7Days,
  mapHoldsportToActions,
  mapHoldsportToCalendarEvents,
  mapHoldsportToPhoneCalendarUpserts,
  resolveHoldsportDisplayTitle,
  sanitizeHoldsportHtml,
  shouldPromoteActivityToOverblik,
} from "../src/holdsport/holdsport-mapper.ts";
import { executeHoldsportRsvp } from "../src/holdsport/holdsport-sync.ts";
import type { HoldsportActivity } from "../src/holdsport/holdsport-types.ts";

const TODAY = "2026-12-11";

describe("holdsport-mapper noise hierarchy, titles & ferie-stilhed", () => {
  it("cleans season prefix from team names and enriches generic training titles", () => {
    expect(cleanHoldsportTeamName("26/27 U10 Piger")).toBe("U10 Piger");
    expect(cleanHoldsportTeamName("25/26 U8 Drenge")).toBe("U8 Drenge");
    expect(resolveHoldsportDisplayTitle("Træning", "26/27 U10 Piger")).toBe(
      "Træning · U10 Piger",
    );
    expect(
      resolveHoldsportDisplayTitle(
        "Kamp mod Virum-Sorgenfri",
        "26/27 U10 Piger",
      ),
    ).toBe("Kamp mod Virum-Sorgenfri");
  });

  it("extracts packing/gear hints and sanitizes HTML team notes safely", () => {
    expect(
      extractHoldsportGearHint("Husk benskinner, kampdragt og drikkedunk!"),
    ).toBe("Medbring: benskinner, kampdragt, drikkedunk");
    const clean = sanitizeHoldsportHtml(
      "<style>body{display:none}</style><p>Hej &amp; velkommen!<br/>Husk <strong>støvler</strong>.</p><script>evil()</script>",
    );
    expect(clean).toBe("Hej & velkommen!\nHusk støvler.");
    expect(clean).not.toContain("<script>");
  });

  it("keeps routine weekly training off Overblik while promoting matches, cancellations, RSVPs & tasks", () => {
    const demo = buildHoldsportDemoState(TODAY);
    const routineTraining = demo.activities.find((a) => a.activityId === 9001);
    const matchWithRsvp = demo.activities.find((a) => a.activityId === 9002);
    const cancelled = demo.activities.find((a) => a.activityId === 9003);
    const cup = demo.activities.find((a) => a.activityId === 9004);

    expect(routineTraining).toBeDefined();
    expect(
      shouldPromoteActivityToOverblik(
        routineTraining as HoldsportActivity,
        TODAY,
      ).promote,
    ).toBe(false);

    expect(
      shouldPromoteActivityToOverblik(
        matchWithRsvp as HoldsportActivity,
        TODAY,
      ),
    ).toMatchObject({ promote: true, type: "svarfrist" });

    expect(
      shouldPromoteActivityToOverblik(cancelled as HoldsportActivity, TODAY),
    ).toMatchObject({ promote: true, type: "aendring" });

    expect(
      shouldPromoteActivityToOverblik(cup as HoldsportActivity, TODAY),
    ).toMatchObject({ promote: true, type: "svarfrist" });

    const actions = mapHoldsportToActions(demo, TODAY);
    // Routine training (9001) and disabled adult profile (9005) are NOT promoted
    expect(actions.some((a) => a.id.includes("9001"))).toBe(false);
    expect(actions.some((a) => a.id.includes("9005"))).toBe(false);
    expect(actions.some((a) => a.id.includes("9002"))).toBe(true);
    expect(
      actions.some((a) => a.id.includes("9003") && a.type === "aendring"),
    ).toBe(true);
  });

  it("hides children with 0 activities in the next 7 days (ferie-stilhed)", () => {
    const demo = buildHoldsportDemoState(TODAY);
    const active = getChildrenWithUpcomingSport7Days(demo, TODAY, "ALL");
    expect(active.map((g) => g.childName)).toEqual(["Freja", "Emil"]);

    // Move all activities > 14 days out (holiday/off-season)
    const holidayState = {
      ...demo,
      activities: demo.activities.map((a) => ({ ...a, dateIso: "2027-01-15" })),
    };
    expect(
      getChildrenWithUpcomingSport7Days(holidayState, TODAY, "ALL"),
    ).toEqual([]);
  });

  it("includes routine trainings calmly in CalendarEvents and respects opt-in phone calendar sync", () => {
    const demo = buildHoldsportDemoState(TODAY);
    const calEvents = mapHoldsportToCalendarEvents(demo, "ALL");
    // Routine training (9001) IS in calendar, adult (9005) is hidden by default
    expect(calEvents.some((e) => e.id.includes("9001"))).toBe(true);
    expect(calEvents.some((e) => e.id.includes("9005"))).toBe(false);

    const merged = buildCalendarSlimEvents({
      actions: [],
      holdsportState: demo,
      selectedChild: "Freja",
    });
    expect(merged.every((e) => e.child === "Freja")).toBe(true);
    expect(
      merged.some((e) => e.title.includes("Kamp mod Virum-Sorgenfri")),
    ).toBe(true);

    // Phone calendar sync is OFF by default to prevent iCal duplicates
    expect(mapHoldsportToPhoneCalendarUpserts(demo)).toEqual([]);
    const enabledSync = mapHoldsportToPhoneCalendarUpserts({
      ...demo,
      syncToPhoneCalendar: true,
    });
    expect(enabledSync.length).toBeGreaterThan(0);
    // Cancelled activities are not synced to phone calendar
    expect(enabledSync.some((e) => e.externalId.includes("9003"))).toBe(false);
  });

  it("supports interactive 1-tap RSVP in Demo Mode with zero credentials", async () => {
    const demo = buildHoldsportDemoState(TODAY);
    const match = demo.activities.find((a) => a.activityId === 9002);
    expect(match).toBeDefined();
    const attendBtn = match?.actions.find((b) => b.kind === "attend");
    expect(attendBtn).toBeDefined();
    if (!match || !attendBtn) return;
    const res = await executeHoldsportRsvp({
      state: demo,
      bridge: createBrowserFallbackBridge(),
      activity: match,
      action: attendBtn,
    });
    expect(res.ok).toBe(true);
    const updated = res.nextState.activities.find((a) => a.activityId === 9002);
    expect(updated?.attendanceStatus).toBe("attending");
  });
});
