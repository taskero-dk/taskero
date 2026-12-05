import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { dispatchMissedActionSubmission } from "../src/aula/missed-action-helper.ts";
import {
  filterActionsWithNoiseProfile,
  recordNoiseFlag,
  undoNoiseFlag,
} from "../src/aula/noise-learning.ts";
import { stripRawTextFields } from "../src/auth/beta-report-scrub.ts";
import { createAnonContext, scrubText } from "../src/auth/bundle-anonymizer.ts";
import { AppUpdateModal } from "../src/components/AppUpdateModal.tsx";
import { BetaReportModal } from "../src/components/BetaReportModal.tsx";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { BetaWelcomeModal } from "../src/components/BetaWelcomeModal.tsx";
import { DeleteAccountButtonAndModal } from "../src/components/DeleteAccountButtonAndModal.tsx";
import { IosEngineStatusCard } from "../src/components/IosEngineStatusCard.tsx";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import { MissedActionModal } from "../src/components/MissedActionModal.tsx";
import { NoiseToastBanner } from "../src/components/OverblikSuppressedAndMenus.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import {
  buildLocalBackupPayload,
  mergeBackupIntoState,
  parseLocalBackupJson,
} from "../src/local-backup-helper.ts";
import { makeFeedbackCaptureBridge } from "./benchmark-test-helpers.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";
import { exerciseNoiseDomFlows } from "./ux-noise-dom-helper.ts";
import {
  mkAct,
  mkBetaAcct,
  mkMissedSub,
  mkPrivacyTabProps,
  mkUpdateController,
} from "./ux-noise-fixtures.ts";

const TODAY = "2026-11-30";
const noop = () => undefined;

