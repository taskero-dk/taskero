import type { ExtractedAction } from "skole-parser";
import { h, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { reconcileSkemaAndUgeplan } from "../src/aula/skema-ugeplan-reconciler.ts";
import type { SourceMessageView } from "../src/aula/source-message-lookup.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import {
  ActionCardMenu,
  ActionCardMenuTrigger,
} from "../src/components/ActionCardMenu.tsx";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import { DeleteAccountButtonAndModal } from "../src/components/DeleteAccountButtonAndModal.tsx";
import { AULA_MESSAGES_WEB_URL } from "../src/components/SourceMessageExtras.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { TopHeader } from "../src/components/TopHeader.tsx";
import type { UgeplanDocument } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";
import { withFakeDom } from "./ux-noise-dom-helper.ts";

const noop = () => undefined;

function makeAction(overrides: Partial<ExtractedAction> = {}): ExtractedAction {
  return {
    id: overrides.id ?? "act-1",
    child: overrides.child ?? "Emil",
    source: overrides.source ?? "prose",
    date: overrides.date ?? "2026-11-26",
    deadline: overrides.deadline ?? null,
    type: overrides.type ?? "husk",
    title: overrides.title ?? "Husk idrætstøj",
    timePlace: overrides.timePlace ?? null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: overrides.quote ?? "Husk idrætstøj torsdag.",
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

describe("Build 60 Mobile Trust: PE reconciler, BetaReport privacy, Onboarding CTA, 403 & A11y", () => {
  it("1. PE reconciler keeps timetable PE gear on omission while honoring explicit cancellations & replacements", () => {
    const baseDoc = (
      id: string,
      childName: string,
      sections: UgeplanDocument["sections"],
    ): UgeplanDocument => ({
      id,
      childId: childName.toLowerCase(),
      childName,
      weekKey: "naeste_uge",
      isoWeek: "2026-W49",
      provider: "EasyIQ",
      sections,
      plainText: sections.map((s) => `${s.heading}\n${s.body}`).join("\n"),
      contentHash: id,
    });

    const res = reconcileSkemaAndUgeplan({
      todayIso: "2026-11-26",
      calendarLessons: [
        { child: "Alma", date: "2026-12-02", subject: "Idræt" },
        { child: "Emil", date: "2026-12-02", subject: "Idræt" },
        { child: "Freja", date: "2026-12-02", subject: "Idræt" },
        { child: "Freja", date: "2026-12-04", subject: "IDR" },
      ],
      weekPlanDocs: [
        baseDoc("doc-omit", "Alma", [
          { heading: "2026-11-30 · Generelt om ugen", body: "God uge." },
          { heading: "2026-11-30 · Dansk", body: "Læsning" },
          { heading: "2026-12-01 · Matematik", body: "Geometri" },
          { heading: "2026-12-02 · Billedkunst", body: "Klip og klistre" },
        ]),
        baseDoc("doc-cancel", "Emil", [
          {
            heading: "2026-11-30 · Generelt om ugen",
            body: "Ingen idræt onsdag 2/12 - vi har juleklip.",
          },
          { heading: "2026-12-02 · Billedkunst", body: "Juleklip hele dagen." },
        ]),
        baseDoc("doc-replace", "Freja", [
          {
            heading: "2026-12-02 · Onsdag",
            body: "Idræt erstattes af musik i salen.",
          },
          { heading: "2026-12-04 · Fredag", body: "Almindelig skoledag." },
        ]),
      ],
      extractedActions: [],
      actionSourceMap: {},
      actionProducedBy: {},
    });

    expect(res.silentPeAlerts).toHaveLength(0);
    expect(
      res.actions.some((a) => /ingen idræt i ugeplanen/i.test(a.title)),
    ).toBe(false);
    expect(
      res.actions.some(
        (a) =>
          a.child === "Alma" &&
          a.date === "2026-12-02" &&
          a.title === "Husk idrætstøj (fra skema)",
      ),
    ).toBe(true);
    expect(
      res.actions.some((a) => a.child === "Emil" && /idrætstøj/i.test(a.title)),
    ).toBe(false);
    expect(
      res.actions.some(
        (a) =>
          a.child === "Freja" &&
          a.date === "2026-12-02" &&
          /idrætstøj/i.test(a.title),
      ),
    ).toBe(false);
    expect(
      res.actions.some(
        (a) =>
          a.child === "Freja" &&
          a.date === "2026-12-04" &&
          a.title === "Husk idrætstøj (fra skema)",
      ),
    ).toBe(true);
  });

  it("2. BetaReportModal defaults includeRawDetails to false (strict opt-in) and closes on Escape", async () => {
    const { bridge } = createFakeAulaBridge();
    const target = {
      itemKind: "action" as const,
      title: "Husk regntøj",
      assignedChild: "Emil",
      itemData: { id: "a1", quote: "Hemmeligt ugeplansudsnit" },
    };
    const html = renderToString(
      h(BetaReportModal, {
        target,
        childrenList: [],
        accountToken: "tok",
        bridge,
        onClose: noop,
      }),
    );
    expect(html).not.toMatch(/type="checkbox"[^>]*checked/);
    expect(html).toContain('aria-label="Luk"');
    expect(html).toContain("min-h-[44px] min-w-[44px]");

    await withFakeDom(async (root, _fire, flush) => {
      const onClose = vi.fn();
      render(
        h(BetaReportModal, {
          target,
          childrenList: [],
          accountToken: "tok",
          bridge,
          onClose,
        }),
        root as unknown as Element,
      );
      await flush();
      const cb = root.find(
        (n) => n.tagName === "INPUT" && n.attrs.type === "checkbox",
      )[0];
      expect(cb?.checked).toBe(false);
      (
        globalThis.window as unknown as {
          dispatchEvent: (ev: { type: string; key: string }) => void;
        }
      ).dispatchEvent({ type: "keydown", key: "Escape" });
      await flush();
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("3. AccountGateScreen elevates 'Se interaktiv demo uden konto' above auth tabs", () => {
    const html = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: true,
        busy: false,
        error: null,
        onLogin: async () => undefined,
        onRefresh: async () => null,
        onLogout: async () => undefined,
        onOpenExternalUrl: noop,
        onOpenDemoPreview: noop,
      }),
    );
    const demoIdx = html.indexOf("Se interaktiv demo uden konto");
    const signupIdx = html.indexOf("Kom i gang (gratis)");
    const passIdx = html.indexOf("Log ind med kodeord");
    expect(demoIdx).toBeGreaterThan(-1);
    expect(demoIdx).toBeLessThan(signupIdx);
    expect(demoIdx).toBeLessThan(passIdx);
  });

  it("5. SourceMessageModal shows direct 'Åbn i Aula' CTA on 403 restricted threads", async () => {
    const { bridge } = createFakeAulaBridge();
    const src403: SourceMessageView = {
      kind: "thread",
      sourceKey: "th:secret-403",
      title: "Samtale om trivsel",
      senderOrAuthor: "Klasselærer",
      childName: "Emil",
      cohortBadges: ["2.A"],
      publishedAt: "2026-11-26T09:00:00+01:00",
      bodyText: "Følsom besked — åbn i Aula for at læse med MitID.",
      isSensitive403: true,
      attachments: [],
      googleDocLinks: [],
      aulaTarget: null,
      matchedBy: "id",
    };
    const openSpy = vi.fn();
    await withFakeDom(async (root, _fire, flush) => {
      render(
        h(SourceMessageModal, {
          source: src403,
          bridge,
          mode: "demo",
          sessionConnected: false,
          apiVersion: 25,
          onClose: noop,
          onJumpToAula: noop,
          onOpenUrl: openSpy,
        }),
        root as unknown as Element,
      );
      await flush();
      const aulaBtn = root.find(
        (n) => n.tagName === "BUTTON" && n.txt().includes("Åbn i Aula"),
      )[0];
      expect(aulaBtn).toBeDefined();
      expect(aulaBtn?.attrs.class).toContain("min-h-[44px]");
      aulaBtn?.dispatch("click");
      await flush();
      expect(openSpy).toHaveBeenCalledWith(AULA_MESSAGES_WEB_URL);
    });
  });

  it("6. TopHeader, ActionCardMenu & DeleteAccountButtonAndModal enforce >= 44px tap targets and Escape close", async () => {
    const headerHtml = renderToString(
      h(TopHeader, {
        mode: "demo",
        session: {
          connected: false,
          authMode: "none",
          expiresAt: null,
          lastApiVersion: 25,
        },
        syncing: false,
        childrenList: [],
        selectedChild: "ALL",
        showTomorrow: false,
        isDark: false,
        onSelectChild: noop,
        onToggleTomorrow: noop,
        onSyncNow: noop,
        onToggleTheme: noop,
      }),
    );
    expect(headerHtml).toMatch(
      /aria-label="Skift tema"[^>]*min-h-\[44px\] min-w-\[44px\]/,
    );
    expect(headerHtml).toMatch(
      /aria-label="Opdatér Aula"[^>]*min-h-\[44px\] min-w-\[44px\]/,
    );

    const trigHtml = renderToString(
      h(ActionCardMenuTrigger, { open: false, onToggle: noop }),
    );
    expect(trigHtml).toContain("min-h-[44px] min-w-[44px]");
    const menuHtml = renderToString(
      h(ActionCardMenu, {
        action: makeAction(),
        sourceLabel: "Aula-opslag",
        showQuote: false,
        onToggleQuote: noop,
        onOpenSource: noop,
      }),
    );
    expect(menuHtml).toContain("min-h-[44px]");
    expect(menuHtml).not.toContain("min-h-[40px]");

    await withFakeDom(async (root, _fire, flush) => {
      render(
        h(DeleteAccountButtonAndModal, {
          email: "foraelder@eksempel.dk",
          defaultOpen: true,
          onDeleteAccount: async () => true,
        }),
        root as unknown as Element,
      );
      await flush();
      expect(root.find((n) => n.attrs.role === "dialog").length).toBe(1);
      const closeBtn = root.find((n) => n.attrs["aria-label"] === "Luk")[0];
      expect(closeBtn?.attrs.class).toContain("min-h-[44px] min-w-[44px]");
      (
        globalThis.window as unknown as {
          dispatchEvent: (ev: { type: string; key: string }) => void;
        }
      ).dispatchEvent({ type: "keydown", key: "Escape" });
      await flush();
      expect(root.find((n) => n.attrs.role === "dialog").length).toBe(0);
    });
  });
});
