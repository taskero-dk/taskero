import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { describe, expect, it } from "vitest";
import {
  AulaAuthExpiredError,
  discoverAndBootstrapAula,
  fetchPresenceForChildrenWithStatus,
} from "../src/aula/aula-api.ts";
import {
  fetchBirthdaysForChildren,
  fetchCalendarData,
} from "../src/aula/aula-calendar-api.ts";
import { fetchSilentInboxAndPosts } from "../src/aula/aula-inbox-api.ts";
import { createResilientSubChannelBridge } from "../src/aula/aula-retry.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { extractSchoolDayHighlights } from "../src/aula/school-highlights.ts";
import {
  mergeNativeHydratedState,
  mergeSyncedStatePreservingUserMutations,
} from "../src/aula/state-merge.ts";
import { shouldSkipMenuAttachmentOcr } from "../src/aula/sync-diagnostics.ts";
import { syncLiveAula } from "../src/aula/sync-engine.ts";
import {
  APP_VERSION,
  APP_VERSION_CODE,
} from "../src/auth/beta-feedback-api.ts";
import { runHeadlessSync } from "../src/bg-sync.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import type { BackgroundSyncReport, TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-26";

const mkAct = (id: string, title: string): ExtractedAction => ({
  id,
  source: "photo",
  date: "2026-11-30",
  deadline: null,
  type: "husk",
  title,
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: title,
  prepLeadDays: 1,
  smsRsvpHref: null,
  child: "Emil",
});

