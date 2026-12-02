import { readFileSync } from "node:fs";
import { h } from "preact";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  buildMissedActionSubmission,
  listCandidateSources,
} from "../src/aula/missed-action-helper.ts";
import { resolveDefaultReportReason } from "../src/components/BetaReportModal.tsx";
import {
  BETA_WELCOME_STORAGE_PREFIX,
  BetaWelcomeModal,
  isBetaOrPioneerAccount,
  markBetaWelcomeSeen,
  shouldAutoShowBetaWelcome,
  shouldOpenBetaWelcomeAfterSync,
} from "../src/components/BetaWelcomeModal.tsx";
import type { TaskeroAccountState } from "../src/types.ts";

function collectText(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(" ");
  if (typeof node === "object" && "type" in (node as Record<string, unknown>)) {
    const vnode = node as { type: unknown; props?: Record<string, unknown> };
    if (typeof vnode.type === "function") {
      return collectText(
        (vnode.type as (p: Record<string, unknown>) => unknown)(
          vnode.props ?? {},
        ),
      );
    }
    return collectText(vnode.props?.children);
  }
  return "";
}

function makeAccount(
  overrides: Partial<TaskeroAccountState> = {},
): TaskeroAccountState {
  return {
    token: "tok-beta-1",
    email: "Pioner@Skole.dk",
    plan: "schoolyear_signup",
    planLabel: "Beta Founder · Fuld adgang (0 kr.)",
    expiresAt: "2027-07-31T23:59:59.000Z",
    expiresAtMs: Date.now() + 86_400_000,
    quotedProRataDkk: 0,
    active: true,
    checkedAtMs: Date.now(),
    isBetaFounder: true,
    ...overrides,
  };
}

