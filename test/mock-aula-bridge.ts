import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type HttpBridgeResponse,
  type NativeWidgetPayload,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";

function respondAulaApi(req: HttpBridgeRequest): HttpBridgeResponse | null {
  const { url } = req;
  if (url.startsWith("https://www.aula.dk/api/v25/")) {
    return { status: 410, body: "Gone" };
  }
  if (url.includes("method=profiles.getProfilesByLogin")) {
    return {
      status: 200,
      body: JSON.stringify({
        status: { code: 0, message: "OK" },
        data: {
          profiles: [
            {
              institutionProfiles: [{ id: 1001, institutionCode: "SK01" }],
              children: [
                {
                  id: 2001,
                  userId: "u-emil",
                  profileId: "p-emil",
                  name: "Emil Test",
                  institutionProfile: {
                    institutionName: "Birkehøj Skole",
                    institutionCode: "SK01",
                    metadata: "0.A",
                  },
                },
              ],
            },
          ],
        },
      }),
    };
  }
  if (url.includes("method=profiles.getProfileContext")) {
    return {
      status: 200,
      body: JSON.stringify({
        status: { code: 0, message: "OK" },
        data: {
          userId: "guardian-1",
          pageConfiguration: {
            widgetConfigurations: [
              { widget: { widgetId: "0001", name: "EasyIQ Ugeplan" } },
              { widget: { widgetId: "0057", name: "Docendo" } },
            ],
          },
          institutions: [
            {
              name: "Birkehøj Skole",
              institutionCode: "SK01",
              children: [
                {
                  id: 2002,
                  userId: "u-freja",
                  profileId: "p-freja",
                  name: "Freja Test",
                  institutionCode: "SK01",
                },
              ],
            },
          ],
        },
      }),
    };
  }
  if (url.includes("method=groups.getGroupsByContext")) {
    return {
      status: 200,
      body: JSON.stringify({
        status: { code: 0, message: "OK" },
        data: [
          {
            profileId: "p-emil",
            groups: [{ id: 3001, name: "0.A", mainGroup: true }],
          },
          {
            profileId: "p-freja",
            groups: [{ id: 3002, name: "2.B", mainGroup: true }],
          },
        ],
      }),
    };
  }
  if (url.includes("method=presence.getDailyOverview")) {
    const isEmil = url.includes("2001");
    return {
      status: 200,
      body: JSON.stringify({
        data: [
          {
            status: isEmil ? 8 : 3,
            location: isEmil ? "Legeplads" : "SFO",
            checkInTime: "07:55:00",
            checkOutTime: isEmil ? "15:40:00" : null,
            exitTime: "23:59:00",
            selfDeciderStartTime: isEmil ? null : "14:45:00",
          },
        ],
      }),
    };
  }
  if (url.includes("method=calendar.getEventsByProfileIdsAndResourceIds")) {
    return {
      status: 200,
      body: JSON.stringify({
        status: { code: 0, message: "OK" },
        data: [
          {
            id: 501,
            type: "lesson",
            title: "Idræt",
            startDateTime: "2026-11-27T09:00:00+01:00",
            endDateTime: "2026-11-27T10:30:00+01:00",
            belongsToProfiles: [2001, 2002],
            lesson: { lessonStatus: "normal", participants: [] },
          },
          {
            id: 502,
            type: "school_home_meeting",
            title: "Skole-hjem samtale",
            startDateTime: "2026-12-03T14:00:00+01:00",
            endDateTime: "2026-12-03T17:00:00+01:00",
            belongsToProfiles: [2001, 2002],
            timeSlot: {
              timeSlots: [
                {
                  id: 1,
                  answers: [
                    { concerningProfileId: 2001, selectedTimeSlotIndex: 0 },
                  ],
                  timeSlotIndexes: [
                    {
                      startTime: "2026-12-03T15:00:00+01:00",
                      endTime: "2026-12-03T15:15:00+01:00",
                    },
                  ],
                },
              ],
            },
          },
        ],
      }),
    };
  }
  if (url.includes("method=calendar.getImportantDates")) {
    return { status: 200, body: JSON.stringify({ data: [] }) };
  }
  if (url.includes("method=presence.getVacationRegistrationsByChildren")) {
    return {
      status: 200,
      body: JSON.stringify({
        data: [
          {
            title: "Juleferie",
            childId: 2001,
            deadline: "2026-12-04",
            startDate: "2026-12-21",
            requiresAnswer: true,
          },
        ],
      }),
    };
  }
  if (url.includes("method=profiles.getContactlist")) {
    return {
      status: 200,
      body: JSON.stringify({
        status: { message: "OK" },
        data: [
          {
            role: "child",
            profileId: "mate-1",
            fullName: "Maja Lind",
            birthday: "2019-12-19T00:00:00Z",
          },
        ],
      }),
    };
  }
  if (url.includes("method=aulaToken.getAulaToken")) {
    return {
      status: 200,
      body: JSON.stringify({
        data: "eyJhbGciOiJub25lIn0.eyJzdWIiOiJndWFyZGlhbi0xIn0.sig",
      }),
    };
  }
  return null;
}

