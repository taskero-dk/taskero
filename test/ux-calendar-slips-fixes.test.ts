import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  buildCalendarPushProps,
  CalendarAndPushTab,
} from "../src/components/CalendarAndPushTab.tsx";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { IntakeModal } from "../src/components/IntakeModal.tsx";
import { SourceHighlightedBody } from "../src/components/SourceHighlightedBody.tsx";
import { useSlipIntake } from "../src/useSlipIntake.ts";
import { useSourceMessage } from "../src/useSourceMessage.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const flush = (ms = 20) => new Promise((r) => setTimeout(r, ms));
const noop = () => undefined;
const demoState = buildDemoState("2026-12-04");
const kids = demoState.children.slice(0, 1);

type L = (e: unknown) => void;
class N {
  nodeType = 1;
  open = false;
  onclick = null;
  ontoggle = null;
  style: Record<string, string> = {};
  parentNode?: N;
  childNodes: N[] = [];
  on: Record<string, L[]> = {};
  constructor(
    public tagName = "",
    public data?: string,
  ) {
    if (data !== undefined) this.nodeType = 3;
  }
  setAttribute = noop;
  removeAttribute = noop;
  removeEventListener = noop;
  insertBefore(c: N, r?: N | null) {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
    return c;
  }
  removeChild(c: N) {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  }
  addEventListener(t: string, f: L) {
    this.on[t] = [...(this.on[t] ?? []), f];
  }
}
const txt = (n: N): string => n.data ?? n.childNodes.map(txt).join("");
const walk = (n: N): N[] => [n, ...n.childNodes.flatMap(walk)];
const fire = (n: N | undefined, t: string) => {
  for (const f of n?.on[t] ?? [])
    f.call(n, { type: t, target: n, currentTarget: n });
};
const clickBtn = (r: N, q: string, pick = 0) =>
  fire(
    walk(r)
      .filter((x) => x.tagName === "BUTTON" && txt(x).includes(q))
      .at(pick),
    "click",
  );

