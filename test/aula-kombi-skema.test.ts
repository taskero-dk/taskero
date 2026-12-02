import { h } from "preact";
import renderToString from "preact-render-to-string";
import { afterEach, describe, expect, it } from "vitest";
import { parseCalendarEventsAndMeetings } from "../src/aula/aula-calendar-parser.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import {
  buildSkemaWeekView,
  ScheduleMeetingsSection,
  WEEK_LESSONS_STORAGE_KEY,
} from "../src/components/AulaScheduleSection.tsx";
import { AulaSkemaCard } from "../src/components/AulaSkemaCard.tsx";
import type {
  AulaChild,
  AulaThreadItem,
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
const ALMA = mkChild("1", "Alma", "3A");
const EMIL = mkChild("2", "Emil", "1B");
const lsn = (child: string, date: string, subject: string, note: string) => ({
  child,
  date,
  subject,
  note,
});
const mkEv = (
  id: string,
  title: string,
  date: string,
  s: string,
  e: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  type: "lesson",
  title,
  startDateTime: `${date}T${s}:00+01:00`,
  endDateTime: `${date}T${e}:00+01:00`,
  belongsToProfiles: [ALMA.id],
  ...extra,
});
const mkDoc = (p: Partial<UgeplanDocument>): UgeplanDocument => ({
  id: p.id ?? "doc-1",
  childId: p.childId ?? "1",
  childName: p.childName ?? "Alma",
  weekKey: p.weekKey ?? "denne_uge",
  isoWeek: p.isoWeek ?? "2026-W49",
  provider: p.provider ?? "Meebook",
  plainText: p.plainText ?? "",
  sections: p.sections ?? [],
  contentHash: p.contentHash ?? "h1",
});

const ORIG_LS = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
afterEach(() => {
  if (ORIG_LS) Object.defineProperty(globalThis, "localStorage", ORIG_LS);
  else delete (globalThis as Record<string, unknown>).localStorage;
});

function installStorage() {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear(),
    },
  });
  return store;
}

