import { h, options, render } from "preact";
import { describe, expect, it, vi } from "vitest";
import { AulaAuthExpiredError } from "../src/aula/aula-api.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import type { SourceMessageView } from "../src/aula/source-message-lookup.ts";
import { mergeSyncedStatePreservingUserMutations } from "../src/aula/sync-engine.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import { buildBetaReportSubmissionFields } from "../src/auth/beta-report-telemetry.ts";
import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../src/auth/taskero-account-api.ts";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { AULA_MESSAGES_WEB_URL } from "../src/components/SourceMessageExtras.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { formatSyncClockLabel } from "../src/components/TopHeader.tsx";
import { performWipeAllReset } from "../src/controller-action-helpers.ts";
import { handleAulaSyncFailure } from "../src/sync-controller-helpers.ts";
import type { TaskeroAppState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-01";
const DEMO = buildDemoState(TODAY);
const noop = () => undefined;

class MiniEl {
  nodeType = 1;
  data?: string;
  parentNode: MiniEl | null = null;
  childNodes: MiniEl[] = [];
  props: Record<string, string> = {};
  style: Record<string, string> = {};
  on: Record<string, Array<(e: unknown) => void>> = {};
  onclick = null;
  constructor(public tagName?: string) {}
  setAttribute = (k: string, v: string) =>
    Object.assign(this.props, { [k]: v });
  removeAttribute = (k: string) => {
    delete this.props[k];
  };
  insertBefore = (c: MiniEl, ref?: MiniEl | null) => {
    c.parentNode = this;
    const idx = ref ? this.childNodes.indexOf(ref) : this.childNodes.length;
    this.childNodes.splice(idx < 0 ? this.childNodes.length : idx, 0, c);
  };
  removeChild = (c: MiniEl) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f.bind(this)];
  };
  removeEventListener = noop;
}

const textOf = (n: MiniEl): string =>
  n.data ?? n.childNodes.map(textOf).join("");
const findAll = (n: MiniEl, pred: (x: MiniEl) => boolean): MiniEl[] => [
  ...(pred(n) ? [n] : []),
  ...n.childNodes.flatMap((c) => findAll(c, pred)),
];
const flush = () =>
  new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));

