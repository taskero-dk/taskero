import { h } from "preact";
import renderToString from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { buildSkemaWeekView } from "../src/components/AulaScheduleSection.tsx";
import {
  AulaSkemaCard,
  splitDayBannerLessons,
} from "../src/components/AulaSkemaCard.tsx";
import type {
  AulaChild,
  AulaThreadItem,
  ChildPresence,
  UgeplanDocument,
} from "../src/types.ts";

const mkChild = (id: string, firstName: string, cls: string): AulaChild => ({
  id,
  userId: `u-${id}`,
  profileId: `p-${id}`,
  name: `${firstName} Lind`,
  firstName,
  institutionName: "Nordskolen",
  institutionCode: "NS1",
  className: cls,
  classGroupId: `g-${cls}`,
});

const FREJA = mkChild("3", "Freja", "5A");
const ALMA = mkChild("1", "Alma", "2A");
const EMIL = mkChild("2", "Emil", "0B");

const lsn = (
  child: string | undefined,
  date: string,
  subject: string,
  note: string,
) => ({ ...(child ? { child } : {}), date, subject, note });

const mkDoc = (p: Partial<UgeplanDocument>): UgeplanDocument => ({
  id: p.id ?? "doc-1",
  childId: p.childId ?? "1",
  childName: p.childName ?? "Alma",
  weekKey: p.weekKey ?? "denne_uge",
  isoWeek: p.isoWeek ?? "2026-W49",
  provider: p.provider ?? "EasyIQ",
  plainText: p.plainText ?? "",
  sections: p.sections ?? [],
  contentHash: p.contentHash ?? "h1",
});

const mkThread = (p: Partial<AulaThreadItem>): AulaThreadItem => ({
  threadId: p.threadId ?? "t-1",
  latestMessageId: p.latestMessageId ?? "m-1",
  subject: p.subject ?? "Info",
  bodyText: p.bodyText ?? "",
  childName: p.childName ?? "Alma",
  sender: p.sender ?? "Freja",
  publishedAt: p.publishedAt ?? "2026-11-29T18:00:00Z",
  isSensitive403: false,
  unreadInAula: false,
  actionable: true,
  takeaway: "",
  isMenu: false,
  attachments: [],
  contentHash: p.contentHash ?? "h-t-1",
});

const mkPresence = (over: Partial<ChildPresence>): ChildPresence => ({
  childId: FREJA.id,
  childName: "Freja",
  statusCode: 3,
  statusLabel: "Til stede",
  location: null,
  checkInTime: "08:00",
  checkOutTime: null,
  entryTime: null,
  exitTime: null,
  exitWith: null,
  selfDeciderStartTime: null,
  selfDeciderEndTime: null,
  spareTimeActivity: null,
  comment: null,
  isPickedUp: false,
  ...over,
});