export function createFakeAulaBridge(): {
  bridge: TaskeroBridge;
  requests: HttpBridgeRequest[];
  notifications: Array<{ id: string; title: string; body: string }>;
  widgetPayloads: NativeWidgetPayload[];
} {
  const requests: HttpBridgeRequest[] = [];
  const notifications: Array<{ id: string; title: string; body: string }> = [];
  const widgetPayloads: NativeWidgetPayload[] = [];
  const base = createBrowserFallbackBridge();

  const responder = async (
    req: HttpBridgeRequest,
  ): Promise<HttpBridgeResponse> => {
    requests.push(req);
    const core = respondAulaApi(req);
    if (core) return core;
    const { url } = req;

    if (url.includes("skoleportal.easyiqcloud.dk/Aula/AuthenticateAulaUser")) {
      return { status: 200, body: JSON.stringify({ loginId: "eiq-1" }) };
    }
    if (url.includes("skoleportal.easyiqcloud.dk/Calendar/WeekPlan")) {
      const html =
        req.headers?.["X-Child"] === "u-emil"
          ? "<p>Juleklippedag fredag 27/11. Medbring guf. Ingen idræt fredag.</p>"
          : "<p>Husk matematikbog fredag 27/11.</p>";
      return {
        status: 200,
        body: JSON.stringify({ IsVisible: true, Text: html, WeekPlans: [] }),
      };
    }
    if (url.includes("app.docendo.dk/aula/v2/weekplan")) {
      return {
        status: 200,
        body: JSON.stringify({
          data: {
            weekPlans: [
              { name: "0.A", note: "<p>Husk drikkedunk.</p>", events: [] },
            ],
          },
        }),
      };
    }
    if (url.includes("method=messaging.getThreads")) {
      return {
        status: 200,
        body: JSON.stringify({
          data: {
            threads: [
              {
                id: "th-1",
                read: false,
                subject: "Følsom info",
                creator: { fullName: "Lærer" },
                regardingChildren: [{ displayName: "Freja" }],
                latestMessage: {
                  id: "m-1",
                  sendDateTime: "2026-11-26T08:00:00Z",
                  text: "",
                },
              },
            ],
          },
        }),
      };
    }
    if (url.includes("method=messaging.getMessagesForThread")) {
      return { status: 200, body: JSON.stringify({ status: { code: 403 } }) };
    }
    if (url.includes("method=posts.getAllPosts")) {
      return {
        status: 200,
        body: JSON.stringify({
          data: {
            posts: [
              {
                id: "post-1",
                title: "Salatbar lukket fredag 27/11",
                content: {
                  html: "<p>Salatbaren er lukket fredag 27/11 — husk ekstra madpakke.</p>",
                },
                publishAt: "2026-11-26T09:00:00Z",
                ownerProfile: {
                  fullName: "Kontoret",
                  institution: { institutionName: "Birkehøj" },
                },
                sharedWithGroups: [{ name: "2.B" }],
                attachments: [
                  {
                    id: "att-1",
                    name: "seddel.pdf",
                    file: { url: "https://www.aula.dk/files/seddel.pdf" },
                  },
                ],
              },
            ],
          },
        }),
      };
    }
    return { status: 200, body: "{}" };
  };

  const bridge: TaskeroBridge = {
    ...base,
    isAndroid: () => true,
    getAulaSessionStatus: async () => ({
      connected: true,
      authMode: "oauth",
      expiresAt: Date.now() + 3600_000,
      lastApiVersion: 25,
    }),
    aulaHttpRequest: responder,
    extractImageOrPdfText: async () => ({
      ok: true,
      text: "Klassekasse: 150 kr. overføres til MobilePay 9876XY",
      pages: 1,
      engine: "mlkit",
    }),
    postPackNotification: async (req) => {
      notifications.push(req);
      return { ok: true };
    },
    updateHomeWidget: async (payload) => {
      widgetPayloads.push(payload);
    },
  };

  return { bridge, requests, notifications, widgetPayloads };
}