async function withDom(fn: (root: N) => Promise<void>) {
  const g = globalThis as Record<string, unknown>;
  const [pd, pw, pr] = [g.document, g.window, options.requestAnimationFrame];
  g.document = {
    createElement: (t: string) => new N(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new N(t.toUpperCase()),
    createTextNode: (d: string) => new N("", d),
  };
  g.window = { addEventListener: noop, removeEventListener: noop };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const root = new N("DIV");
  try {
    await fn(root);
  } finally {
    render(null, root as unknown as Element);
    Object.assign(g, { document: pd, window: pw });
    options.requestAnimationFrame = pr;
  }
}

const mkAct = (o: Partial<ExtractedAction> = {}): ExtractedAction => ({
  id: "a1",
  child: "Freja",
  source: "photo",
  date: "2026-12-09",
  deadline: "2026-12-04",
  type: "husk",
  title: "Julehygge for 2.a",
  timePlace: "17.15-19.00, Sal",
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: "Vi mødes 17.15-19.00.",
  prepLeadDays: 1,
  smsRsvpHref: null,
  ...o,
});

describe("Interactive UX fixes: permissions, IntakeModal, calendar toggles & source hooks", () => {
  it("guards push/calendar permissions, uses Indstillinger hints, iOS copy & test-pack id", async () => {
    const base = createFakeAulaBridge().bridge;
    const onSendTestPush = vi.fn(async () => undefined);
    let allowPush = false;
    const bridge = {
      ...base,
      isAndroid: () => false,
      isIos: () => true,
      getPlatform: () => "ios" as const,
      getDeviceInfo: async () => ({
        ...(await base.getDeviceInfo()),
        hasCalendarPerm: false,
        hasNotificationPerm: false,
      }),
      requestNotificationPermission: async () => allowPush,
      requestCalendarPermissions: async () => false,
    };
    await withDom(async (root) => {
      render(
        h(CalendarAndPushTab, {
          bridge,
          selectedCalendarId: null,
          autoCalendarSync: false,
          eveningWindowEnabled: false,
          backgroundSyncEnabled: false,
          lastCalendarSyncResult: null,
          onSelectCalendar: noop,
          onToggleAutoCalSync: noop,
          onToggleEveningWindow: noop,
          onToggleBackgroundSync: noop,
          onSyncCalendarNow: async () => undefined,
          onSendTestPush,
        }),
        root as unknown as Element,
      );
      await flush();
      const out = txt(root);
      expect(out).toContain("Direkte i iPhones kalender");
      expect(out).toContain("Ingen kalenderfiler at hente");
      expect(out).toContain("Rediger / + -> Tilføj widget");
      expect(out).not.toContain("EventKit-kalender");
      expect(out).not.toContain("—");

      clickBtn(root, "send test-push");
      await flush();
      expect(onSendTestPush).not.toHaveBeenCalled();
      expect(txt(root)).toContain("Indstillinger -> Taskero -> Notifikationer");
      expect(txt(root)).not.toContain("Test-push sendt!");

      allowPush = true;
      clickBtn(root, "send test-push");
      await flush();
      expect(onSendTestPush).toHaveBeenCalledTimes(1);
      expect(txt(root)).toContain("langt tryk på notifikationen");

      clickBtn(root, "Opret eller vælg");
      await flush();
      expect(txt(root)).toContain("Indstillinger -> Taskero -> Kalendere");
    });

    const postPack = vi.fn(async () => ({ ok: true }));
    const ctrl = buildCalendarPushProps(
      {
        state: buildDemoState("2026-12-04"),
        updateState: noop,
        handleSyncCalendarNow: async () => undefined,
      },
      { ...base, postPackNotification: postPack },
    );
    await ctrl.onSendTestPush();
    expect(postPack).toHaveBeenCalledWith(
      expect.objectContaining({ id: "test-pack", actionId: "test-pack" }),
    );
  });

  it("shows failed OCR inside IntakeModal without green banner and surfaces useSlipIntake errors", async () => {
    const base = createFakeAulaBridge().bridge;
    const errB = {
      ...base,
      extractImageOrPdfText: async () => ({
        ok: false,
        text: "",
        pages: 0,
        engine: "mlkit" as const,
        error: "OCR fejl",
      }),
    };
    let hookOut: ReturnType<typeof useSlipIntake> | null = null;
    const IntakeH = () => {
      hookOut = useSlipIntake({
        bridge: errB,
        getState: () => buildDemoState("2026-12-04"),
        todayIso: "2026-12-04",
        requireEntitlement: () => false,
        applyState: noop,
        setBannerError: noop,
      });
      return null;
    };
    await withDom(async (root) => {
      render(
        h("div", {}, [
          h(IntakeModal, {
            open: true,
            childrenList: kids,
            bridge: errB,
            initialText: "",
            initialError: "OCR fejl",
            sourceLabel: "Delt billede",
            onClose: noop,
            onExtractDrafts: async () => ({
              drafts: [],
              normalizedOcrText: "",
              engineLabel: "regex",
              fallbackBlankUsed: true,
            }),
            onConfirmDrafts: async () => 0,
          }),
          h(IntakeH, {}),
        ]),
        root as unknown as Element,
      );
      await flush();
      expect(txt(root)).toContain("OCR fejl");
      expect(txt(root)).not.toContain("Klar til gennemgang");
      await hookOut?.handleIncomingShare({
        uri: "file:///s.jpg",
        fileName: "s.jpg",
      });
      await flush();
      expect(hookOut?.intakeError).toBe("OCR fejl");
      const slipRes = await hookOut?.handleExtractSlipDrafts("Husk");
      expect(slipRes).toBeDefined();
    });
  });

  it("toggles birthdays, strips deadline date on tap, notifies filter switch & flips details arrow", async () => {
    const onOpen = vi.fn();
    const dl = mkAct({
      id: "dl1",
      title: "Julefest",
      date: "2026-12-12",
      deadline: "2026-12-06",
      type: "svarfrist",
    });
    const bday = {
      profileId: "b1",
      name: "Noah K",
      childName: "Freja",
      nextDateIso: "2026-12-08",
      daysUntil: 4,
      turningAge: 8,
    };
    const state = buildDemoState("2026-12-04");
    let hookSrc: ReturnType<typeof useSourceMessage> | null = null;
    const SrcH = () => {
      hookSrc = useSourceMessage({
        state,
        selectedChild: "Freja",
        setSelectedChild: noop,
        setTab: noop,
        updateState: noop,
      });
      return null;
    };
    const longBody = [
      `Mandag:\n${"Almindelig skoledag i klassen. ".repeat(5)}`,
      "Tirsdag:\nHusk gummistøvler og regntøj i skoven hele dagen.",
      `Onsdag:\n${"Engelsk og værksted frem til frokost. ".repeat(4)}`,
    ].join("\n\n");

    await withDom(async (root) => {
      render(
        h(CalendarEventsTab, {
          todayIso: "2026-12-04",
          actions: [dl],
          birthdays: [bday],
          selectedChild: "ALL",
          autoCalendarSync: true,
          selectedCalendarId: "cal-1",
          onOpenActionSource: onOpen,
          canOpenActionSource: () => true,
        }),
        root as unknown as Element,
      );
      await flush();
      expect(txt(root)).toContain("Aktiv ✓");
      expect(txt(root)).toContain("Noah K");
      clickBtn(root, "Klassekammerat-fødselsdage");
      await flush();
      expect(txt(root)).toContain("(skjult)");
      expect(txt(root)).not.toContain("Noah K");
      clickBtn(root, "Frist: Julefest", -1);
      expect(onOpen).toHaveBeenCalledWith(
        expect.objectContaining({
          id: "dl1",
          date: null,
          deadline: "2026-12-06",
        }),
      );

      render(
        h("div", {}, [
          h(SrcH, {}),
          h(SourceHighlightedBody, {
            bodyText: longBody,
            focusQuote: "gummistøvler og regntøj",
            sourceKind: "post",
          }),
        ]),
        root as unknown as Element,
      );
      await flush();
      expect(typeof hookSrc?.openDirectSource).toBe("function");
      hookSrc?.jumpToAula({
        subTab: "indbakke",
        focusKey: "post:p1",
        includeAllInInbox: false,
        includeSharedInInbox: false,
        nextSelectedChild: "ALL",
      });
      await flush();
      expect(hookSrc?.childFilterNotice).toContain("Alle børn");
      expect(txt(root)).toContain("Vis hele beskeden ▾");
      const det = walk(root).find((x) => x.tagName === "DETAILS");
      expect(det).toBeTruthy();
      if (det) det.open = true;
      fire(det, "toggle");
      await flush();
      expect(txt(root)).toContain("Vis hele beskeden ▴");
    });
  });
});