describe("Per-child Ugeskema sub-cards, EasyIQ doc-exception filter & Dagsbanner", () => {
  it("renders separate per-child sub-cards in deterministic childOrder without interleaving", () => {
    const lessons = [
      // Monday: Emil starts earliest (08:00), Alma next (08:30), Freja latest (09:00)
      lsn("Emil", "2026-11-30", "MAT", "08:00-09:30 · 4"),
      lsn("Alma", "2026-11-30", "DAN", "08:30-10:00 · 12"),
      lsn("Alma", "2026-11-30", "Udflugt", "10:15-13:30"),
      lsn("Freja", "2026-11-30", "ENG", "09:00-10:30 · 21"),
      lsn(undefined, "2026-11-30", "Fælles samling", "13:15-13:45"),
      // Tuesday: only Alma & Emil (even though Freja absent, color indices stay stable)
      lsn("Emil", "2026-12-01", "MUS", "08:00-08:45 · Musik"),
      lsn("Alma", "2026-12-01", "DAN", "10:00-11:30 · 12"),
    ];
    const view = buildSkemaWeekView(lessons, "2026-11-30", "07:45", {
      childOrder: ["Freja", "Alma", "Emil"],
      presence: [
        mkPresence({
          childId: FREJA.id,
          childName: "Freja",
          selfDeciderStartTime: "14:30",
        }),
      ],
      persistHistory: false,
    });
    expect(view.multiChild).toBe(true);
    expect(view.childOrder).toEqual(["Freja", "Alma", "Emil"]);
    expect(view.thisWeek.days[0]?.childSpans.map((s) => s.child)).toEqual([
      "Freja",
      "Alma",
      "Emil",
      "Skema",
    ]);
    expect(view.thisWeek.days[1]?.childSpans.map((s) => s.child)).toEqual([
      "Alma",
      "Emil",
    ]);

    const html = renderToString(h(AulaSkemaCard, { model: view }));
    const monStart = html.indexOf('data-skema-day="2026-11-30"');
    const tueStart = html.indexOf('data-skema-day="2026-12-01"');
    const monHtml = html.slice(monStart, tueStart);

    // Day header shows day label without cramming child span badges before sub-cards
    const firstCard = monHtml.indexOf('data-skema-child="Freja"');
    const monHeader = monHtml.slice(0, firstCard);
    expect(monHeader).toContain("Mandag 30. nov");
    expect(monHeader).not.toContain("08:00–09:30");
    expect(monHeader).not.toContain("09:00–10:30");

    // Deterministic Freja -> Alma -> Emil -> Fælles order, grouped without interleaving
    const iFreja = monHtml.indexOf('data-skema-child="Freja"');
    const iAlma = monHtml.indexOf('data-skema-child="Alma"');
    const iEmil = monHtml.indexOf('data-skema-child="Emil"');
    const iFb = monHtml.indexOf('data-skema-child="Fælles"');
    expect(iFreja).toBeGreaterThan(0);
    expect(iFreja).toBeLessThan(iAlma);
    expect(iAlma).toBeLessThan(iEmil);
    expect(iEmil).toBeLessThan(iFb);

    // Sub-card header shows span & Gå-selv, banners have no "Alma:" prefix, rows have no "[Alma]"
    expect(monHtml.slice(iFreja, iAlma)).toContain(
      "09:00–10:30 · Gå-selv 14:30",
    );
    const almaCard = monHtml.slice(iAlma, iEmil);
    expect(almaCard).toContain("08:30–13:30");
    expect(almaCard).toContain("Dagsbanner");
    expect(almaCard).toContain("Udflugt");
    expect(almaCard).not.toContain("Alma: Udflugt");
    expect(almaCard).toContain("08:30–10:00 · Dansk · lok. 12");
    expect(almaCard).toContain("border-pine-border");

    // Tuesday keeps Alma's stable pine accent even though Freja has no lessons on Tuesday
    const tueHtml = html.slice(tueStart);
    expect(tueHtml.indexOf('data-skema-child="Alma"')).toBeLessThan(
      tueHtml.indexOf('data-skema-child="Emil"'),
    );
    expect(tueHtml).toContain("border-pine-border");

    // Fallback alphabetical Danish order when childOrder is omitted still never flips across days
    const alphaView = buildSkemaWeekView(lessons, "2026-11-30", "07:45", {
      persistHistory: false,
    });
    expect(alphaView.thisWeek.days[0]?.childSpans.map((s) => s.child)).toEqual([
      "Alma",
      "Emil",
      "Freja",
      "Skema",
    ]);

    // Single-child mode keeps compact flat layout without per-child sub-cards
    const singleView = buildSkemaWeekView(
      [lsn("Alma", "2026-11-30", "DAN", "08:30-10:00 · 12")],
      "2026-11-30",
      "07:45",
      { persistHistory: false },
    );
    expect(singleView.multiChild).toBe(false);
    expect(
      renderToString(h(AulaSkemaCard, { model: singleView })),
    ).not.toContain("data-skema-child=");

    // AulaChannelsTab wires childrenList order into ScheduleMeetingsSection -> Ugeskema
    const tabHtml = renderToString(
      h(AulaChannelsTab, {
        todayIso: "2026-11-30",
        childrenList: [FREJA, ALMA, EMIL],
        presence: [],
        ugeplaner: [],
        threads: [],
        posts: [],
        lessons: lessons.filter((l) => Boolean(l.child)),
        meetings: [],
        birthdays: [],
        actions: [],
        seenKeys: [],
        selectedChild: "ALL",
        activeSubTab: "skema",
        onMarkSeen: () => {},
        onScanAttachment: async () => {},
        onOpenUrl: () => {},
      }),
    );
    expect(tabHtml.indexOf('data-skema-child="Freja"')).toBeGreaterThan(0);
    expect(tabHtml.indexOf('data-skema-child="Freja"')).toBeLessThan(
      tabHtml.indexOf('data-skema-child="Alma"'),
    );
  });

  it("ignores polite EasyIQ PDF notes while matching explicit date+subject ugeplan doc exceptions", () => {
    const skema = [
      lsn("Alma", "2026-11-30", "DAN", "08:00-09:30 · 12"),
      lsn("Alma", "2026-11-30", "MAT", "09:50-11:20 · 12"),
      lsn("Alma", "2026-12-01", "DAN", "08:00-09:30 · 12"),
      lsn("Alma", "2026-12-01", "IDR", "10:00-11:30 · Hal"),
      lsn("Emil", "2026-11-30", "DAN", "08:00-09:30 · 4"),
    ];
    const politePdfDoc = mkDoc({
      childName: "Alma",
      sections: [
        { heading: "Ugens info", body: "Se vedhæftede pdf for detaljer." },
        { heading: "Mandag", body: "Dansk læsning og Matematik." },
        { heading: "Tirsdag", body: "Dansk og Idræt i hallen." },
      ],
    });
    const cleanView = buildSkemaWeekView(skema, "2026-11-30", "07:45", {
      ugeplaner: [politePdfDoc],
      persistHistory: false,
    });
    expect(cleanView.thisWeek.deviationCount).toBe(0);
    expect(cleanView.thisWeek.warnings).toEqual([]);
    expect(
      cleanView.thisWeek.days
        .flatMap((d) => d.lessons)
        .some((l) => l.overriddenByUgeplan),
    ).toBe(false);

    // Undated exception emits week banner only — never wildcard-taints lessons across days
    const undatedMsg = mkThread({
      threadId: "t-undated",
      subject: "Info",
      bodyText: "Dansk udgår ved temadage — se vedhæftede bilag.",
    });
    const undatedView = buildSkemaWeekView(skema, "2026-11-30", "07:45", {
      threads: [undatedMsg],
      persistHistory: false,
    });
    expect(undatedView.thisWeek.warnings).toEqual([
      { kind: "doc_exception", text: "Udgår · se årgangsplan / dokument" },
    ]);
    expect(undatedView.thisWeek.deviationCount).toBe(0);

    // Explicit date + subject marks ONLY that child's matching lesson on that day
    const explicitMsg = mkThread({
      threadId: "t-explicit",
      subject: "Ændring mandag",
      bodyText: "Mandag 30. nov: Dansk udgår, se årgangsplan.",
    });
    const hitView = buildSkemaWeekView(skema, "2026-11-30", "07:45", {
      threads: [explicitMsg],
      persistHistory: false,
    });
    expect(hitView.thisWeek.deviationCount).toBe(1);
    const monAlmaDan = hitView.thisWeek.days[0]?.lessons.find(
      (l) => l.child === "Alma" && l.subject === "Dansk",
    );
    const monEmilDan = hitView.thisWeek.days[0]?.lessons.find(
      (l) => l.child === "Emil" && l.subject === "Dansk",
    );
    const tueAlmaDan = hitView.thisWeek.days[1]?.lessons.find(
      (l) => l.child === "Alma" && l.subject === "Dansk",
    );
    expect(monAlmaDan?.overriddenByUgeplan).toBe(true);
    expect(monEmilDan?.overriddenByUgeplan).toBeFalsy();
    expect(tueAlmaDan?.overriddenByUgeplan).toBeFalsy();
  });

  it("keeps routine 90-min Børnehaveklasse overlapping Pædagog out of Dagsbanner, while keeping 180-min Bio excursion", () => {
    const routineLessons = [
      lsn("Emil", "2026-11-30", "BHK", "10:00-11:30 · 0B"),
      lsn("Alma", "2026-11-30", "PÆD", "10:00-10:45 · 2A"),
      lsn("Emil", "2026-12-01", "Bio tur i byen", "10:00-13:00"),
      lsn("Emil", "2026-12-01", "MAT", "08:00-09:30 · 0B"),
    ];
    const view = buildSkemaWeekView(routineLessons, "2026-11-30", "07:45", {
      persistHistory: false,
    });
    const mon = view.thisWeek.days[0];
    const tue = view.thisWeek.days[1];
    expect(mon?.banners).toHaveLength(0);
    expect(mon?.lessons.map((l) => l.subject)).toEqual([
      "Pædagog",
      "Børnehaveklasse",
    ]);
    expect(tue?.banners.map((b) => b.subject)).toEqual(["Bio tur i byen"]);
    expect(tue?.lessons.map((l) => l.subject)).toEqual(["Matematik"]);

    const html = renderToString(h(AulaSkemaCard, { model: view }));
    const monHtml = html.slice(
      html.indexOf('data-skema-day="2026-11-30"'),
      html.indexOf('data-skema-day="2026-12-01"'),
    );
    expect(monHtml).not.toContain("Dagsbanner");
    expect(monHtml).toContain("10:00–11:30 · Børnehaveklasse");
    const tueHtml = html.slice(html.indexOf('data-skema-day="2026-12-01"'));
    expect(tueHtml).toContain("Dagsbanner");
    expect(tueHtml).toContain("Bio tur i byen");

    const direct = splitDayBannerLessons([
      {
        child: "Emil",
        date: "2026-11-30",
        subject: "Børnehaveklasse",
        startTime: "10:00",
        endTime: "11:30",
        location: null,
        isVikar: false,
        vikarText: null,
        isCancelled: false,
        timeLabel: "10:00–11:30",
        locationLabel: null,
      },
      {
        child: "Emil",
        date: "2026-11-30",
        subject: "Pædagog",
        startTime: "10:00",
        endTime: "10:45",
        location: null,
        isVikar: false,
        vikarText: null,
        isCancelled: false,
        timeLabel: "10:00–10:45",
        locationLabel: null,
      },
    ]);
    expect(direct.banners).toHaveLength(0);
    expect(direct.lessons).toHaveLength(2);
  });
});
