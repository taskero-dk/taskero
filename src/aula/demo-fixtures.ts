import {
  addDaysIso,
  buildTomorrowSummary,
  dedupeActions,
  deriveTimetableGearFallbacks,
  extractHeuristicActions,
  type TimetableLesson,
} from "skole-parser";
import type {
  AulaChild,
  AulaPostItem,
  AulaThreadItem,
  ChildPresence,
  ClassmateBirthday,
  LunchMenuNote,
  MeetingItem,
  TaskeroAppState,
  UgeplanDocument,
} from "../types.ts";
import { getIsoWeekString } from "./aula-text-utils.ts";
import { buildDemoSfoHistory } from "./sfo-timeline.ts";
import { CURRENT_ATTRIBUTION_SCHEMA_VERSION } from "./sync-state-persistence.ts";

export function buildDemoState(todayIso: string): TaskeroAppState {
  const tomorrowIso = addDaysIso(todayIso, 1);
  const nextTueIso = addDaysIso(todayIso, 5);
  const nextThuIso = addDaysIso(todayIso, 7);
  const nextFriIso = addDaysIso(todayIso, 8);
  const bdayIso = addDaysIso(todayIso, 23);
  const rsvpIso = addDaysIso(todayIso, 14);
  const nowDate = new Date(`${todayIso}T12:00:00Z`);
  const nextDate = new Date(nowDate.getTime() + 7 * 86_400_000);
  const thisWeek = getIsoWeekString(nowDate);
  const nextWeek = getIsoWeekString(nextDate);

  const children: AulaChild[] = [
    {
      id: "demo-c1",
      userId: "demo-u1",
      profileId: "demo-p1",
      name: "Emil Hansen",
      firstName: "Emil",
      institutionName: "Birkehøj Skole & Solstuen SFO",
      institutionCode: "DEMO01",
      className: "0.A",
      classGroupId: "demo-g1",
    },
    {
      id: "demo-c2",
      userId: "demo-u2",
      profileId: "demo-p2",
      name: "Freja Hansen",
      firstName: "Freja",
      institutionName: "Birkehøj Skole",
      institutionCode: "DEMO01",
      className: "2.B",
      classGroupId: "demo-g2",
    },
  ];

  const presence: ChildPresence[] = [
    {
      childId: "demo-c1",
      childName: "Emil",
      statusCode: 8,
      statusLabel: "Hentet / Gået",
      location: "Legeplads",
      checkInTime: "07:55",
      checkOutTime: "15:40",
      exitTime: "16:00",
      exitWith: "Mor/Far",
      selfDeciderStartTime: null,
      selfDeciderEndTime: null,
      spareTimeActivity: "Krea-værksted",
      comment: "God dag i SFO",
      isPickedUp: true,
    },
    {
      childId: "demo-c2",
      childName: "Freja",
      statusCode: 3,
      statusLabel: "Til stede",
      location: "SFO Nord",
      checkInTime: "08:00",
      checkOutTime: null,
      exitTime: "15:30",
      exitWith: null,
      selfDeciderStartTime: "14:45",
      selfDeciderEndTime: "16:00",
      spareTimeActivity: "Fodbold på banen",
      comment: "Gå-selv aftale aktiv",
      isPickedUp: false,
    },
  ];

  const lessons: TimetableLesson[] = [
    { child: "Emil", date: tomorrowIso, subject: "Idræt", note: "09:45-11:15" },
    {
      child: "Freja",
      date: tomorrowIso,
      subject: "Matematik",
      note: "08:15-09:45",
    },
    {
      child: "Freja",
      date: tomorrowIso,
      subject: "Idræt",
      note: "11:30-13:00",
    },
    {
      child: "Freja",
      date: nextTueIso,
      subject: "Svømning",
      note: "10:00-11:30",
    },
  ];

  const emilUgeText = [
    `Juleklippedag fredag (${tomorrowIso}). Medbring guf til fællesbord og ekstra stol. Ingen idræt fredag.`,
    "Læsebogen s. 118–120 hele ugen.",
  ].join("\n\n");

  const frejaUgeText = [
    `Matematik: Husk vinkelmåler i Frejas taske (${tomorrowIso}).`,
    `Månedsopgave i matematik afleveres senest ${nextThuIso}.`,
  ].join("\n\n");

  const ugeplaner: UgeplanDocument[] = [
    {
      id: "EasyIQ:demo-c1:denne_uge",
      childId: "demo-c1",
      childName: "Emil",
      weekKey: "denne_uge",
      isoWeek: thisWeek,
      provider: "EasyIQ",
      plainText: emilUgeText,
      sections: [{ heading: "Ugebrev (0.A)", body: emilUgeText }],
      contentHash: "demo-emil-this",
    },
    {
      id: "EasyIQ:demo-c2:denne_uge",
      childId: "demo-c2",
      childName: "Freja",
      weekKey: "denne_uge",
      isoWeek: thisWeek,
      provider: "EasyIQ",
      plainText: frejaUgeText,
      sections: [{ heading: "Ugeplan (2.B)", body: frejaUgeText }],
      contentHash: "demo-freja-this",
    },
    {
      id: "EasyIQ:demo-c2:naeste_uge",
      childId: "demo-c2",
      childName: "Freja",
      weekKey: "naeste_uge",
      isoWeek: nextWeek,
      provider: "EasyIQ",
      plainText: `Husk svømmetøj og håndklæde tirsdag ${nextTueIso}.`,
      sections: [
        { heading: "Næste uge (2.B)", body: `Svømning tirsdag ${nextTueIso}.` },
      ],
      contentHash: "demo-freja-next",
    },
  ];

  const threads: AulaThreadItem[] = [
    {
      threadId: "demo-th1",
      latestMessageId: "demo-m1",
      subject: "Skole-hjem samtaler i 2.B",
      sender: "Mette Lærer",
      publishedAt: `${todayIso}T09:15:00+01:00`,
      childName: "Freja",
      bodyText: `Husk at booke tid til skole-hjem samtale senest ${nextTueIso}.`,
      isSensitive403: false,
      unreadInAula: true,
      actionable: true,
      takeaway: "Book skole-hjem samtale",
      isMenu: false,
      attachments: [],
      contentHash: "demo-th1",
    },
    {
      threadId: "demo-th2",
      latestMessageId: "demo-m2",
      subject: "Tak for en dejlig båldag i går",
      sender: "Solstuen SFO",
      publishedAt: `${todayIso}T08:05:00+01:00`,
      childName: "Emil",
      bodyText:
        "Tak for sidst til alle! Vi havde en dejlig formiddag i skoven.",
      isSensitive403: false,
      unreadInAula: true,
      actionable: false,
      takeaway: "Ingen handling",
      isMenu: false,
      attachments: [],
      contentHash: "demo-th2",
    },
  ];

  const posts: AulaPostItem[] = [
    {
      postId: "demo-post1",
      title: "Salatbaren lukket i morgen + ekstra madpakke",
      author: "Kontoret",
      institution: "Birkehøj Skole",
      groups: ["Alle forældre"],
      publishedAt: `${todayIso}T11:20:00+01:00`,
      childName: "Freja",
      bodyText: `Salatbaren er lukket (${tomorrowIso}) pga. møde — husk ekstra madpakke. Ferie-registrering til juleferien senest ${nextFriIso}.`,
      isImportant: true,
      actionable: true,
      takeaway: "Salatbaren lukket – ekstra madpakke",
      isMenu: false,
      attachments: [],
      googleDocLinks: [],
      contentHash: "demo-post1",
    },
    {
      postId: "demo-post2",
      title: "Menuplan uge 48",
      author: "Birkehøj Madbod",
      institution: "Solstuen SFO",
      groups: ["Solstuen"],
      publishedAt: `${todayIso}T07:30:00+01:00`,
      bodyText:
        "Mandag: Kylling i karry · Tirsdag: Fiskefrikadeller · Onsdag: Pasta bolognese · Torsdag: Rugbrød · Fredag: Salatbar lukket.",
      isImportant: false,
      actionable: false,
      takeaway: "Madplan til orientering",
      isMenu: true,
      attachments: [],
      googleDocLinks: [],
      contentHash: "demo-post2",
    },
  ];

  const meetings: MeetingItem[] = [
    {
      id: "demo-meet1",
      title: "Skole-hjem-samtale (0.A)",
      childId: "demo-c1",
      childName: "Emil",
      booked: true,
      startIso: `${nextThuIso}T15:15:00+01:00`,
      endIso: `${nextThuIso}T15:30:00+01:00`,
      location: "Lokale 12",
      teacher: "Anne Lærer",
    },
    {
      id: "demo-meet2",
      title: "Skole-hjem-samtale (2.B)",
      childId: "demo-c2",
      childName: "Freja",
      booked: false,
      startIso: `${nextTueIso}T13:00:00+01:00`,
      endIso: `${nextTueIso}T16:30:00+01:00`,
      location: "Lokale 24",
      teacher: "Mette Lærer",
    },
  ];

  const birthdays: ClassmateBirthday[] = [
    {
      profileId: "demo-mate1",
      name: "Maja Lind",
      childName: "Emil",
      nextDateIso: bdayIso,
      daysUntil: 23,
      turningAge: 7,
    },
  ];

  const lunchMenus: LunchMenuNote[] = [
    {
      postId: "demo-post2",
      title: "Menuplan uge 48",
      institution: "Solstuen SFO",
      summary: "Torsdag: Rugbrød · Fredag: Salatbar lukket (ekstra madpakke)",
      publishedAt: `${todayIso}T07:30:00+01:00`,
    },
  ];

  const manualActions = extractHeuristicActions(
    [
      "Invitation til min 7 års fødselsdag",
      `d. ${bdayIso} kl. 10-12 Skovvej 12`,
      `SU. på 12345678 senest ${rsvpIso}.`,
      "Mange hilsner Maja",
      "",
      "Påmindelse om klassekassen: 200,- MobilePay 1234AB",
    ].join("\n"),
    { today: todayIso, child: "Emil", source: "photo" },
  );

  const actionSourceMap: Record<string, string> = {};
  const fromSource = (
    text: string,
    child: string,
    source: "prose" | "post",
    key: string,
  ) => {
    const items = extractHeuristicActions(text, {
      today: todayIso,
      child,
      source,
    });
    for (const a of items) actionSourceMap[a.id] = key;
    return items;
  };
  const extracted = [
    ...fromSource(emilUgeText, "Emil", "prose", "uge:EasyIQ:demo-c1:denne_uge"),
    ...fromSource(
      frejaUgeText,
      "Freja",
      "prose",
      "uge:EasyIQ:demo-c2:denne_uge",
    ),
    ...fromSource(threads[0]?.bodyText ?? "", "Freja", "prose", "th:demo-th1"),
    ...fromSource(posts[0]?.bodyText ?? "", "Freja", "post", "post:demo-post1"),
    ...manualActions,
  ];
  const fallbacks = deriveTimetableGearFallbacks(lessons, extracted);
  const actions = dedupeActions([...extracted, ...fallbacks]);

  return {
    mode: "demo",
    session: {
      connected: false,
      authMode: "none",
      expiresAt: null,
      lastApiVersion: 25,
    },
    children,
    presence,
    lessons,
    ugeplaner,
    threads,
    posts,
    meetings,
    birthdays,
    lunchMenus,
    actions,
    manualActions,
    checkedActionIds: [],
    seenItemKeys: [],
    chunkActionCache: {},
    attachmentTextCache: {},
    birthdayCache: {},
    notifiedActionKeys: [],
    selectedCalendarId: "demo-shared",
    autoCalendarSync: false,
    eveningWindowEnabled: true,
    backgroundSyncEnabled: true,
    lastCalendarSyncResult: null,
    attributionSchemaVersion: CURRENT_ATTRIBUTION_SCHEMA_VERSION,
    actionSourceMap,
    noiseProfile: { dismissedIds: [], flagEvents: [], learnedRules: [] },
    sfoHistory: buildDemoSfoHistory(todayIso),
    diagnostics: {
      lastSyncAt: `${todayIso}T16:00:00+01:00`,
      apiVersion: 25,
      channels: [
        "Tilstedeværelse",
        "Skema & Samtaler",
        "Stille Indbakke",
        "Ugeplaner (EasyIQ)",
      ],
      providers: ["EasyIQ"],
      cacheHits: 4,
      cacheMisses: 0,
      aiEngine: "Dansk Hybrid-motor (Demo-tilstand)",
      lastError: null,
      logLines: [
        `[${todayIso} 16:00] Demo-familie indlæst (${actions.length} handlinger klar)`,
        `[Summary] ${buildTomorrowSummary(actions, todayIso)}`,
      ],
    },
  };
}
