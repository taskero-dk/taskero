import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { formatPresencePillText } from "../src/aula/hero-card-helpers.ts";
import { fetchAndBackfillPresenceRegistrations } from "../src/aula/sfo-history-backfill.ts";
import { mergeSfoPresenceSnapshot } from "../src/aula/sfo-timeline.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { AulaLocalSearchBar } from "../src/components/AulaLocalSearchBar.tsx";
import {
  copyLocalBackupText,
  exportLocalBackupFile,
  isIosBackupExportEnv,
  LocalBackupCard,
} from "../src/components/LocalBackupCard.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { AulaChild, ChildPresence } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-01";
const DEMO = buildDemoState(TODAY);
const noop = () => undefined;

const TEST_CHILD: AulaChild = {
  id: "c1",
  userId: "u1",
  profileId: "p1",
  firstName: "Emil",
  name: "Emil",
  institutionCode: "1001",
  institutionName: "Skole",
  classGroupId: "g1",
  className: "1.A",
};

function mkPresence(overrides: Partial<ChildPresence> = {}): ChildPresence {
  return {
    childId: "c1",
    childName: "Emil",
    statusCode: 3,
    statusLabel: "Til stede",
    location: "SFO Nord",
    checkInTime: "07:55",
    checkOutTime: null,
    exitTime: "15:30",
    exitWith: null,
    selfDeciderStartTime: null,
    selfDeciderEndTime: null,
    spareTimeActivity: null,
    comment: null,
    isPickedUp: false,
    ...overrides,
  };
}

describe("P1-6 LocalBackupCard truthful clipboard & iOS WKWebView export", () => {
  it("awaits navigator.clipboard.writeText and reports honest errors on rejection or missing API", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const ok = await copyLocalBackupText('{"a":1}', {
      clipboard: { writeText } as unknown as Clipboard,
    });
    expect(writeText).toHaveBeenCalledWith('{"a":1}');
    expect(ok).toEqual({
      ok: true,
      message: "Backup kopieret til udklipsholder ✓",
    });

    const failingWrite = vi
      .fn()
      .mockRejectedValue(new Error("NotAllowedError"));
    const failed = await copyLocalBackupText('{"a":1}', {
      clipboard: { writeText: failingWrite } as unknown as Clipboard,
    });
    expect(failed.ok).toBe(false);
    if (!failed.ok) {
      expect(failed.error).toContain("Kunne ikke kopiere");
    }

    const missing = await copyLocalBackupText('{"a":1}', {});
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.error).toContain("Udklipsholder er ikke tilgængelig");
    }
  });

  it("uses navigator.share on iOS WKWebView instead of faking blob download, and handles AbortError cleanly", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn().mockReturnValue(true);
    const createObjectURL = vi.fn();

    const sharedFile = await exportLocalBackupFile(
      '{"schemaVersion":1}',
      "taskero-backup-2026-12-01.json",
      {
        isIos: true,
        navigator: { share, canShare },
        urlApi: { createObjectURL, revokeObjectURL: vi.fn() },
      },
    );
    expect(sharedFile).toEqual({
      ok: true,
      method: "share",
      message: "Backup delt (.json) ✓",
    });
    expect(share).toHaveBeenCalledTimes(1);
    expect(createObjectURL).not.toHaveBeenCalled();

    const abortErr = Object.assign(new Error("Cancelled"), {
      name: "AbortError",
    });
    const aborted = await exportLocalBackupFile(
      '{"schemaVersion":1}',
      "taskero-backup-2026-12-01.json",
      {
        isIos: true,
        navigator: {
          share: vi.fn().mockRejectedValue(abortErr),
          canShare: () => false,
        },
      },
    );
    expect(aborted).toEqual({ ok: false, cancelled: true, error: "" });
  });

  it("falls back honestly to clipboard or error on iOS when share is unavailable", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    const copiedRes = await exportLocalBackupFile(
      '{"schemaVersion":1}',
      "taskero-backup-2026-12-01.json",
      {
        isIos: true,
        navigator: { clipboard: { writeText } as unknown as Clipboard },
      },
    );
    expect(copiedRes.ok).toBe(true);
    if (copiedRes.ok) {
      expect(copiedRes.method).toBe("clipboard");
      expect(copiedRes.message).toContain("iOS");
      expect(copiedRes.message).not.toContain("Backup-fil gemt");
    }

    const bothFailed = await exportLocalBackupFile(
      '{"schemaVersion":1}',
      "taskero-backup-2026-12-01.json",
      {
        isIos: true,
        navigator: {
          clipboard: {
            writeText: vi.fn().mockRejectedValue(new Error("denied")),
          } as unknown as Clipboard,
        },
      },
    );
    expect(bothFailed.ok).toBe(false);
    if (!bothFailed.ok) {
      expect(bothFailed.error).toContain("iOS");
      expect(bothFailed.error).toContain("mislykkedes");
    }
  });

  it("uses blob download on non-iOS and detects iOS bridge or UA accurately", async () => {
    const click = vi.fn();
    const remove = vi.fn();
    const appendChild = vi.fn();
    const fakeAnchor = { href: "", download: "", click, remove };
    const fakeDoc = {
      createElement: vi.fn().mockReturnValue(fakeAnchor),
      body: { appendChild },
    } as unknown as Document;
    const createObjectURL = vi.fn().mockReturnValue("blob:mock-1");

    const downloaded = await exportLocalBackupFile(
      '{"schemaVersion":1}',
      "taskero-backup-2026-12-01.json",
      {
        isIos: false,
        document: fakeDoc,
        urlApi: { createObjectURL, revokeObjectURL: vi.fn() },
      },
    );
    expect(downloaded).toEqual({
      ok: true,
      method: "download",
      message: "Backup-fil gemt (.json) ✓",
    });
    expect(click).toHaveBeenCalledTimes(1);

    const { bridge } = createFakeAulaBridge();
    const iosBridge: TaskeroBridge = {
      ...bridge,
      isAndroid: () => false,
      isIos: () => true,
      getPlatform: () => "ios",
    };
    expect(isIosBackupExportEnv(iosBridge)).toBe(true);
    expect(
      isIosBackupExportEnv(bridge, {
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
      }),
    ).toBe(true);
  });
});

