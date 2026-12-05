import { h, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import {
  isChildDaycare,
  resolvePresenceScope,
  resolveScopeDayCopy,
} from "../src/aula/daycare-mode.ts";
import { searchLocalAulaState } from "../src/aula/local-search.ts";
import { mergeSfoPresenceSnapshot } from "../src/aula/sfo-timeline.ts";
import {
  annotateLurTextWithDuration,
  formatSleepIntervalsSummary,
} from "../src/aula/sleep-duration.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import {
  ScheduleMeetingsSection,
  SilentInboxSection,
} from "../src/components/AulaInboxAndSchedule.tsx";
import {
  InboxPostCard,
  InboxThreadCard,
} from "../src/components/AulaInboxCards.tsx";
import { AulaLocalSearchBar } from "../src/components/AulaLocalSearchBar.tsx";
import { buildSkemaWeekView } from "../src/components/AulaScheduleSection.tsx";
import { AulaSkemaCard } from "../src/components/AulaSkemaCard.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { ChildPresence } from "../src/types.ts";
import {
  buildChannelTestFixtures,
  buildSeenSearchFixtures,
  DAYCARE_NEUTRAL,
  DEMO,
  findTags,
  nodeText,
  noop,
  SCHOOL_SIBLING,
  TODAY,
  tapButton,
  withDom,
  YDAY,
} from "./ux-daycare-sfo-test-helpers.ts";

