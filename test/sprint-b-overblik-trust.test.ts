import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { syncWidgetAndNotifications } from "../src/aula/sync-helpers.ts";
import { AulaConnectionCard } from "../src/components/AulaConnectionCard.tsx";
import { OverblikHeroCard } from "../src/components/OverblikHeroCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { TopHeader } from "../src/components/TopHeader.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const THU = "2026-11-26";
const FRI = "2026-11-27";
const MON = "2026-11-30";
const WED = "2026-12-02";

const baseAct = buildDemoState(THU).actions[0] as ExtractedAction;
const mkAct = (
  over: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction => ({
  ...baseAct,
  child: "Emil",
  date: FRI,
  deadline: null,
  type: "husk",
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  quote: over.title,
  ...over,
});

const noop = () => undefined;
const asyncNoop = async () => undefined;
const overblikProps = (over: Partial<Parameters<typeof OverblikTab>[0]>) => ({
  todayIso: THU,
  actions: [],
  checkedIds: [],
  presence: [],
  lunchMenus: [],
  selectedChild: "ALL",
  showTomorrow: true,
  copiedBox: null,
  onToggleChecked: noop,
  onCopyMobilePay: noop,
  onOpenUrl: noop,
  onOpenIntake: noop,
  ...over,
});

class StubEl {
  parentNode: StubEl | null = null;
  childNodes: StubEl[] = [];
  props: Record<string, unknown> = {};
  listeners: Record<string, Array<(e: unknown) => void>> = {};
  onclick = null;
  constructor(
    public nodeType: number,
    public tagName?: string,
    public data?: string,
  ) {}
  setAttribute = (k: string, v: string) => (this.props[k] = v);
  removeAttribute = noop;
  insertBefore = (n: StubEl, ref?: StubEl | null) => {
    n.parentNode = this;
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    this.childNodes.splice(i >= 0 ? i : this.childNodes.length, 0, n);
    return n;
  };
  removeChild = (n: StubEl) => {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    return n;
  };
  addEventListener = (t: string, fn: (e: unknown) => void) =>
    (this.listeners[t] = [...(this.listeners[t] ?? []), fn]);
  removeEventListener = noop;
  text = (): string =>
    this.nodeType === 3
      ? (this.data ?? "")
      : this.childNodes.map((c) => c.text()).join("");
  findAll = (p: (n: StubEl) => boolean): StubEl[] => [
    ...(p(this) ? [this] : []),
    ...this.childNodes.flatMap((c) => c.findAll(p)),
  ];
}

afterEach(() => vi.useRealTimers());

describe("Sprint B: 20:00 evening trust, focus-day parity & settings polish", () => {
  it("keeps [today..focus] payments/RSVPs/birthdays visible at 20:00 and blocks false ready celebration", () => {
    const bagTom = mkAct({ id: "bag-1", title: "Husk svømmetøj" });
    const payTom = mkAct({
      id: "pay-1",
      title: "Betal turgebyr",
      type: "betaling",
      date: WED,
      deadline: FRI,
      mobilePayBox: "5566CD",
      amountDkk: 75,
    });
    const rsvpToday = mkAct({
      id: "rsvp-today",
      title: "Svar på skolefest",
      type: "svarfrist",
      date: THU,
      deadline: THU,
    });
    const bdayLater = mkAct({
      id: "bday-later",
      title: "Fødselsdag hos Noah",
      type: "foedselsdag",
      date: WED,
      deadline: "2026-12-01",
    });

    const eve = resolveCircadianPhase({
      now: "2026-11-26T20:00:00+01:00",
      actions: [bagTom, payTom, rsvpToday, bdayLater],
      doneIds: ["bag-1"],
    });
    expect(eve.phase).toBe("evening_prep");
    expect(eve.activePending.map((a) => a.id)).toEqual(["rsvp-today", "pay-1"]);
    expect(eve.dueParentTasks.map((a) => a.id)).toEqual([
      "rsvp-today",
      "pay-1",
    ]);
    expect(eve.hiddenParentTasks.map((a) => a.id)).toEqual(["bday-later"]);

    const props = overblikProps({
      now: "2026-11-26T20:00:00+01:00",
      actions: [bagTom, payTom, rsvpToday, bdayLater],
      checkedIds: ["bag-1"],
    });
    const htmlPending = renderToString(h(OverblikTab, props));
    for (const txt of [
      "Betal turgebyr",
      "Svar på skolefest",
      "2 betaling / svarfrist til i morgen",
      "Fødselsdag hos Noah",
    ]) {
      expect(htmlPending).toContain(txt);
    }
    expect(htmlPending).not.toContain("Alt er parat til i morgen 🎉");

    const heroRsvp = renderToString(
      h(OverblikHeroCard, {
        todayIso: THU,
        showTomorrow: true,
        startIsoOverride: FRI,
        focusIsoOverride: FRI,
        pendingActions: [rsvpToday],
        doneCount: 1,
        doneActions: [bagTom],
        presence: [],
      }),
    );
    expect(heroRsvp).toContain("1 svarfrist til i morgen");
    expect(heroRsvp).not.toContain("Alt er parat til i morgen 🎉");

    const htmlCleared = renderToString(
      h(OverblikTab, {
        ...props,
        checkedIds: ["bag-1", "pay-1", "rsvp-today"],
      }),
    );
    expect(htmlCleared).toContain("Alt er parat til i morgen 🎉");
  });

  it("wires TopHeader toggle, eveningWindowEnabled, and DemoConnectBanner for entitled users", () => {
    const todayChg = mkAct({
      id: "tod-chg",
      title: "Mødetid flyttet kl. 9",
      type: "aendring",
      date: THU,
    });
    const tomBag = mkAct({ id: "tom-bag", title: "Husk madpakke" });

    const forcedTom = renderToString(
      h(OverblikTab, {
        ...overblikProps({
          now: "2026-11-26T10:30:00+01:00",
          actions: [todayChg, tomBag],
        }),
        mode: "demo",
        isEntitled: true,
        onConnectMitId: noop,
      }),
    );
    for (const txt of [
      "Husk madpakke",
      "Du ser eksempeldata · Forbind Aula med MitID",
      "Forbind Aula",
      "Seddel-scanner &amp; deling virker også uden Aula",
    ])
      expect(forcedTom).toContain(txt);

    const disabledEve = renderToString(
      h(OverblikTab, {
        ...overblikProps({
          now: "2026-11-26T20:00:00+01:00",
          actions: [todayChg, tomBag],
          showTomorrow: false,
        }),
        eveningWindowEnabled: false,
        mode: "live",
        isEntitled: true,
      }),
    );
    const [hero0] = disabledEve.split("</section>");
    expect(hero0).toContain("Mødetid flyttet kl. 9");
    expect(hero0).not.toContain("Husk madpakke");
    expect(disabledEve).not.toContain("Du ser eksempeldata");

    const hdr = {
      mode: "demo" as const,
      session: buildDemoState(THU).session,
      syncing: false,
      childrenList: [],
      presence: [],
      selectedChild: "ALL",
      showTomorrow: true,
      flipReason: "evening" as const,
      isDark: false,
      accountSubtitle: "Beta",
      onSelectChild: noop,
      onToggleTomorrow: noop,
      onSyncNow: noop,
      onToggleTheme: noop,
    };
    expect(renderToString(h(TopHeader, hdr))).toContain('aria-pressed="true"');
  });

  it("syncs widget and notifications with Friday->Monday and eveningWindowEnabled parity", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-27T18:30:00+01:00"));
    const { bridge, widgetPayloads, notifications } = createFakeAulaBridge();
    const base = buildDemoState(FRI);
    const monBag = mkAct({ id: "mon-1", title: "Husk svømmetøj", date: MON });
    const monPay = mkAct({
      id: "mon-pay",
      title: "Klassekasse",
      type: "betaling",
      date: MON,
    });
    await syncWidgetAndNotifications(
      {
        ...base,
        eveningWindowEnabled: true,
        actions: [monBag, monPay],
        checkedActionIds: [],
        notifiedActionKeys: [],
      },
      bridge,
      FRI,
      true,
    );
    expect(widgetPayloads.at(-1)?.headline).toBe("Forbered til mandag (2)");
    expect(notifications.map((n) => n.title)).toEqual([
      "🎒 Forbered til mandag (Emil)",
      "📋 Husk inden mandag (Emil)",
    ]);

    vi.setSystemTime(new Date("2026-11-26T20:00:00+01:00"));
    const { bridge: b2, widgetPayloads: w2 } = createFakeAulaBridge();
    await syncWidgetAndNotifications(
      {
        ...base,
        eveningWindowEnabled: false,
        actions: [
          mkAct({
            id: "thu-1",
            title: "Dagens ændring",
            type: "aendring",
            date: THU,
          }),
          monBag,
        ],
        checkedActionIds: [],
        notifiedActionKeys: [],
      },
      b2,
      THU,
      false,
    );
    expect(w2.at(-1)?.headline).toBe("I dag (1)");
  });

  it("polishes Settings (Indstillinger label, two-step wipe, collapsed details, no OTP, copy & line guards)", async () => {
    const state = buildDemoState(THU);
    expect(
      renderToString(
        h(AulaConnectionCard, {
          mode: "demo",
          session: state.session,
          needsReauth: false,
          childrenCount: 2,
          lastSyncAt: null,
          syncing: false,
          onLoginMitId: asyncNoop,
          onSyncNow: noop,
          onLogout: asyncNoop,
          onSwitchToDemo: noop,
        }),
      ),
    ).not.toContain("Direkte 4-cifret");

    const { bridge } = createFakeAulaBridge();
    const onWipe = vi.fn(asyncNoop);
    const pProps = {
      bridge,
      account: null,
      isEntitled: false,
      mode: "demo" as const,
      session: state.session,
      needsReauth: false,
      childrenCount: 2,
      syncing: false,
      diagnostics: state.diagnostics,
      onRefreshAccount: asyncNoop,
      onLogoutAccount: asyncNoop,
      onOpenAccountGate: noop,
      onLoginMitId: asyncNoop,
      onSyncNow: noop,
      onLogout: asyncNoop,
      onSwitchToDemo: noop,
      onWipeLocalData: onWipe,
      onRemoveNoiseRule: noop,
      onResetNoiseFilter: noop,
    };
    const tabHtml = renderToString(h(PrivacyAndEngineTab, pProps));
    expect(tabHtml).toContain("Avanceret &amp; Beta-værktøjer");
    expect(tabHtml).toMatch(/<details\b(?![^>]*\bopen\b)/);

    const root = new StubEl(1, "DIV");
    const g = globalThis as Record<string, unknown>;
    const [prevDoc, prevWin, prevRaf] = [
      g.document,
      g.window,
      options.requestAnimationFrame,
    ];
    g.window = { addEventListener: noop, removeEventListener: noop };
    g.document = {
      createElement: (t: string) => new StubEl(1, t.toUpperCase()),
      createElementNS: (_: string, t: string) => new StubEl(1, t.toUpperCase()),
      createTextNode: (d: string) => new StubEl(3, undefined, d),
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    try {
      render(h(PrivacyAndEngineTab, pProps), root as unknown as Element);
      await flush();
      const click = async (lbl: string) => {
        const b = root.findAll(
          (n) => n.tagName === "BUTTON" && n.text().includes(lbl),
        )[0];
        expect(b).toBeTruthy();
        b?.listeners.click?.[0]?.call(b, { type: "click" });
        await flush();
      };
      await click("Slet alle lokale data");
      expect(onWipe).toHaveBeenCalledTimes(0);
      expect(root.text()).toContain("Er du sikker?");
      await click("Annuller");
      expect(onWipe).toHaveBeenCalledTimes(0);
      await click("Slet alle lokale data");
      await click("Ja, slet alt lokalt");
      expect(onWipe).toHaveBeenCalledTimes(1);
    } finally {
      render(null, root as unknown as Element);
      await flush();
      g.document = prevDoc;
      g.window = prevWin;
      options.requestAnimationFrame = prevRaf;
    }

    const appSrc = readFileSync(resolve(MOBILE_ROOT, "src/App.tsx"), "utf8");
    const dockSrc = readFileSync(
      resolve(MOBILE_ROOT, "src/components/BottomDockNav.tsx"),
      "utf8",
    );
    expect(dockSrc).toContain('["privatliv", ShieldLockIcon, "Indstillinger"]');
    expect(appSrc).toContain("<BottomDockNav");
    expect(appSrc).not.toContain('"MitID & AI"');
    expect(dockSrc).not.toContain('"MitID & AI"');
  });
});