function withMiniDom<T>(fn: (root: MiniEl) => Promise<T>): Promise<T> {
  const prevRaf = options.requestAnimationFrame;
  const root = new MiniEl("DIV");
  vi.stubGlobal("window", {
    addEventListener: noop,
    removeEventListener: noop,
    scrollY: 0,
  });
  vi.stubGlobal("document", {
    createElement: (t: string) => new MiniEl(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new MiniEl(t.toUpperCase()),
    createTextNode: (data: string) => ({ nodeType: 3, data, childNodes: [] }),
  });
  options.requestAnimationFrame = queueMicrotask;
  return fn(root).finally(() => {
    render(null, root as unknown as Element);
    options.requestAnimationFrame = prevRaf;
    vi.unstubAllGlobals();
  });
}

async function clickBtn(root: MiniEl, match: RegExp): Promise<boolean> {
  const btn = findAll(
    root,
    (x) =>
      x.tagName === "BUTTON" &&
      match.test(`${textOf(x)} ${x.props["aria-label"] ?? ""}`),
  )[0];
  if (!btn) return false;
  btn.on.click?.[0]?.({ type: "click" });
  await flush();
  return true;
}

describe("QoL Offline/403 Resilience & Multi-Source Privacy Trust UX", () => {
  const setFlag = (setter: (v: boolean) => void) => setter;
  it("offline / stale-cache / Aula 403 & outage resilience preserves cached items & checkmarks", async () => {
    expect(formatSyncClockLabel("2026-12-01T06:15:00Z", TODAY, false)).toBe(
      "Offline · 07:15",
    );
    expect(formatSyncClockLabel(null, TODAY, false)).toBe("Offline");
    expect(formatSyncClockLabel("2026-12-01T06:15:00Z", TODAY, true)).toBe(
      "07:15",
    );
    expect(formatSyncClockLabel("2026-11-30T15:40:00Z", TODAY, true)).toBe(
      "i går 16:40",
    );
    expect(formatSyncClockLabel("2026-11-26T08:05:00Z", TODAY, true)).toBe(
      "26/11 09:05",
    );

    const { bridge } = createFakeAulaBridge();
    let appState: TaskeroAppState = {
      ...DEMO,
      mode: "live",
      session: {
        connected: true,
        authMode: "oauth",
        expiresAt: null,
        lastApiVersion: 23,
      },
      checkedActionIds: ["demo-a1"],
    };
    let needsReauth = false;
    let bannerError: string | null = null;
    const failArgs = {
      bridge,
      isLiveMode: true,
      todayIso: TODAY,
      setNeedsReauth: setFlag((v) => {
        needsReauth = v;
      }),
      setBannerError: (m: string | null) => {
        bannerError = m;
      },
      updateState: (fn: (prev: TaskeroAppState) => TaskeroAppState) => {
        appState = fn(appState);
      },
    };

    const outage = await handleAulaSyncFailure({
      ...failArgs,
      err: new Error("Ingen netværksforbindelse til Aula"),
    });
    expect(outage.isAuthExpired).toBe(false);
    expect(needsReauth).toBe(false);
    expect(bannerError).toContain("Ingen netværksforbindelse");
    expect(appState.actions.length).toBeGreaterThan(0);
    expect(appState.checkedActionIds).toEqual(["demo-a1"]);

    const expired = await handleAulaSyncFailure({
      ...failArgs,
      err: new AulaAuthExpiredError("Aula HTTP 403"),
    });
    expect(expired.isAuthExpired).toBe(true);
    expect(needsReauth).toBe(true);
    expect(appState.checkedActionIds).toEqual(["demo-a1"]);

    const openedUrls: string[] = [];
    const src403: SourceMessageView = {
      sourceKey: "th:403-1",
      kind: "thread",
      title: "Fortrolig besked fra PPR",
      childName: "Emil",
      senderOrAuthor: "Skolepsykolog",
      publishedAt: "2026-12-01T07:00:00Z",
      bodyText: "",
      cohortBadges: [],
      isSensitive403: true,
      attachments: [],
      googleDocLinks: [],
      aulaTarget: null,
      matchedBy: "id",
    };
    await withMiniDom(async (root) => {
      render(
        h(SourceMessageModal, {
          source: src403,
          bridge,
          mode: "demo",
          sessionConnected: false,
          apiVersion: 23,
          onClose: noop,
          onJumpToAula: noop,
          onOpenUrl: (u) => openedUrls.push(u),
        }),
        root as unknown as Element,
      );
      await flush();
      expect(textOf(root)).toContain("begrænset i Aula (403)");
      expect(await clickBtn(root, /Åbn i Aula/)).toBe(true);
      expect(openedUrls).toEqual([AULA_MESSAGES_WEB_URL]);
    });

    const merged = mergeSyncedStatePreservingUserMutations(
      { ...appState, checkedActionIds: ["demo-a1", "demo-a2"] },
      { ...appState, checkedActionIds: ["demo-a1"] },
      appState,
    );
    expect(merged.checkedActionIds).toEqual(["demo-a1", "demo-a2"]);
  });

  it("trust & privacy UX: /privatliv & /vilkaar, 1-click JSON preview, GDPR wipe & zero PII", async () => {
    const { bridge } = createFakeAulaBridge();
    const openUrlSpy = vi
      .spyOn(bridge, "openExternalUrl")
      .mockResolvedValue(undefined);
    const logoutAulaSpy = vi.spyOn(bridge, "logoutAulaAndWipeSession");
    const wipeLocalSpy = vi.fn(async () => undefined);

    await withMiniDom(async (root) => {
      render(
        h(PrivacyAndEngineTab, {
          bridge,
          account: null,
          isEntitled: false,
          mode: "demo",
          session: DEMO.session,
          needsReauth: false,
          childrenCount: 2,
          syncing: false,
          diagnostics: DEMO.diagnostics,
          onRefreshAccount: async () => undefined,
          onLogoutAccount: async () => undefined,
          onOpenAccountGate: noop,
          onLoginMitId: async () => undefined,
          onSyncNow: noop,
          onLogout: async () => undefined,
          onSwitchToDemo: noop,
          onWipeLocalData: wipeLocalSpy,
          onRemoveNoiseRule: noop,
          onResetNoiseFilter: noop,
        }),
        root as unknown as Element,
      );
      await flush();
      expect(await clickBtn(root, /^Privatlivspolitik/)).toBe(true);
      expect(await clickBtn(root, /^Vilkår/)).toBe(true);
      expect(openUrlSpy).toHaveBeenCalledWith(TASKERO_PRIVACY_URL);
      expect(openUrlSpy).toHaveBeenCalledWith(TASKERO_TERMS_URL);

      expect(await clickBtn(root, /Slet alle lokale data/)).toBe(true);
      expect(wipeLocalSpy).not.toHaveBeenCalled();
      expect(textOf(root)).toContain("Er du sikker?");
      expect(await clickBtn(root, /Ja, slet alt lokalt/)).toBe(true);
      expect(wipeLocalSpy).toHaveBeenCalledTimes(1);
    });

    const store = new Map<string, string>([
      ["taskero_mobile_state_v1", '{"mode":"live"}'],
      ["taskero_extra_secret", "abc"],
    ]);
    vi.stubGlobal("localStorage", {
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    });
    let resetState: TaskeroAppState | null = null;
    const logoutAccount = vi.fn(async () => undefined);
    await performWipeAllReset({
      bridge,
      todayIso: TODAY,
      logoutAccount,
      clearOverlap: noop,
      setNeedsReauth: noop,
      setLoginSuccessNotice: noop,
      applyState: (next) => {
        resetState = next;
      },
    });
    expect(store.size).toBe(0);
    expect(logoutAulaSpy).toHaveBeenCalled();
    expect(logoutAccount).toHaveBeenCalledTimes(1);
    expect((resetState as TaskeroAppState | null)?.mode).toBe("demo");
    vi.unstubAllGlobals();

    const piiState: TaskeroAppState = {
      ...DEMO,
      children: [
        {
          id: "c1",
          userId: "u1",
          profileId: "p1",
          name: "Alma Søndergaard",
          firstName: "Alma",
          institutionName: "Solbakkeskolen Nord",
          institutionCode: "991122",
          className: "2.C",
          classGroupId: "g2c",
        },
      ],
      threads: [
        {
          threadId: "th-priv",
          latestMessageId: "m1",
          subject: "1:1 samtale om Alma Søndergaard",
          sender: "Lærer Mette Vestergaard",
          publishedAt: "2026-12-01T07:00:00Z",
          childName: "Alma",
          bodyText:
            "Hej! Ring på 22 33 44 55 eller skriv til mor@example.dk, CPR 010218-1234, Birkevej 14.",
          isSensitive403: false,
          unreadInAula: true,
          actionable: false,
          takeaway: "Privat",
          isMenu: false,
          attachments: [],
          contentHash: "h1",
          debugMeta: {
            matchedChild: "Alma",
            matchReason: "recipient",
            institutionCode: "991122",
            rawKeys: [],
            regardingChildrenRaw: [],
            recipientsRaw: ["Mette Vestergaard", "Mor Søndergaard"],
            sharedWithGroupsRaw: [],
          },
        },
      ],
    };

    const bundleStr = JSON.stringify(
      buildBenchmarkBundlePayload(piiState, TODAY, true, {
        excludePrivateThreads: true,
        note: "Test for Alma Søndergaard 22334455 mor@example.dk",
      }),
    );
    for (const secret of [
      "Alma",
      "Søndergaard",
      "Vestergaard",
      "010218-1234",
      "mor@example.dk",
      "22 33 44 55",
      "22334455",
      "Birkevej 14",
    ]) {
      expect(bundleStr).not.toContain(secret);
    }

    const reportSub = buildBetaReportSubmissionFields({
      target: {
        itemKind: "thread",
        title: "1:1 samtale om Alma Søndergaard",
        assignedChild: "Alma",
        itemData: {
          subject: "1:1 samtale om Alma Søndergaard",
          bodyText: "Ring 22 33 44 55 eller mor@example.dk CPR 010218-1234",
        },
        debugMeta: piiState.threads[0]?.debugMeta,
      },
      childrenList: piiState.children,
      excludePrivateThreads: true,
      includeRawDetails: true,
      anonymize: true,
      expectedChild: "Alma",
      note: "Mail til mor@example.dk",
      platform: "android",
    });
    const reportStr = JSON.stringify(reportSub);
    expect(reportStr).not.toContain("Alma");
    expect(reportStr).not.toContain("010218-1234");
    expect(reportStr).not.toContain("mor@example.dk");

    await withMiniDom(async (root) => {
      const sendSpy = vi.fn(async () => ({
        ok: true,
        reportId: "rep-12345678",
      }));
      render(
        h(BetaSnapshotPromptModal, {
          open: true,
          state: piiState,
          todayIso: TODAY,
          onClose: noop,
          onSendSnapshot: sendSpy,
        }),
        root as unknown as Element,
      );
      await flush();
      expect(textOf(root)).toContain("Anonymisering er altid slået til");
      expect(await clickBtn(root, /Se JSON-data/)).toBe(true);
      const rendered = textOf(root);
      expect(rendered).toContain('"anonymized": true');
      expect(rendered).not.toContain("010218-1234");
      expect(sendSpy).not.toHaveBeenCalled();
    });
  });
});
