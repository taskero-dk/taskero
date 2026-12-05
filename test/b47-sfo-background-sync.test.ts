import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { CalendarAndPushTab } from "../src/components/CalendarAndPushTab.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { AulaChild, ChildPresence } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const ROOT = resolve(import.meta.dirname, "..");
const readMobile = (rel: string) => readFileSync(resolve(ROOT, rel), "utf8");
const noop = async () => {};

function renderCalendarTab(platform: "android" | "ios") {
  const { bridge: base } = createFakeAulaBridge();
  const bridge = {
    ...base,
    isAndroid: () => platform === "android",
    isIos: () => platform === "ios",
    isNative: () => true,
    getPlatform: () => platform,
  };
  return renderToString(
    h(CalendarAndPushTab, {
      bridge,
      selectedCalendarId: null,
      autoCalendarSync: false,
      eveningWindowEnabled: true,
      backgroundSyncEnabled: true,
      lastCalendarSyncResult: null,
      onSelectCalendar: () => undefined,
      onToggleAutoCalSync: () => undefined,
      onToggleEveningWindow: () => undefined,
      onToggleBackgroundSync: () => undefined,
      onSyncCalendarNow: noop,
      onSendTestPush: noop,
    }),
  );
}

describe("Build 47 Option 1+3 SFO background sync upgrade", () => {
  it("enforces Android AlarmManager SFO scheduler, KEEP WorkManager policy, and zero restricted permissions", () => {
    const scheduler = readMobile(
      "android/app/src/main/java/dk/taskero/app/SfoAlarmScheduler.kt",
    );
    for (const tok of [
      "setAndAllowWhileIdle",
      "5L * 60_000L",
      "9L * 60_000L",
      "ACTION_APPLICATION_DETAILS_SETTINGS",
      "SfoAlarmReceiver",
    ]) {
      expect(scheduler).toContain(tok);
    }

    const sfoWorker = readMobile(
      "android/app/src/main/java/dk/taskero/app/SfoPresenceWorker.kt",
    );
    const aulaWorker = readMobile(
      "android/app/src/main/java/dk/taskero/app/AulaSyncWorker.kt",
    );
    expect(sfoWorker).toContain("ExistingPeriodicWorkPolicy.KEEP");
    expect(aulaWorker).toContain("ExistingPeriodicWorkPolicy.KEEP");
    expect(sfoWorker).not.toContain("ExistingPeriodicWorkPolicy.UPDATE");
    expect(aulaWorker).not.toContain("ExistingPeriodicWorkPolicy.UPDATE");

    const manifest = readMobile("android/app/src/main/AndroidManifest.xml");
    expect(manifest).toContain('android:name=".SfoAlarmReceiver"');
    expect(manifest).toContain("android.intent.action.BOOT_COMPLETED");
    expect(manifest).toContain("android.intent.action.MY_PACKAGE_REPLACED");
    for (const forbidden of [
      "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
      "SCHEDULE_EXACT_ALARM",
      "USE_EXACT_ALARM",
    ]) {
      expect(manifest).not.toContain(forbidden);
    }
  });

  it("enforces iOS SFO-window refresh cadence, stale-guarded quick poll, and 15-min SFO widget timeline", () => {
    const bgMgr = readMobile(
      "ios/Taskero/Services/BackgroundSyncManager.swift",
    );
    expect(bgMgr).toContain("nextSfoRefreshInterval");
    expect(bgMgr).toContain("return 600");

    const poller = readMobile("ios/Taskero/Services/SfoPresencePoller.swift");
    expect(poller).toContain("pollIfStale");

    const dispatcher = readMobile(
      "ios/Taskero/Services/TaskeroBridgeDispatcher.swift",
    );
    expect(dispatcher).toContain('case "pollSfoPresenceNow":');

    const widget = readMobile("ios/TaskeroWidget/TaskeroWidget.swift");
    expect(widget).toContain("nextTimelineDate");
    expect(widget).toContain("? 15 : 30");
  });

  it("renders Android battery settings button, hides it on iOS, and updates SfoWeekCard honest copy", () => {
    const androidHtml = renderCalendarTab("android");
    expect(androidHtml).toContain(
      "Tillad hyppigere SFO-opdatering (vælg Ubegrænset)",
    );
    expect(androidHtml).not.toMatch(/\b(?:blue|slate)-\d+/);

    const iosHtml = renderCalendarTab("ios");
    expect(iosHtml).not.toContain("Tillad hyppigere SFO-opdatering");
    expect(iosHtml).not.toContain("Ubegrænset");

    const mkChild = (
      id: string,
      firstName: string,
      institutionName: string,
      className: string,
    ): AulaChild => ({
      id,
      userId: `u-${id}`,
      profileId: `p-${id}`,
      name: firstName,
      firstName,
      institutionName,
      institutionCode: "1001",
      className,
      classGroupId: `g-${id}`,
    });
    const schoolChild = mkChild("c1", "Albert", "Hareskov Skole", "1.b");
    const daycareChild = mkChild("c2", "Vilde", "Skovbørnehaven", "Egernstuen");
    const mkPres = (c: AulaChild): ChildPresence => ({
      childId: c.id,
      childName: c.firstName,
      statusCode: 7,
      statusLabel: "I SFO",
      location: "0-1kl BASE",
      checkInTime: "07:50",
      checkOutTime: null,
      entryTime: null,
      exitTime: "15:30",
      exitWith: null,
      selfDeciderStartTime: null,
      selfDeciderEndTime: null,
      spareTimeActivity: null,
      sleepSummary: null,
      activityType: null,
      comment: null,
      isPickedUp: false,
    });

    const schoolHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: "2026-12-02",
        childrenList: [schoolChild],
        presence: [mkPres(schoolChild)],
        selectedChild: schoolChild.firstName,
      }),
    );
    expect(schoolHtml).toContain("hyppigst kl. 12-17:30");
    expect(schoolHtml).toContain(
      "Telefonens strømstyring kan dog springe korte skift over i dvale.",
    );

    const daycareHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: "2026-12-02",
        childrenList: [daycareChild],
        presence: [
          { ...mkPres(daycareChild), statusCode: 3, statusLabel: "Til stede" },
        ],
        lessons: [],
        ugeplaner: [],
        hasScopePostsOrThreads: true,
        selectedChild: daycareChild.firstName,
      }),
    );
    expect(daycareHtml).toContain(
      "Telefonens strømstyring kan dog springe korte skift over i dvale.",
    );
    expect(daycareHtml).not.toMatch(/\bSFO\b/i);
  });
});