describe("Kombi-skema, Dagsbanner, uge-historik & samtale-frister", () => {
  it("overlays Ugeplan onto Skoleskema in blue italic with deviation count", () => {
    const lessons = [
      lsn("Alma", "2026-11-30", "DAN", "08:00-09:30 · 12"),
      lsn("Alma", "2026-11-30", "MAT", "09:50-11:20 · 12"),
      lsn("Alma", "2026-12-01", "ENG", "12:00-12:45 · 12"),
    ];
    const ugeplaner = [
      mkDoc({
        sections: [
          {
            heading: "Mandag",
            body: "08:00-09:30: BIL\nSvømning i stedet for Matematik",
          },
        ],
      }),
    ];
    const view = buildSkemaWeekView(lessons, "2026-11-30", "08:00", {
      ugeplaner,
      persistHistory: false,
    });
    expect(view.thisWeek.deviationCount).toBe(2);
    const mon = view.thisWeek.days[0];
    expect(mon?.lessons[0]?.overriddenByUgeplan).toBe(true);
    expect(mon?.lessons[0]?.displaySubject).toBe("Billedkunst");
    expect(mon?.lessons[1]?.overriddenByUgeplan).toBe(true);
    expect(mon?.lessons[1]?.displaySubject).toBe("Svømning");
    expect(view.thisWeek.days[1]?.lessons[0]?.overriddenByUgeplan).toBeFalsy();

    const html = renderToString(h(AulaSkemaCard, { model: view }));
    expect(html).toContain("2 afvigelser fra ugeplan");
    expect(html).toContain("text-pine dark:text-ok italic");
    expect(html).toContain("08:00–09:30 · Billedkunst");
    expect(html).toContain("09:50–11:20 · Svømning");
  });

  it("emits theme-week, silent missing-Idræt, and årgangsplan PDF banners", () => {
    const skema = [
      lsn("Alma", "2026-11-30", "DAN", "08:00-09:30"),
      lsn("Alma", "2026-12-01", "IDR", "10:00-11:30"),
      lsn("Alma", "2026-12-04", "SVØ", "08:30-10:00"),
    ];
    const docThread: AulaThreadItem = {
      threadId: "th-1",
      latestMessageId: "m-1",
      subject: "Svømning aflyst — årgangsplan",
      bodyText: "Svømning udgår fredag d. 4/12, se vedhæftede årgangsplan PDF.",
      childName: "Alma",
      sender: "Freja",
      publishedAt: "2026-11-29T10:00:00+01:00",
      isSensitive403: false,
      unreadInAula: false,
      actionable: true,
      takeaway: "",
      isMenu: false,
      attachments: [
        {
          id: "a1",
          name: "aargangsplan.pdf",
          kind: "pdf",
          url: "https://aula.dk/f.pdf",
        },
      ],
      contentHash: "h-th-1",
    };
    const silentPeDoc = mkDoc({
      provider: "MinUddannelse",
      sections: [
        { heading: "Mandag", body: "Vi arbejder med læsning." },
        { heading: "Tirsdag", body: "Matematik og værksted." },
        { heading: "Onsdag", body: "Engelsk og bibliotek i 3. time." },
      ],
    });
    const peView = buildSkemaWeekView(skema, "2026-11-30", "08:00", {
      ugeplaner: [silentPeDoc],
      threads: [docThread],
      persistHistory: false,
    });
    expect(peView.thisWeek.warnings.map((w) => w.text)).toEqual([
      "Ingen idræt i ugeplanen",
      "Udgår · se årgangsplan / dokument",
    ]);
    const peHtml = renderToString(h(AulaSkemaCard, { model: peView }));
    expect(peHtml).toContain("Ingen idræt i ugeplanen");
    expect(peHtml).toContain("Udgår · se årgangsplan / dokument");

    const themeDoc = mkDoc({
      sections: [{ heading: "Mandag", body: "Fordybelsesuge!" }],
    });
    const tv = buildSkemaWeekView(skema, "2026-11-30", "08:00", {
      ugeplaner: [themeDoc],
      persistHistory: false,
    });
    expect(tv.thisWeek.warnings.map((w) => w.text)).toEqual([
      "Temauge — fast skema afviger",
    ]);
    expect(renderToString(h(AulaSkemaCard, { model: tv }))).toContain(
      "Temauge — fast skema afviger",
    );
  });

  it("lifts Heldags, >= 3h blocks, and cross-cutting > 60m overlaps into Dagsbanner", () => {
    const parsed = parseCalendarEventsAndMeetings({
      todayIso: "2026-11-30",
      children: [ALMA],
      events: [
        mkEv("e1", "Trivselsdag", "2026-11-30", "00:00", "23:59", {
          type: "event",
          allDay: true,
        }),
        mkEv("e2", "DAN", "2026-11-30", "08:00", "09:30"),
        mkEv("e3", "Teaterbesøg", "2026-12-01", "08:30", "12:00"),
        mkEv("e4", "Juleværksted", "2026-12-02", "08:30", "10:00"),
        mkEv("e5", "MAT", "2026-12-02", "09:00", "09:45"),
      ],
    });
    const view = buildSkemaWeekView(parsed.lessons, "2026-11-30", "08:00", {
      persistHistory: false,
    });
    const [mon, tue, wed] = view.thisWeek.days;
    expect(mon?.banners.map((b) => b.subject)).toEqual(["Trivselsdag"]);
    expect(mon?.childSpans[0]?.label).toBe("08:00–09:30");
    expect(mon?.lessons.map((l) => l.subject)).toEqual(["Dansk"]);
    expect(tue?.banners.map((b) => b.subject)).toEqual(["Teaterbesøg"]);
    expect(wed?.banners.map((b) => b.subject)).toEqual(["Juleværksted"]);
    expect(wed?.lessons.map((l) => l.subject)).toEqual(["Matematik"]);

    const html = renderToString(h(AulaSkemaCard, { model: view }));
    for (const s of [
      "Dagsbanner",
      "Trivselsdag",
      "Heldags",
      "Teaterbesøg",
      "Juleværksted",
    ]) {
      expect(html).toContain(s);
    }
  });

  it("retains Mon..Fri history in taskero_week_lessons_v1 while preserving weekend switch & SSR", () => {
    const store = installStorage();
    const monToFri = [
      lsn("Alma", "2026-11-30", "DAN", "08:00-09:30"),
      lsn("Alma", "2026-12-01", "MAT", "08:00-09:30"),
      lsn("Alma", "2026-12-02", "ENG", "08:00-09:30"),
      lsn("Emil", "2026-11-30", "MUS", "09:00-10:00"),
      lsn("Alma", "2026-12-07", "HIS", "08:00-09:30"),
    ];
    buildSkemaWeekView(monToFri, "2026-11-30", "08:30");
    expect(store.get(WEEK_LESSONS_STORAGE_KEY)).toContain('"2026-W49"');

    const wedHtml = renderToString(
      h(ScheduleMeetingsSection, {
        lessons: monToFri.filter((l) => l.date >= "2026-12-02"),
        meetings: [],
        birthdays: [],
        matchesChild: (n) => n === "Alma",
        todayIso: "2026-12-02",
        nowTime: "09:00",
      }),
    );
    expect(wedHtml).toContain("Mandag 30. nov");
    expect(wedHtml).toContain("Tirsdag 1. dec");
    expect(wedHtml).toContain("Onsdag 2. dec");
    expect(store.get(WEEK_LESSONS_STORAGE_KEY)).toContain('"Emil"');

    const sat = buildSkemaWeekView(
      [lsn("Alma", "2026-12-07", "HIS", "08:00-09:30")],
      "2026-12-05",
      "11:00",
    );
    expect(sat.defaultWeek).toBe("naeste_uge");
    expect(sat.thisWeek.days.length).toBeGreaterThanOrEqual(2);

    delete (globalThis as Record<string, unknown>).localStorage;
    const ssr = buildSkemaWeekView(
      [lsn("Alma", "2026-11-30", "DAN", "08:00-09:30")],
      "2026-11-30",
      "08:00",
    );
    expect(ssr.thisWeek.days).toHaveLength(1);
  });

  it("extracts earlier svarfrist actions from Skole-hjem-samtale and holiday descriptions", () => {
    const parsed = parseCalendarEventsAndMeetings({
      todayIso: "2026-11-30",
      children: [ALMA, EMIL],
      events: [
        mkEv("m1", "Skole-hjem-samtale", "2026-12-10", "15:00", "15:20", {
          type: "school_home_meeting",
          description: "<p>Udfyld samtaleark i Aula senest d. 4/12.</p>",
        }),
        mkEv("h1", "Juleferie", "2026-12-21", "00:00", "23:59", {
          type: "event",
          description: "Ferieregistrering i SFO senest 5/12.",
          belongsToProfiles: [EMIL.id],
        }),
      ],
    });
    expect(parsed.calendarActions).toHaveLength(2);
    const almaAct = parsed.calendarActions.find((a) => a.child === "Alma");
    expect(almaAct?.type).toBe("svarfrist");
    expect(almaAct?.deadline).toBe("2026-12-04");
    expect(almaAct?.date).toBe("2026-12-10");
    expect(almaAct?.title.toLowerCase()).toContain("samtaleark");

    const emilAct = parsed.calendarActions.find((a) => a.child === "Emil");
    expect(emilAct?.type).toBe("svarfrist");
    expect(emilAct?.deadline).toBe("2026-12-05");
    expect(emilAct?.title).toContain("Juleferie");

    const tabHtml = renderToString(
      h(AulaChannelsTab, {
        todayIso: "2026-11-30",
        childrenList: [ALMA],
        presence: [],
        ugeplaner: [
          mkDoc({
            sections: [{ heading: "Mandag", body: "Temauge" }],
          }),
        ],
        threads: [],
        posts: [],
        lessons: [lsn("Alma", "2026-11-30", "DAN", "08:00-09:30")],
        meetings: [],
        birthdays: [],
        actions: [],
        seenKeys: [],
        selectedChild: "Alma",
        activeSubTab: "skema",
        onMarkSeen: () => {},
        onScanAttachment: async () => {},
        onOpenUrl: () => {},
      }),
    );
    expect(tabHtml).toContain("Temauge — fast skema afviger");
  });
});