describe("UX Daycare, SFO & Aula channel fixes (P0-P2)", () => {
  it("logs sick/vacation as status, keeps morning logs, omits activity poll, formats location & ongoing nap", () => {
    const active = normalizePresence(
      {
        status: 5,
        location: { name: "Rød stue" },
        checkInTime: "07:55:00",
        sleepIntervals: [{ startTime: "12:15:00", endTime: null }],
        spareTimeActivity: {
          startTime: "14:00:00",
          endTime: "15:00:00",
          comment: "Musikværksted",
        },
        entryTime: "07:45:00",
        exitTime: "15:30:00",
      },
      DAYCARE_NEUTRAL,
      { todayIso: TODAY, nowTimeHHMM: "13:00" },
    );
    let hist = mergeSfoPresenceSnapshot(undefined, [active], TODAY, "13:00");
    const day = hist[DAYCARE_NEUTRAL.id]?.[TODAY] ?? [];
    expect(day.some((e) => e.kind === "activity")).toBe(false);
    expect(day.find((e) => e.kind === "sleep")?.label).toBe(
      "Sover nu (startet 12:15 · 45 min indtil nu)",
    );

    const sick = normalizePresence({ status: 1 }, DAYCARE_NEUTRAL);
    hist = mergeSfoPresenceSnapshot(hist, [sick], TODAY, "13:30");
    expect(
      (hist[DAYCARE_NEUTRAL.id]?.[TODAY] ?? []).map(
        (e) => `${e.kind}:${e.label}`,
      ),
    ).toEqual([
      "checkin:Tjekket ind",
      "sleep:Sover nu (startet 12:15 · 45 min indtil nu)",
      "location:Rød stue",
      "status:Syg",
    ]);

    const vacHist = mergeSfoPresenceSnapshot(
      undefined,
      [normalizePresence({ status: 2 }, DAYCARE_NEUTRAL)],
      YDAY,
      "08:10",
    );
    const cardHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [DAYCARE_NEUTRAL],
        presence: [active],
        sfoHistory: {
          [DAYCARE_NEUTRAL.id]: {
            ...hist[DAYCARE_NEUTRAL.id],
            ...vacHist[DAYCARE_NEUTRAL.id],
          },
        },
        selectedChild: "Lærke",
        lessons: [],
        ugeplaner: [],
        hasScopePostsOrThreads: true,
        nowTimeHHMM: "13:05",
      }),
    );
    expect(cardHtml).toContain("Sidst set på Rød stue (kl. 13:00)");
    expect(cardHtml).toContain("Sover nu (startet 12:15 · 50 min indtil nu)");
    expect(cardHtml).toContain("Aktivitet: 14:00-15:00 Musikværksted");
    expect(cardHtml).toContain("Ferie/Fri");
    expect(cardHtml).toContain("Sygemelding og henteaftaler ændres i Aula.");
    expect(cardHtml).not.toContain("Ingen registreringer i dag endnu.");

    const picked: ChildPresence = {
      ...active,
      isPickedUp: true,
      statusCode: 8,
    };
    const pickedHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [DAYCARE_NEUTRAL],
        presence: [picked],
        selectedChild: "Lærke",
      }),
    );
    expect(pickedHtml).not.toContain("Planlagt ind");
    expect(
      formatSleepIntervalsSummary([{ start: "12:15", end: null }], "13:00"),
    ).toBe("Sover nu (startet 12:15 · 45 min indtil nu)");
    expect(annotateLurTextWithDuration("Lur fra 12:15", true, "12:15")).toBe(
      "Sover nu (startet 12:15 · 0 min indtil nu)",
    );
  });

  it("shows stue birthdays in Komme & Gå for daycare-only and resets hidden subTab on child switch", async () => {
    const { channelProps } = buildChannelTestFixtures();
    const sfoHtml = renderToString(
      h(AulaChannelsTab, {
        ...channelProps,
        selectedChild: "Lærke",
        activeSubTab: "sfo",
      }),
    );
    expect(sfoHtml).toContain("Fødselsdage på stuen");
    expect(sfoHtml).toContain("Clara V (Lærke)");
    expect(sfoHtml).toContain("Stuesamtale");

    const onChangeSubTab = vi.fn();
    await withDom(async (root) => {
      render(
        h(AulaChannelsTab, {
          ...channelProps,
          selectedChild: "Lærke",
          activeSubTab: "skema",
          onChangeSubTab,
        }),
        root as unknown as Element,
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(onChangeSubTab).toHaveBeenCalledWith("indbakke");
      expect(nodeText(root)).not.toContain("Ugeskema");
    });
  });

  it("classifies neutral daycare child per-child alongside school sibling and returns neutral mixed copy", () => {
    const { dcPresence, stormLesson, stormPlan } = buildChannelTestFixtures();
    const lessons = [stormLesson];
    const ugeplaner = [stormPlan];
    expect(
      isChildDaycare({
        child: DAYCARE_NEUTRAL,
        lessons,
        ugeplaner,
        presence: [dcPresence],
        hasScopePresenceOrPosts: true,
      }),
    ).toBe(true);
    expect(
      isChildDaycare({
        child: SCHOOL_SIBLING,
        lessons,
        ugeplaner,
        presence: [],
      }),
    ).toBe(false);
    expect(
      resolvePresenceScope({
        selectedChild: "ALL",
        childrenList: [DAYCARE_NEUTRAL, SCHOOL_SIBLING],
        lessons,
        ugeplaner,
        presence: [dcPresence],
      }),
    ).toBe("mixed");
    expect(resolveScopeDayCopy("mixed")).toEqual({
      todayLabel: "Dagen i dag",
      nextDayLabel: "Næste hverdag",
      placeLabel: "Dagen i dag",
    });
  });

  it("reveals seen inbox items temporarily without clearing seenKeys, shows publishedAt, and supports shared search + highlight", async () => {
    const { th0, post0 } = buildSeenSearchFixtures();
    expect(
      renderToString(
        h(InboxThreadCard, {
          th: th0,
          focused: false,
          expanded: false,
          isSeen: true,
          setCardRef: noop,
          onToggleExpand: noop,
          onMarkSeen: noop,
        }),
      ),
    ).toContain("30/11-2026 kl. 11:00");
    expect(
      renderToString(
        h(InboxPostCard, {
          post: post0,
          focused: false,
          expanded: false,
          scanningId: null,
          setCardRef: noop,
          onToggleExpand: noop,
          onMarkSeen: noop,
          onScanAtt: noop,
          onOpenUrl: noop,
        }),
      ),
    ).toContain("1/12-2026 kl. 09:15");

    const onClearSeen = vi.fn();
    await withDom(async (root) => {
      render(
        h(SilentInboxSection, {
          threads: [{ ...th0, childName: "Lærke" }],
          posts: [post0],
          seenKeys: ["th:th-seen", "post:p-seen"],
          selectedChild: "Lærke",
          onMarkSeen: noop,
          onClearSeen,
          onScanAttachment: async () => {},
          onOpenUrl: noop,
        }),
        root as unknown as Element,
      );
      await new Promise((r) => setTimeout(r, 15));
      expect(nodeText(root)).toContain(
        "Åbnes privat - Aula markerer ikke beskeden som læst",
      );
      expect(nodeText(root)).not.toContain("Fælles info om julefest");
      await tapButton(root, "Vis alle (2)");
      expect(onClearSeen).not.toHaveBeenCalled();
      expect(nodeText(root)).toContain("Fælles info om julefest");
      expect(nodeText(root)).toContain("Tur i skoven");
    });

    const sharedState = {
      threads: [th0],
      posts: [post0],
      ugeplaner: [],
      actions: [],
      children: [DAYCARE_NEUTRAL],
    };
    expect(
      searchLocalAulaState(sharedState, "julefest", "Lærke", 20, false),
    ).toHaveLength(0);
    const sharedHits = searchLocalAulaState(
      sharedState,
      "julefest",
      "Lærke",
      20,
      true,
    );
    expect(sharedHits).toHaveLength(1);
    expect(
      renderToString(
        h(AulaLocalSearchBar, {
          query: "julefest",
          hits: sharedHits,
          onChangeQuery: noop,
          onSelectHit: noop,
          selectedChild: "Lærke",
          includeShared: true,
          onToggleIncludeShared: noop,
        }),
      ),
    ).toContain("Inkl. fælles");

    const onOpenSource = vi.fn();
    await withDom(async (root) => {
      render(
        h(AulaChannelsTab, {
          ...DEMO,
          todayIso: TODAY,
          childrenList: [SCHOOL_SIBLING],
          presence: [],
          ugeplaner: [],
          threads: [th0],
          posts: [],
          lessons: [
            {
              child: "Storm",
              date: TODAY,
              subject: "Dansk",
              note: "08:00-09:30",
            },
          ],
          meetings: [],
          birthdays: [],
          seenKeys: [],
          selectedChild: "ALL",
          onOpenSource,
          onMarkSeen: noop,
          onScanAttachment: async () => {},
          onOpenUrl: noop,
        }),
        root as unknown as Element,
      );
      await new Promise((r) => setTimeout(r, 15));
      const inp = findTags(root, "INPUT")[0];
      if (inp) {
        inp.value = "nissehue";
        inp.on.input?.[0]?.call(inp, {
          type: "input",
          currentTarget: inp,
          target: inp,
        });
      }
      await new Promise((r) => setTimeout(r, 15));
      await tapButton(root, "Fælles info om julefest");
      expect(onOpenSource).toHaveBeenCalledTimes(1);
      const [, srcArg] = onOpenSource.mock.calls[0] ?? [];
      expect(srcArg?.focusQuote).toBe("nissehue");
      expect(srcArg?.aulaTarget?.highlightQuery).toBe("nissehue");
    });
  });

  it("renders inline overrideReason/vikarText, child-scoped warnings, Hele dagen, and daycare box label in Skema", () => {
    const dcPres = normalizePresence(
      { status: 3, entryTime: "07:45:00", exitTime: "15:30:00" },
      DAYCARE_NEUTRAL,
    );
    const lessons = [
      {
        child: "Storm",
        date: TODAY,
        subject: "MAT",
        note: "08:00-09:30 · Vikar: Hanne",
      },
      { child: "Storm", date: TODAY, subject: "Skovtur", note: "Heldags" },
    ];
    const ugeplaner = [
      {
        id: "u-storm",
        childId: SCHOOL_SIBLING.id,
        childName: "Storm",
        weekKey: "denne_uge" as const,
        isoWeek: "2026-W49",
        provider: "EasyIQ",
        plainText: "Temauge i 0.A",
        sections: [{ heading: "Mandag", body: "Temauge" }],
        contentHash: "h-u",
      },
    ];
    const html = renderToString(
      h(ScheduleMeetingsSection, {
        lessons,
        meetings: [],
        birthdays: [],
        matchesChild: () => true,
        presence: [dcPres],
        ugeplaner,
        todayIso: TODAY,
        nowTime: "08:00",
        childOrder: ["Lærke", "Storm"],
      }),
    );
    expect(html).toContain("Hele dagen");
    expect(html).not.toContain("Dagsbanner");
    expect(html).toContain("Vikar: Hanne");
    expect(html).toContain("Storm: Temauge — fast skema afviger");
    expect(html).toContain("Planlagt tid · Komme &amp; Gå");
    expect(html).not.toContain('title="Vikar: Hanne"');

    const view = buildSkemaWeekView(lessons.slice(0, 1), TODAY, "08:00", {
      ugeplaner,
      persistHistory: false,
    });
    const skemaHtml = renderToString(h(AulaSkemaCard, { model: view }));
    expect(skemaHtml).toContain("Storm: Temauge — fast skema afviger");
    expect(skemaHtml).not.toContain('title="Temauge');
  });
});
