import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { BetaWelcomeModal } from "../src/components/BetaWelcomeModal.tsx";
import { IosEngineStatusCard } from "../src/components/IosEngineStatusCard.tsx";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import { NoiseLearningCard } from "../src/components/NoiseLearningCard.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { SchoolPioneerCard } from "../src/components/SchoolPioneerCard.tsx";
import type { TaskeroAccountState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function mkAccount(): TaskeroAccountState {
  return {
    token: "tok-beta-1",
    email: "foraelder@eksempel.dk",
    plan: "beta_founder",
    planLabel: "Beta Founder",
    expiresAt: "2027-07-31T23:59:59.000Z",
    expiresAtMs: Date.parse("2027-07-31T23:59:59.000Z"),
    quotedProRataDkk: 0,
    active: true,
    checkedAtMs: Date.parse("2026-11-26T12:00:00.000Z"),
    isBetaFounder: true,
  };
}

describe("Locked anonymization, qualified privacy/OSS copy & governance docs", () => {
  it("locks SchoolPioneerCard anonymization ON and qualifies copy across mobile components", () => {
    const pioneerHtml = renderToString(
      h(SchoolPioneerCard, {
        pioneer: {
          schoolCode: "101003",
          schoolName: "Nyboder Skole",
          status: "active",
          compliance: "on_track",
          claimedAt: "2026-11-19T12:00:00.000Z",
          expiresAt: "2027-07-31T23:59:59.000Z",
          lastFullFeedbackAt: null,
          nextFeedbackDueAt: "2026-12-04T12:00:00.000Z",
          fullFeedbackCount: 1,
          daysUntilDue: 4,
          daysOverdue: 0,
        },
        mode: "live",
        variant: "full",
        onSendWeeklyFeedback: vi.fn(async () => ({ ok: true })),
      }),
    );
    expect(pioneerHtml).toContain("Fast tryghedsgaranti");
    expect(pioneerHtml).not.toContain('type="checkbox"');

    const { bridge } = createFakeAulaBridge();
    const state = buildDemoState("2026-11-26");

    const gateIosHtml = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: true,
        busy: false,
        error: null,
        onLogin: async () => {},
        onRefresh: async () => null,
        onLogout: async () => {},
        onOpenExternalUrl: () => {},
        onOpenDemoPreview: () => {},
      }),
    );
    expect(gateIosHtml).toContain(
      "0 bytes Aula-data i skyen ved almindelig brug — kun valgfri anonymiseret fejlrapportering",
    );
    expect(gateIosHtml).not.toContain("taskero.dk");

    const welcomeHtml = renderToString(
      h(BetaWelcomeModal, {
        open: true,
        account: mkAccount(),
        onClose: () => {},
      }),
    );
    expect(welcomeHtml).toContain(
      "0 bytes Aula-data i skyen ved almindelig brug",
    );

    const iosCardHtml = renderToString(
      h(IosEngineStatusCard, {
        bridge,
        devInfo: null,
        diagnostics: state.diagnostics,
      }),
    );
    expect(iosCardHtml).toContain(
      "0 bytes Aula-data i skyen ved almindelig brug",
    );

    const gemmaCardHtml = renderToString(
      h(LocalGemmaCard, {
        bridge,
        devInfo: null,
        diagnostics: state.diagnostics,
        onDeviceInfoChange: () => {},
      }),
    );
    expect(gemmaCardHtml).toContain(
      "0 bytes Aula-data i skyen ved almindelig brug",
    );

    const noiseHtml = renderToString(
      h(NoiseLearningCard, {
        onRemoveRule: () => {},
        onResetFilter: () => {},
      }),
    );
    expect(noiseHtml).toContain(
      "0 bytes Aula-data i skyen ved almindelig brug — kun valgfri anonymiseret fejlrapportering",
    );

    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: state.session,
        needsReauth: false,
        childrenCount: 2,
        syncing: false,
        diagnostics: state.diagnostics,
        onRefreshAccount: async () => {},
        onLogoutAccount: async () => {},
        onOpenAccountGate: () => {},
        onLoginMitId: async () => {},
        onSyncNow: () => {},
        onLogout: async () => {},
        onSwitchToDemo: () => {},
        onWipeLocalData: async () => {},
        onRemoveNoiseRule: () => {},
        onResetNoiseFilter: () => {},
      }),
    );
    expect(tabHtml).toContain("Åben app-kode (AGPLv3) + MIT-parser");
    expect(tabHtml).toContain("0 bytes Aula-data i skyen ved almindelig brug");
  });

  it("keeps SECURITY.md, README.md, and THIRD_PARTY_LICENSES.md clean and accurate", () => {
    const securityMd = readFileSync(join(MOBILE_ROOT, "SECURITY.md"), "utf8");
    const readmeMd = readFileSync(join(MOBILE_ROOT, "README.md"), "utf8");
    const licensesMd = readFileSync(
      join(MOBILE_ROOT, "THIRD_PARTY_LICENSES.md"),
      "utf8",
    );
    const legacyHost = new RegExp(`dk${"anord"}`, "i");
    const legacySrp = new RegExp(`MitId${"Srp"}`, "i");
    expect(securityMd).toContain("Android Keystore AES-256-GCM");
    expect(securityMd).toContain("THIRD_PARTY_LICENSES.md");
    expect(securityMd).not.toMatch(legacyHost);
    expect(securityMd).not.toMatch(legacySrp);
    expect(readmeMd).toContain("THIRD_PARTY_LICENSES.md");
    expect(readmeMd).not.toMatch(legacySrp);
    expect(licensesMd).toContain(
      "Maltehb/aelaectra-danish-electra-small-cased",
    );
    expect(licensesMd).toContain("onnxruntime-android");
    expect(licensesMd).toContain("llama.cpp");
    expect(licensesMd).toContain("Preact");
    expect(licensesMd).toContain("ML Kit Terms of Service");
    expect(licensesMd.split("\n").length).toBeLessThan(200);
  });
});