describe("formatPickedUpShort adoption across mobile presence pills and SFO views", () => {
  it("shortens parent exitWith names in hero presence pills and drops empty placeholders", () => {
    expect(
      formatPresencePillText(
        mkPresence({
          statusCode: 8,
          statusLabel: "Hentet / Gået",
          isPickedUp: true,
          checkOutTime: "15:20",
          exitWith: "Anders Jensen (Far)",
        }),
      ),
    ).toBe("Emil: Hentet / Gået (SFO Nord) · 15:20 Far");

    expect(
      formatPresencePillText(
        mkPresence({
          exitTime: "15:30",
          exitWith: "Sofie Hansen",
        }),
      ),
    ).toBe(
      "Emil: Til stede (SFO Nord) · Tjekket ind: 07:55 · Hentes 15:30 (Sofie)",
    );

    expect(
      formatPresencePillText(
        mkPresence({
          exitTime: null,
          exitWith: "N/A",
        }),
      ),
    ).toBe("Emil: Til stede (SFO Nord) · Tjekket ind: 07:55");
  });

  it("shortens exitWith in live SFO timeline snapshots, backfill registrations, and SfoWeekCard", async () => {
    const snap = mergeSfoPresenceSnapshot(
      {},
      [
        mkPresence({
          statusCode: 8,
          statusLabel: "Hentet / Gået",
          isPickedUp: true,
          checkOutTime: "15:40",
          exitWith: "Anders Jensen (Far)",
        }),
      ],
      TODAY,
      "16:00",
    );
    expect(snap.c1?.[TODAY]?.find((e) => e.kind === "checkout")?.label).toBe(
      "Hentet · Far",
    );

    const { bridge: base } = createFakeAulaBridge();
    const backBridge: TaskeroBridge = {
      ...base,
      aulaHttpRequest: async () => ({
        status: 200,
        body: JSON.stringify({
          data: [
            {
              institutionProfileId: "c1",
              date: "2026-11-30",
              checkInTime: "07:50:00",
              checkOutTime: "15:15:00",
              exitWith: "Mette Møller (Mor)",
            },
          ],
        }),
      }),
    };
    const backfilled = await fetchAndBackfillPresenceRegistrations({
      bridge: backBridge,
      apiUrl: "https://www.aula.dk/api/v25",
      children: [TEST_CHILD],
      todayIso: TODAY,
      history: {},
    });
    expect(
      backfilled.c1?.["2026-11-30"]?.find((e) => e.kind === "checkout")?.label,
    ).toBe("Hentet · Mor");

    const cardHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [TEST_CHILD],
        presence: [mkPresence({ exitWith: "Anders Jensen (Far)" })],
        selectedChild: "ALL",
      }),
    );
    expect(cardHtml).toContain("Henter: Far");
    expect(cardHtml).not.toContain("Anders Jensen");
  });
});

describe("QoL >=44px tap targets on Aula, Settings, and Backup controls", () => {
  it("renders min-h-[44px] on Aula subtabs, ugeplan Rapportér, search input, Kalender-synk summary, wipe, and backup buttons", () => {
    const { bridge } = createFakeAulaBridge();
    const aulaHtml = renderToString(
      h(AulaChannelsTab, {
        todayIso: TODAY,
        childrenList: DEMO.children,
        presence: DEMO.presence,
        ugeplaner: DEMO.ugeplaner,
        threads: DEMO.threads,
        posts: DEMO.posts,
        lessons: DEMO.lessons,
        meetings: DEMO.meetings,
        birthdays: DEMO.birthdays,
        seenKeys: [],
        selectedChild: "ALL",
        activeSubTab: "ugeplaner",
        onMarkSeen: noop,
        onScanAttachment: async () => undefined,
        onOpenUrl: noop,
        onReportUgeplan: noop,
      }),
    );
    expect(aulaHtml).toContain("min-h-[44px]");
    expect(aulaHtml).not.toContain("min-h-[34px]");

    const searchHtml = renderToString(
      h(AulaLocalSearchBar, {
        query: "madpakke",
        hits: [],
        onChangeQuery: noop,
        onSelectHit: noop,
        selectedChild: "Emil",
        includeShared: false,
        onToggleIncludeShared: noop,
      }),
    );
    expect(searchHtml).toContain("min-h-[44px] min-w-[44px]");

    const settingsHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: DEMO.session,
        needsReauth: false,
        childrenCount: DEMO.children.length,
        syncing: false,
        diagnostics: DEMO.diagnostics,
        onRefreshAccount: async () => undefined,
        onLogoutAccount: async () => undefined,
        onOpenAccountGate: noop,
        onLoginMitId: async () => undefined,
        onSyncNow: noop,
        onLogout: async () => undefined,
        onSwitchToDemo: noop,
        onWipeLocalData: async () => undefined,
        onRemoveNoiseRule: noop,
        onResetNoiseFilter: noop,
      }),
    );
    expect(settingsHtml).toContain(
      'class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-clay-border bg-clay-tint',
    );

    const backupHtml = renderToString(h(LocalBackupCard, { bridge }));
    expect(backupHtml).toContain("min-h-[44px]");
    expect(backupHtml).not.toContain("min-h-[40px]");
  });
});