describe("UX Noise, Privacy & Local AI P0/P1/P2 fixes", () => {
  it("P0-2: restores learned_rule items via restoredIds, removes 1-flag title suppression & anchors toast", () => {
    const a1 = mkAct({
      id: "c1",
      title: "Besøg i Birkehøj kirke",
      quote: "Besøg i Birkehøj kirke med 0.A",
    });
    const a2 = mkAct({
      id: "c2",
      title: "Besøg i Birkehøj Kirke forår",
      quote: "Klassens besøg i Birkehøj Kirke",
    });
    const a3 = mkAct({
      id: "c3",
      title: "Besøg i Birkehøj kirke maj",
      quote: "Endnu et besøg i Birkehøj kirke",
    });
    const s1 = mkAct({
      id: "same-1",
      title: "Fælles info fra kontoret",
      quote: "Første",
    });
    const s2 = mkAct({
      id: "same-2",
      title: "Fælles info fra kontoret",
      quote: "Andet",
    });

    const pSingle = recordNoiseFlag(undefined, s1, TODAY).nextProfile;
    expect(
      filterActionsWithNoiseProfile([s1, s2], pSingle).visible.map((x) => x.id),
    ).toEqual(["same-2"]);

    const p1 = recordNoiseFlag(undefined, a1, TODAY).nextProfile;
    const r2 = recordNoiseFlag(p1, a2, TODAY);
    expect(r2.promotedRule).not.toBeNull();
    const fRule = filterActionsWithNoiseProfile([a1, a2, a3], r2.nextProfile);
    expect(fRule.suppressed.find((s) => s.action.id === "c3")?.reason).toBe(
      "learned_rule",
    );
    expect(fRule.suppressed.find((s) => s.action.id === "c3")?.ruleId).toBe(
      r2.promotedRule?.id,
    );

    const afterRestore = undoNoiseFlag(r2.nextProfile, "c3");
    expect(afterRestore.restoredIds).toContain("c3");
    expect(
      filterActionsWithNoiseProfile([a1, a2, a3], afterRestore).visible.map(
        (x) => x.id,
      ),
    ).toEqual(["c3"]);
    expect(afterRestore.learnedRules).toHaveLength(1);

    const reFlagged = recordNoiseFlag(afterRestore, a3, TODAY).nextProfile;
    expect(reFlagged.restoredIds ?? []).not.toContain("c3");
    expect(filterActionsWithNoiseProfile([a3], reFlagged).visible).toEqual([]);

    const toastHtml = renderToString(
      h(NoiseToastBanner, {
        toast: {
          actionId: "c1",
          title: "Kirke",
          learnedRuleLabel: "Kirke",
          sharedToBeta: false,
        },
        onUndo: vi.fn(),
      }),
    );
    expect(toastHtml).toContain("fixed bottom-20");
  });

  it("P0-2 & P0-10 DOM flows: Fjern regel, Nulstil confirm, non-optimistic share, Welcome gate & model delete confirm", async () => {
    const { bridge } = createFakeAulaBridge();
    const res = await exerciseNoiseDomFlows(
      bridge,
      buildDemoState(TODAY),
      TODAY,
    );
    expect(res.hasRemoveLabel).toBe(true);
    expect(res.removedRules).toEqual(["rule-1"]);
    expect(res.resetBefore).toBe(0);
    expect(res.resetAfter).toBe(1);
    expect(res.sharedToBeta).toBe(false);
    expect(res.openWhileWelcome).toBe(false);
    expect(res.openAfterClose).toBe(true);
    expect(res.delBefore).toBe(0);
    expect(res.delHasSize).toBe(true);
    expect(res.delAfter).toBe(1);
  });

  it("P0-9: scrubs CPR, dot phones, compound/double child names, debugMeta/timePlace & adds snapshot JSON preview", () => {
    const base = buildDemoState(TODAY);
    const c0 = base.children[0];
    if (!c0) throw new Error("Missing demo child");
    const state = {
      ...base,
      children: [
        { ...c0, name: "Anna-Sofie Lindberg Hansen", firstName: "Anna-Sofie" },
      ],
    };
    const ctx = createAnonContext(state, true);
    const out = scrubText(
      ctx,
      "CPR 120518-1234 og 2005191234, dato 2026-12-03 og 03.12.2026, ring 12.34.56.78. Anna og Sofie og Hansen og Lindberg!",
    );
    expect(out).toContain("CPR [cpr] og [cpr]");
    expect(out).toContain("2026-12-03");
    expect(out).toContain("03.12.2026");
    expect(out).toContain("ring [tlf]");
    for (const leaked of [
      "120518-1234",
      "2005191234",
      "12.34.56.78",
      "Anna",
      "Sofie",
      "Hansen",
      "Lindberg",
    ]) {
      expect(out).not.toContain(leaked);
    }

    const stripped = stripRawTextFields({
      itemData: {
        title: "Secret",
        timePlace: "kl. 14:00 · Skovvej 12",
        debugMeta: { matchedChild: "Anna" },
      },
      debugMeta: { rawKeys: ["x"] },
    });
    expect(stripped.debugMeta).toBeUndefined();
    const inner = stripped.itemData as Record<string, unknown>;
    expect(inner.debugMeta).toBeUndefined();
    expect(inner.timePlace).toBe("[redigeret af bruger]");
    expect(inner.title).toBe("[redigeret af bruger]");

    const snapHtml = renderToString(
      h(BetaSnapshotPromptModal, {
        open: true,
        state,
        todayIso: TODAY,
        onClose: noop,
        onSendSnapshot: async () => ({ ok: true }),
      }),
    );
    expect(snapHtml).toContain("Se JSON-data");
    expect(snapHtml).toContain("ugeplaner, opslag, tråde");
    expect(snapHtml).toContain("60 dage");
    expect(snapHtml.match(/type="checkbox"/g)).toBeNull();
  });

  it("P0-10: local backup roundtrips, model delete requires confirm & DeleteAccount shows customerPortalUrl", async () => {
    const demo = buildDemoState(TODAY);
    const backup = buildLocalBackupPayload({
      state: {
        ...demo,
        noiseProfile: {
          dismissedIds: ["x1"],
          flagEvents: [],
          learnedRules: [],
          restoredIds: ["r1"],
        } as typeof demo.noiseProfile,
        manualActions: [
          mkAct({ id: "man-1", title: "Husk frugt", source: "photo" }),
        ],
        eveningWindowEnabled: false,
      },
      nowIso: "2026-11-30T12:00:00Z",
    });
    const parsed = parseLocalBackupJson(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      const merged = mergeBackupIntoState(demo, parsed.backup);
      expect(merged.manualActions.some((m) => m.id === "man-1")).toBe(true);
      expect(
        (merged.noiseProfile as { restoredIds?: string[] })?.restoredIds,
      ).toEqual(["r1"]);
      expect(merged.eveningWindowEnabled).toBe(false);
    }
    expect(parseLocalBackupJson("{").ok).toBe(false);

    const { bridge } = createFakeAulaBridge();
    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, mkPrivacyTabProps(bridge, demo)),
    );
    expect(tabHtml).toContain("Lokal backup (eksporter / importer)");
    expect(tabHtml.match(/KOMBIT A\/S/g)).toHaveLength(1);

    const deleteHtml = renderToString(
      h(DeleteAccountButtonAndModal, {
        email: "nanna@eksempel.dk",
        defaultOpen: true,
        error: "Opsig først via kundeportalen.",
        customerPortalUrl: "https://taskero.lemonsqueezy.com/billing/123",
        onOpenExternalUrl: vi.fn(),
        onDeleteAccount: async () => false,
      }),
    );
    expect(deleteHtml).toContain(
      "https://taskero.lemonsqueezy.com/billing/123",
    );
    expect(deleteHtml).toContain("Åbn kundeportal for at opsige abonnement");
    expect(deleteHtml).toContain("Annuller");
  });

  it("P1/P2: MissedActionModal local vs Beta-log, jargon translation & Play Protect explanation", async () => {
    const demo = buildDemoState(TODAY);
    const { bridge } = createFakeAulaBridge();
    const sent: string[] = [];
    const capBridge = makeFeedbackCaptureBridge(bridge, sent);
    let nextState = demo;

    const subLocal = mkMissedSub(demo, false, "Husk ekstra sokker");
    const localRes = await dispatchMissedActionSubmission({
      bridge: capBridge,
      state: demo,
      todayIso: TODAY,
      accountToken: "tok-1",
      demoPreview: false,
      applyState: (s) => {
        nextState = s;
      },
      updateState: noop,
      submission: subLocal,
    });
    expect(localRes).toMatchObject({ ok: true, addedLocal: true });
    expect(sent).toHaveLength(0);
    expect(
      nextState.manualActions.some((m) => m.title === "Husk ekstra sokker"),
    ).toBe(true);

    const recSpy = vi.fn(async () => true);
    const spyBridge = { ...capBridge, recordBetaFeedbackSubmitted: recSpy };
    await dispatchMissedActionSubmission({
      bridge: spyBridge,
      state: demo,
      todayIso: TODAY,
      accountToken: "tok-1",
      demoPreview: false,
      updateState: noop,
      submission: mkMissedSub(demo, true, "Husk regntøj"),
    });
    expect(recSpy).toHaveBeenCalledTimes(1);

    const missedHtml = renderToString(
      h(MissedActionModal, {
        open: true,
        state: demo,
        defaultDateIso: TODAY,
        accountToken: "tok-1",
        onClose: noop,
        onSubmit: async () => ({ ok: true, addedLocal: true }),
      }),
    );
    expect(missedHtml).toContain("Tilføj til min liste");
    expect(missedHtml).toContain("Send også anonymiseret hint til Beta-log");

    expect(
      renderToString(
        h(BetaWelcomeModal, {
          open: true,
          account: mkBetaAcct(),
          onClose: noop,
        }),
      ),
    ).not.toContain("parseren");
    expect(
      renderToString(
        h(BetaReportModal, {
          target: {
            itemKind: "action",
            title: "Test",
            assignedChild: "Emil",
            itemData: { id: "x" },
          },
          childrenList: demo.children,
          accountToken: "tok",
          bridge,
          onClose: noop,
        }),
      ),
    ).toContain("til parser-forbedring");

    const gemmaHtml = renderToString(
      h(LocalGemmaCard, {
        bridge,
        diagnostics: demo.diagnostics,
        onDeviceInfoChange: noop,
        devInfo: {
          ramGb: 8,
          modelPath: null,
          sdkInt: 35,
          hasCalendarPerm: true,
          hasNotificationPerm: true,
        },
      }),
    );
    expect(gemmaHtml).toContain("Android 15");
    expect(gemmaHtml).not.toContain("SDK 35");

    const iosHtml = renderToString(
      h(IosEngineStatusCard, {
        devInfo: {
          ramGb: 6,
          modelPath: null,
          sdkInt: 18,
          osVersion: "18.2",
          hasCalendarPerm: true,
          hasNotificationPerm: true,
        },
        diagnostics: demo.diagnostics,
      }),
    );
    expect(iosHtml).toContain("Teknisk status");

    const updHtml = renderToString(
      h(AppUpdateModal, { appUpdate: mkUpdateController() }),
    );
    expect(updHtml).toContain("Tillad fra denne kilde");
    expect(updHtml).toContain("Play Protect");
    expect(updHtml).not.toMatch(/rolig/i);
    expect(
      readFileSync(
        resolve(import.meta.dirname, "../src/components/BetaWelcomeModal.tsx"),
        "utf8",
      ),
    ).not.toContain("—");
  });
});
