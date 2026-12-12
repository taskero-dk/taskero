import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ExtractedAction,
  extractHeuristicActions,
} from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEADLINE_MILESTONE_SUFFIX,
  expandDualDateMilestones,
  getOverdueDeadlineIso,
} from "../src/aula/action-milestones.ts";
import { appendSkoleportalSections } from "../src/aula/easyiq-parser.ts";
import { formatPresencePillText } from "../src/aula/hero-card-helpers.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import {
  nativeBridge,
  recordBetaFeedbackSubmittedSafe,
} from "../src/bridge/native-bridge.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import {
  BETA_NUDGE_DISMISS_MS,
  BETA_NUDGE_GRACE_MS,
  BETA_NUDGE_SUBMIT_MS,
  BetaFeedbackNudgeBanner,
  ensureBetaNudgeFirstSeen,
} from "../src/components/BetaFounderPromptCard.tsx";
import type { TaskeroAppState } from "../src/types.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const g = globalThis as Record<string, unknown>;
const prevLs = g.localStorage;

afterEach(() => {
  g.localStorage = prevLs;
  vi.restoreAllMocks();
});

function installStorage() {
  const s = new Map<string, string>();
  g.localStorage = {
    getItem: (k: string) => s.get(k) ?? null,
    setItem: (k: string, v: string) => s.set(k, v),
    removeItem: (k: string) => s.delete(k),
  };
}