describe("Sync resilience, race-free merge & Unicode boundaries", () => {
  it("preserves cached live threads, posts, lessons, meetings, presence & actions on transient 503/API errors", async () => {
    const { bridge } = createFakeAulaBridge();
    const liveOk = await syncLiveAula(buildDemoState(TODAY), bridge, TODAY);
    expect(liveOk.threads.length).toBeGreaterThan(0);
    expect(liveOk.posts.length).toBeGreaterThan(0);
    expect(liveOk.lessons.length).toBeGreaterThan(0);
    expect(liveOk.meetings.length).toBeGreaterThan(0);
    expect(liveOk.presence).toHaveLength(2);
    expect(liveOk.actions.length).toBeGreaterThan(0);

    const outageBridge: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async (req) => {
        if (
          req.url.includes("method=presence.getDailyOverview") &&
          req.url.includes("2001")
        ) {
          return { status: 503, body: "Service Unavailable" };
        }
        if (
          req.url.includes(
            "method=calendar.getEventsByProfileIdsAndResourceIds",
          ) ||
          req.url.includes(
            "method=presence.getVacationRegistrationsByChildren",
          ) ||
          req.url.includes("method=messaging.getThreads")
        ) {
          return { status: 503, body: "Service Unavailable" };
        }
        if (req.url.includes("method=posts.getAllPosts")) {
          return {
            status: 200,
            body: JSON.stringify({
              status: { code: 500, message: "Upstream fail" },
            }),
          };
        }
        return bridge.aulaHttpRequest(req);
      },
    };

    const recovered = await syncLiveAula(liveOk, outageBridge, TODAY);
    expect(recovered.threads).toEqual(liveOk.threads);
    expect(recovered.posts).toEqual(liveOk.posts);
    expect(recovered.lessons).toEqual(liveOk.lessons);
    expect(recovered.meetings).toEqual(liveOk.meetings);
    expect(recovered.presence.map((p) => p.childId)).toEqual(["2001", "2002"]);
    expect(recovered.actions.length).toBeGreaterThanOrEqual(
      liveOk.actions.length,
    );
    expect(
      recovered.actions.some((a) => /Ferie-registrering/i.test(a.title)),
    ).toBe(true);
    expect(recovered.actions.some((a) => a.mobilePayBox === "9876XY")).toBe(
      true,
    );
    expect(recovered.diagnostics.channels).toEqual([
      "Tilstedeværelse (partial)",
      "Skema, Samtaler & Fødselsdage (partial)",
      "Stille Indbakke & Opslag (partial)",
      "Ugeplaner (EasyIQ, Docendo)",
    ]);
    const newLogs = recovered.diagnostics.logLines.slice(
      0,
      recovered.diagnostics.logLines.length -
        liveOk.diagnostics.logLines.length,
    );
    expect(
      newLogs.some((l) => l.includes("Tilstedeværelse: Aula HTTP 503")),
    ).toBe(true);
    expect(newLogs.some((l) => l.includes("Skema: Aula HTTP 503"))).toBe(true);
    expect(newLogs.some((l) => l.includes("Indbakke: Aula HTTP 503"))).toBe(
      true,
    );
    expect(
      newLogs.some((l) => l.includes("Opslag: Aula fejl (kode 500)")),
    ).toBe(true);
    expect(newLogs.every((l) => !/Emil|Freja|Birkehøj|SK01/i.test(l))).toBe(
      true,
    );
  }, 15_000);

  it("throws AulaAuthExpiredError on bootstrap/disconnected OAuth while degrading sub-channel 401/403 and keeping birthday cache on 503", async () => {
    const { bridge } = createFakeAulaBridge();
    const denied: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async () => ({ status: 401, body: "" }),
    };
    const disconnected: TaskeroBridge = {
      ...denied,
      getAulaSessionStatus: async () => ({
        ...(await bridge.getAulaSessionStatus()),
        connected: false,
      }),
    };
    const kids = buildDemoState(TODAY).children;
    const api = "https://www.aula.dk/api/v26";
    await expect(discoverAndBootstrapAula(denied)).rejects.toThrow(
      AulaAuthExpiredError,
    );
    await expect(
      fetchPresenceForChildrenWithStatus(disconnected, api, kids),
    ).rejects.toThrow(AulaAuthExpiredError);
    expect(
      (await fetchPresenceForChildrenWithStatus(denied, api, kids)).items,
    ).toEqual([]);
    const sub = createResilientSubChannelBridge(denied);
    const cal = await fetchCalendarData({
      bridge: sub,
      apiUrl: api,
      children: kids,
      todayIso: TODAY,
    });
    const inbox = await fetchSilentInboxAndPosts({
      bridge: sub,
      apiUrl: api,
      children: kids,
      institutionProfileIds: ["1001"],
      todayIso: TODAY,
    });
    expect(cal.lessons).toEqual([]);
    expect(inbox.threads).toEqual([]);

    const bdayOutageBridge: TaskeroBridge = {
      ...bridge,
      aulaHttpRequest: async () => ({ status: 503, body: "" }),
    };
    const oldCache = {
      "grp-0a": {
        fetchedAt: Date.now() - 48 * 3600_000,
        items: [
          {
            profileId: "mate-1",
            name: "Maja Lind",
            childName: "Emil",
            nextDateIso: "2026-12-19",
            daysUntil: 23,
            turningAge: 7,
          },
        ],
      },
    };
    const firstChild = kids[0];
    if (!firstChild) throw new Error("Expected child fixture");
    const bdayRes = await fetchBirthdaysForChildren({
      bridge: bdayOutageBridge,
      apiUrl: "https://www.aula.dk/api/v26",
      children: [{ ...firstChild, classGroupId: "grp-0a", firstName: "Emil" }],
      todayIso: TODAY,
      cache: oldCache,
    });
    expect(bdayRes.degraded).toBe(true);
    expect(bdayRes.birthdays).toHaveLength(1);
    expect(bdayRes.birthdayCache["grp-0a"]?.items).toHaveLength(1);
  });

  it("preserves mid-sync check-offs, manual actions, seen keys, noise profile & settings across merges", () => {
    const start = buildDemoState(TODAY);
    const oldManual = mkAct("manual-old", "Gammel seddel");
    const newManual = mkAct("manual-new", "Ny skannet seddel");
    start.manualActions = [oldManual];
    start.actions = [oldManual, ...start.actions];
    start.checkedActionIds = ["act-1"];
    start.seenItemKeys = ["seen-1"];
    start.actionSourceMap = { "manual-old": "manual" };

    const syncedNext: TaskeroAppState = {
      ...start,
      mode: "live",
      actions: [oldManual, mkAct("live-2", "Husk idrætstøj")],
      manualActions: [oldManual],
      checkedActionIds: ["act-1"],
      seenItemKeys: ["seen-1"],
      actionSourceMap: { "manual-old": "manual", "live-2": "uge:1" },
    };

    const latestPrev: TaskeroAppState = {
      ...start,
      manualActions: [newManual],
      actions: [
        newManual,
        ...start.actions.filter((a) => a.id !== "manual-old"),
      ],
      checkedActionIds: ["live-2", "manual-new"],
      seenItemKeys: ["seen-1", "seen-new"],
      noiseProfile: {
        dismissedIds: ["noisy-1"],
        flagEvents: [],
        learnedRules: [],
      },
      selectedCalendarId: "cal-family",
      autoCalendarSync: true,
      eveningWindowEnabled: false,
      backgroundSyncEnabled: false,
    };

    const merged = mergeSyncedStatePreservingUserMutations(
      latestPrev,
      syncedNext,
      start,
    );
    expect(merged.checkedActionIds).toEqual(["live-2", "manual-new"]);
    expect(merged.manualActions.map((a) => a.id)).toEqual(["manual-new"]);
    expect(merged.actions.some((a) => a.id === "manual-new")).toBe(true);
    expect(merged.actions.some((a) => a.id === "manual-old")).toBe(false);
    expect(merged.actionSourceMap?.["manual-new"]).toBe("manual");
    expect(merged.seenItemKeys).toEqual(["seen-1", "seen-new"]);
    expect(merged.noiseProfile?.dismissedIds).toEqual(["noisy-1"]);
    expect(merged.selectedCalendarId).toBe("cal-family");
    expect(merged.autoCalendarSync).toBe(true);
    expect(merged.eveningWindowEnabled).toBe(false);
    expect(merged.backgroundSyncEnabled).toBe(false);

    const fgLatest: TaskeroAppState = {
      ...start,
      checkedActionIds: ["act-1", "fg-checked"],
    };
    const bgHydrated: TaskeroAppState = {
      ...start,
      checkedActionIds: ["act-1", "bg-notif"],
    };
    const hydrated = mergeNativeHydratedState(fgLatest, bgHydrated, start);
    expect(hydrated.checkedActionIds).toEqual([
      "act-1",
      "bg-notif",
      "fg-checked",
    ]);
  });

  it("persists consumed native notification check-offs in bg-sync before syncLiveAula runs or fails", async () => {
    const { bridge } = createFakeAulaBridge();
    let persistedRaw: string | null = null;
    const reports: BackgroundSyncReport[] = [];
    const baseState = await syncLiveAula(buildDemoState(TODAY), bridge, TODAY);

    const failingBgBridge: TaskeroBridge = {
      ...bridge,
      readNativeAppState: async () => JSON.stringify(baseState),
      writeNativeAppState: async (json) => {
        persistedRaw = json;
      },
      consumeNativeCheckedIds: async () => ["notif-pack-1", "notif-pack-2"],
      aulaHttpRequest: async () => {
        throw new Error("Network timeout");
      },
      reportBackgroundSyncResult: async (res) => {
        reports.push(res);
      },
    };

    await runHeadlessSync(failingBgBridge);
    expect(reports).toHaveLength(1);
    expect(reports[0]?.ok).toBe(false);
    expect(reports[0]?.status).toBe("error");
    expect(persistedRaw).not.toBeNull();
    const saved = JSON.parse(persistedRaw ?? "{}") as TaskeroAppState;
    expect(saved.checkedActionIds).toContain("notif-pack-1");
    expect(saved.checkedActionIds).toContain("notif-pack-2");

    let syncedPersisted: string | null = null;
    const okReports: BackgroundSyncReport[] = [];
    await runHeadlessSync({
      ...bridge,
      readNativeAppState: async () => JSON.stringify(baseState),
      writeNativeAppState: async (json) => {
        syncedPersisted = json;
      },
      consumeNativeCheckedIds: async () => ["notif-pack-3"],
      reportBackgroundSyncResult: async (res) => {
        okReports.push(res);
      },
    });
    expect(okReports[0]?.ok).toBe(true);
    expect(okReports[0]?.status).toBe("synced");
    expect(
      (JSON.parse(syncedPersisted ?? "{}") as TaskeroAppState).checkedActionIds,
    ).toContain("notif-pack-3");
  });

  it("handles Unicode \\b near æ/ø/å cleanly, forbids ASCII \\b next to æøå in src/aula/*.ts, and sets build 62", () => {
    expect(APP_VERSION).toBe("0.3.22-beta");
    expect(APP_VERSION_CODE).toBe(62);

    expect(
      shouldSkipMenuAttachmentOcr({
        isMenu: true,
        title: "Madplan uge 48",
        bodyText: "Menuen er ændret torsdag — se vedhæftet PDF.",
      }),
    ).toBe(false);

    const highlights = extractSchoolDayHighlights({
      ugeplaner: [
        {
          id: "u-unicode",
          childId: "2001",
          childName: "Emil",
          weekKey: "denne_uge",
          isoWeek: "2026-W48",
          provider: "EasyIQ",
          plainText: "",
          sections: [
            {
              heading: "Fredag 27/11",
              body: "Vi skal på besøg på Sø og til juleværksted.",
            },
          ],
          contentHash: "h-u",
        },
      ],
      lessons: [],
      todayIso: TODAY,
    });
    expect(highlights.some((h) => /Besøg på Sø/i.test(h.title))).toBe(true);

    const ctrlSrc = readFileSync(
      join(MOBILE_ROOT, "src/useTaskeroController.ts"),
      "utf8",
    );
    expect(ctrlSrc).toContain("Indstillinger");
    expect(ctrlSrc).not.toContain("MitID & AI");
    expect(ctrlSrc).toContain("mergeSyncedStatePreservingUserMutations");

    const aulaDir = join(MOBILE_ROOT, "src/aula");
    const adjacentBadRe =
      /\\b(?:\(\?:|\()?[^\s/)]*[æøåÆØÅ]|(?:^|[^\\])\[[^\]]*[æøåÆØÅ][^\]]*\][+*?]*\\b|\\b\(\?:(?:[^|)]*\|)*[æøåÆØÅ]|[æøåÆØÅ](?:\|[^)]*)*\)\\b/;
    const dynamicRegexBoundaryRe = /new\s+RegExp\([^)]*\\b/;
    for (const file of readdirSync(aulaDir).sort()) {
      if (!file.endsWith(".ts") || file === "circadian-rhythm.ts") continue;
      const lines = readFileSync(join(aulaDir, file), "utf8").split("\n");
      lines.forEach((line, idx) => {
        expect(line, `${file}:${idx + 1}`).not.toMatch(adjacentBadRe);
        expect(line, `${file}:${idx + 1}`).not.toMatch(dynamicRegexBoundaryRe);
        expect(
          /\\b/.test(line) && /[æøåÆØÅ]/.test(line),
          `Unexpected \\b with Danish chars at ${file}:${idx + 1}: ${line}`,
        ).toBe(false);
      });
    }
  });
});