describe("Beta / Skole-Pioner welcome pop-up & missed-action reporting", () => {
  it("shows BetaWelcomeModal once per beta/pioneer email, suppresses in demo mode, and explains feedback + noise filter", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };

    const betaAcct = makeAccount();
    const regularAcct = makeAccount({
      email: "normal@example.dk",
      isBetaFounder: false,
      schoolPioneer: null,
    });

    expect(isBetaOrPioneerAccount(betaAcct)).toBe(true);
    expect(isBetaOrPioneerAccount(regularAcct)).toBe(false);
    expect(shouldAutoShowBetaWelcome(regularAcct, false, storage)).toBe(false);
    expect(shouldAutoShowBetaWelcome(betaAcct, true, storage)).toBe(false);
    expect(shouldAutoShowBetaWelcome(betaAcct, false, storage)).toBe(true);

    markBetaWelcomeSeen(betaAcct.email, storage);
    expect(store.get(`${BETA_WELCOME_STORAGE_PREFIX}pioner@skole.dk`)).toBe(
      "1",
    );
    expect(shouldAutoShowBetaWelcome(betaAcct, false, storage)).toBe(false);

    const pioneerAcct = makeAccount({
      isBetaFounder: false,
      schoolPioneer: {
        schoolCode: "123456",
        schoolName: "Søndervangskolen",
        status: "active",
        compliance: "on_track",
        claimedAt: "2026-11-27T00:00:00.000Z",
        expiresAt: "2027-07-31T23:59:59.000Z",
        lastFullFeedbackAt: null,
        nextFeedbackDueAt: "2026-12-04T00:00:00.000Z",
        fullFeedbackCount: 0,
        daysUntilDue: 5,
        daysOverdue: 0,
      },
    });
    expect(shouldAutoShowBetaWelcome(pioneerAcct, false, storage)).toBe(false);
    const modalText = collectText(
      h(BetaWelcomeModal, {
        open: true,
        account: pioneerAcct,
        onClose: () => undefined,
        onOpenMissedReport: () => undefined,
      }),
    );
    expect(modalText).toContain("Skole-pioner · Søndervangskolen");
    expect(modalText).toContain("Tusind tak");
    expect(modalText).toContain(
      "Husk: Taskero er ikke en erstatning for lærernes ugeplaner og beskeder i Aula, men en daglig hjælper til at huske det meste i hverdagen.",
    );
    expect(modalText).toContain("+ Mangler noget?");
    expect(modalText).toContain("Støj-filter");
    expect(modalText).toContain("2+ gange");
    expect(modalText).toContain("Indstillinger");
    expect(modalText).not.toContain("MitID & AI");
    expect(modalText).not.toMatch(/rolig/i);
    expect(modalText).not.toContain("hvis du stadig driller");
    expect(modalText).not.toMatch(/\bstøtter Aula\b/);
    expect(modalText).not.toContain("hjælp os forbedre");
  });

  it("triggers BetaWelcomeModal once after manual sync, stops reopening after dismissal, and skips automatic/demo/non-beta", () => {
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    };
    const betaAcct = makeAccount();
    const pioneerAcct = makeAccount({
      isBetaFounder: false,
      schoolPioneer: {
        schoolCode: "123456",
        schoolName: "Søndervangskolen",
        status: "active",
        compliance: "on_track",
        claimedAt: "2026-11-27T00:00:00.000Z",
        expiresAt: "2027-07-31T23:59:59.000Z",
        lastFullFeedbackAt: null,
        nextFeedbackDueAt: "2026-12-04T00:00:00.000Z",
        fullFeedbackCount: 0,
        daysUntilDue: 5,
        daysOverdue: 0,
      },
    });
    const regularAcct = makeAccount({
      isBetaFounder: false,
      schoolPioneer: null,
    });

    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: betaAcct,
        demoPreview: false,
        storage,
      }),
    ).toBe(true);
    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: pioneerAcct,
        demoPreview: false,
        automatic: false,
        storage,
      }),
    ).toBe(true);

    markBetaWelcomeSeen(betaAcct.email, storage);
    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: betaAcct,
        demoPreview: false,
        automatic: false,
        storage,
      }),
    ).toBe(false);

    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: makeAccount({ email: "fresh-beta@example.dk" }),
        demoPreview: false,
        automatic: true,
        storage,
      }),
    ).toBe(false);
    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: makeAccount({ email: "fresh-beta@example.dk" }),
        demoPreview: true,
        storage,
      }),
    ).toBe(false);
    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: regularAcct,
        demoPreview: false,
        storage,
      }),
    ).toBe(false);
    expect(
      shouldOpenBetaWelcomeAfterSync({
        account: null,
        demoPreview: false,
        storage,
      }),
    ).toBe(false);

    const ctrlSrc = readFileSync(
      new URL("../src/useTaskeroController.ts", import.meta.url),
      "utf8",
    );
    expect(ctrlSrc).toContain(
      "onAutoSync: () => syncNowRef.current({ automatic: true })",
    );
    expect(ctrlSrc).toContain("syncNowRef.current({ automatic: true })");
    expect(ctrlSrc).toContain("shouldOpenBetaWelcomeAfterSync");
    expect(ctrlSrc).toContain("nf.openBetaWelcome()");
  });

  it("filters private threads out of missed-source picker, scrubs PII on missing_action reports, and builds a checklist draft", () => {
    const state = buildDemoState("2026-11-30");
    state.threads = [
      ...state.threads,
      {
        threadId: "th-priv-1",
        latestMessageId: "m-priv",
        subject: "Privat samtale om trivsel",
        sender: "Lærer Mette",
        publishedAt: "2026-11-28T09:00:00.000Z",
        childName: "Freja",
        isSensitive403: true,
        bodyText: "Ring til 20304050",
        unreadInAula: false,
        actionable: false,
        takeaway: "Privat",
        isMenu: false,
        attachments: [],
        contentHash: "h1",
      },
    ];

    const ugeCandidates = listCandidateSources(state, "ugeplan", true);
    expect(ugeCandidates.length).toBeGreaterThan(0);
    const threadCandidates = listCandidateSources(state, "thread", true);
    expect(threadCandidates.some((c) => c.key === "th:th-priv-1")).toBe(false);

    const firstChild = state.children[0]?.firstName ?? "Freja";
    const linked = ugeCandidates[0]?.key ?? "";
    const sub = buildMissedActionSubmission({
      state,
      title: `Husk lommelygte for ${firstChild}`,
      child: firstChild,
      dateIso: "2026-12-02",
      itemType: "husk",
      channel: "ugeplan",
      sourceKey: linked,
      extraNote: `Skriv til 20304050 eller test@example.dk om ${firstChild}`,
      anonymize: true,
      addToChecklist: true,
    });

    expect(sub.draft).not.toBeNull();
    expect(sub.draft?.title).toContain("lommelygte");
    expect(sub.draft?.child).toBe(firstChild);
    expect(sub.draft?.date).toBe("2026-12-02");

    expect(sub.report.reasonCode).toBe("missing_action");
    expect(sub.report.itemKind).toBe("ugeplan");
    expect(sub.report.note).not.toContain(firstChild);
    expect(sub.report.note).not.toContain("20304050");
    expect(sub.report.note).not.toContain("test@example.dk");
    expect(sub.report.note).toContain("[tlf]");
    expect(sub.report.note).toContain("[email]");
  });

  it("defaults BetaReportModal reasonCode to missing_action on ugeplan/thread/post reports", () => {
    expect(resolveDefaultReportReason("ugeplan")).toBe("missing_action");
    expect(resolveDefaultReportReason("thread")).toBe("missing_action");
    expect(resolveDefaultReportReason("post")).toBe("missing_action");
    expect(resolveDefaultReportReason("action")).toBe("wrong_child");
    expect(resolveDefaultReportReason("sync_snapshot")).toBe("other");
  });

  it("enforces < 400 lines and zero banned Danish copy across Sprint B2 owned files", () => {
    const owned =
      "aula/circadian-rhythm.ts aula/sync-helpers.ts components/OverblikHeroCard.tsx components/OverblikCircadianHeader.tsx components/OverblikTab.tsx components/TopHeader.tsx components/CalendarAndPushTab.tsx components/BetaWelcomeModal.tsx components/PrivacyAndEngineTab.tsx components/PrivacyAdvancedFoldout.tsx components/AulaConnectionCard.tsx App.tsx".split(
        " ",
      );
    for (const f of owned) {
      const src = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
      expect(src.split("\n").length, f).toBeLessThan(400);
      expect(src, f).not.toMatch(
        /rolig|ro i maven|hvis du stadig driller|hjælp os forbedre/i,
      );
      expect(src, f).not.toMatch(/\bstøtter Aula\b/i);
    }
  });
});