describe("Build 55 UX, iOS nudge, EasyIQ headTag & scrubber hardening", () => {
  it("formats hero check-in pill with Tjekket ind: prefix", () => {
    const active = {
      childId: "c1",
      childName: "Freja",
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
    };
    expect(formatPresencePillText(active)).toBe(
      "Freja: Til stede (SFO Nord) · Tjekket ind: 07:55 · Hentes 15:30",
    );
    expect(
      formatPresencePillText({ ...active, isPickedUp: true }),
    ).not.toContain("Tjekket ind:");
    expect(
      formatPresencePillText({ ...active, statusCode: 1, statusLabel: "Syg" }),
    ).toBe("Freja: Syg");
  });

  it("hides past S.U. pill when event is tomorrow and lets parents dismiss earlier S.U. in 1 tap", async () => {
    const base: ExtractedAction = {
      id: "ev-55",
      child: "Freja",
      source: "photo",
      date: "2026-12-09",
      deadline: "2026-12-04",
      type: "husk",
      title: "Julehygge for 2.a",
      timePlace: "17.15, Hal 1",
      rsvpPhone: "12345678",
      mobilePayBox: null,
      amountDkk: null,
      url: null,
      quote: "SU senest 4/12.",
      prepLeadDays: 1,
      smsRsvpHref: "sms:12345678?body=Ja",
    };

    const [tomorrowEv] = expandDualDateMilestones([base], "2026-12-08");
    expect(getOverdueDeadlineIso(tomorrowEv as ExtractedAction)).toBeNull();

    const [farEv] = expandDualDateMilestones([base], "2026-12-05");
    expect(getOverdueDeadlineIso(farEv as ExtractedAction)).toBe("2026-12-04");

    const onCheck = vi.fn();
    const prevDoc = g.document;
    const prevWin = g.window;
    const prevRaf = options.requestAnimationFrame;
    class NodeMock {
      onclick = null;
      childNodes: NodeMock[] = [];
      on: Record<string, Array<(e: unknown) => void>> = {};
      style: Record<string, string> = {};
      attrs: Record<string, string> = {};
      nodeType = 1;
      constructor(
        public tagName = "",
        public data?: string,
      ) {
        if (data !== undefined) this.nodeType = 3;
      }
      setAttribute = (k: string, v: string) => {
        this.attrs[k] = String(v);
      };
      removeAttribute = (k: string) => {
        delete this.attrs[k];
      };
      removeEventListener = () => undefined;
      addEventListener = (t: string, fn: (e: unknown) => void) => {
        this.on[t] = [...(this.on[t] ?? []), fn.bind(this)];
      };
      insertBefore(c: NodeMock, r?: NodeMock | null) {
        this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
        return c;
      }
      removeChild(c: NodeMock) {
        this.childNodes = this.childNodes.filter((x) => x !== c);
        return c;
      }
    }
    const textOf = (n: NodeMock): string =>
      n.data ?? n.childNodes.map(textOf).join("");
    const walk = (n: NodeMock): NodeMock[] => [
      n,
      ...n.childNodes.flatMap(walk),
    ];
    g.document = {
      createElement: (t: string) => new NodeMock(t.toUpperCase()),
      createElementNS: (_: string, t: string) => new NodeMock(t.toUpperCase()),
      createTextNode: (d: string) => new NodeMock("", d),
    };
    g.window = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const root = new NodeMock("DIV");
    try {
      render(
        h(ActionCard, {
          action: farEv as ExtractedAction,
          copiedBox: null,
          onCheck,
          onCopyMobilePay: () => undefined,
          onOpenUrl: () => undefined,
        }),
        root as unknown as Element,
      );
      await new Promise((r) => setTimeout(r, 10));
      expect(textOf(root)).toContain("S.U. var d. 4/12");
      const ackBtn = walk(root).find(
        (n) => n.tagName === "BUTTON" && textOf(n).includes("Svaret ✓"),
      );
      expect(ackBtn).toBeDefined();
      for (const fn of ackBtn?.on.click ?? []) {
        fn({ type: "click", target: ackBtn });
      }
      expect(onCheck).toHaveBeenCalledWith(`ev-55${DEADLINE_MILESTONE_SUFFIX}`);
    } finally {
      render(null, root as unknown as Element);
      Object.assign(g, { document: prevDoc, window: prevWin });
      options.requestAnimationFrame = prevRaf;
    }

    const [clearedEv] = expandDualDateMilestones([base], "2026-12-05", [
      `ev-55${DEADLINE_MILESTONE_SUFFIX}`,
    ]);
    expect(clearedEv).toBeDefined();
    expect(getOverdueDeadlineIso(clearedEv as ExtractedAction)).toBeNull();
  });

  it("enforces BetaFeedbackNudgeBanner 24h grace, 96h dismiss & 168h submit cadence and iOS/Android bridge parity", async () => {
    installStorage();
    const t0 = 1_796_600_000_000;
    const renderBanner = (mode: "demo" | "live", nowMs: number) =>
      renderToString(
        h(BetaFeedbackNudgeBanner, { mode, onOpen: () => undefined, nowMs }),
      );

    expect(renderBanner("demo", t0 + BETA_NUDGE_GRACE_MS)).toBe("");
    ensureBetaNudgeFirstSeen(t0);
    expect(renderBanner("live", t0 + BETA_NUDGE_GRACE_MS - 1)).toBe("");
    const visibleHtml = renderBanner("live", t0 + BETA_NUDGE_GRACE_MS);
    expect(visibleHtml).toContain("Send anonymt snapshot (1 tryk)");
    expect(visibleHtml).toContain("Senere");

    await recordBetaFeedbackSubmittedSafe({
      ...nativeBridge,
      recordBetaFeedbackSubmitted: async () => true,
    });
    const afterSub = Date.now();
    expect(renderBanner("live", afterSub + 1000)).toBe("");
    expect(
      renderBanner("live", afterSub + BETA_NUDGE_SUBMIT_MS + 1000),
    ).toContain("Senere");

    expect(BETA_NUDGE_DISMISS_MS).toBe(96 * 3600_000);

    const iosSwift = readFileSync(
      resolve(
        MOBILE_ROOT,
        "ios/Taskero/Services/BetaFeedbackReminderNotifier.swift",
      ),
      "utf8",
    );
    const dispSwift = readFileSync(
      resolve(
        MOBILE_ROOT,
        "ios/Taskero/Services/TaskeroBridgeDispatcher.swift",
      ),
      "utf8",
    );
    const bgSwift = readFileSync(
      resolve(MOBILE_ROOT, "ios/Taskero/Services/BackgroundSyncManager.swift"),
      "utf8",
    );
    expect(iosSwift).toContain("shouldPostReminder");
    expect(dispSwift).toContain("consumePendingBetaFeedbackPrompt");
    expect(dispSwift).toContain("recordBetaFeedbackSubmitted");
    expect(bgSwift).toContain(
      "BetaFeedbackReminderNotifier.maybeNotifyInBackground",
    );
  });

  it("propagates EasyIQ Opgaver deadline ISO into headTag and grounds multi-line reminders", () => {
    const sections: Array<{ heading: string; body: string }> = [];
    appendSkoleportalSections(
      sections,
      JSON.stringify({
        IsVisible: true,
        Assignments: [
          {
            Subject: "Dansk",
            Title: "Biblioteket",
            Description: "Husk biblioteksbøger, der skal afleveres",
            Type: "Aflevering",
            Deadline: "2026-12-10T15:00:00",
          },
        ],
      }),
      "[]",
      { isAssignmentsWidget: true },
    );
    expect(sections[0]?.heading).toBe("2026-12-10 · Dansk · Aflevering");
    const acts = extractHeuristicActions(
      sections.map((s) => `${s.heading}\n${s.body}`).join("\n\n"),
      { today: "2026-12-07", source: "prose", child: "Freja" },
    );
    expect(acts.every((a) => (a.deadline ?? a.date) === "2026-12-10")).toBe(
      true,
    );
  });

  it("scrubs 3+5 and 3+2+3 Danish phones without breaking ISO dates and scrubs meeting-minute adult names", () => {
    const emptyState = {
      children: [],
      posts: [],
      lunchMenus: [],
      threads: [],
      ugeplaner: [],
      lessons: [],
      attachmentTextCache: {},
      meetings: [],
      birthdays: [],
    } as unknown as TaskeroAppState;
    const ctx = createAnonContext(emptyState, true);
    const input =
      "Referat 2026-12-07.\nTil stede: Mette Hansen, Peter Olsen og Sofie Berg.\nAfbud: Anders Krog.\nReferent: Lene Holm.\nRing på +45 201 23456 eller 401 23 456.";
    const scrubbed = scrubText(ctx, input);
    expect(scrubbed).toContain("2026-12-07");
    expect(scrubbed).not.toContain("201 23456");
    expect(scrubbed).not.toContain("401 23 456");
    expect(scrubbed).toContain("[tlf]");
    for (const nm of [
      "Mette Hansen",
      "Peter Olsen",
      "Sofie Berg",
      "Anders Krog",
      "Lene Holm",
    ]) {
      expect(scrubbed).not.toContain(nm);
    }
  });
});
