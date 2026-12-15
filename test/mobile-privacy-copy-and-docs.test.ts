import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { BetaWelcomeModal } from "../src/components/BetaWelcomeModal.tsx";
import { IosEngineStatusCard } from "../src/components/IosEngineStatusCard.tsx";
import { LocalGemmaCard } from "../src/components/LocalGemmaCard.tsx";
import { NoiseLearningCard } from "../src/components/NoiseLearningCard.tsx";
import { OptionalAccountAuthPanel } from "../src/components/OptionalAccountAuthPanel.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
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
  it("qualifies zero-bytes privacy copy across mobile components and hides external links on iOS", () => {
    const { bridge } = createFakeAulaBridge();
    const state = buildDemoState("2026-11-26");

    const authIosHtml = renderToString(
      h(OptionalAccountAuthPanel, {
        isIos: true,
        busy: false,
        error: null,
        onLogin: async () => {},
        onOpenExternalUrl: () => {},
      }),
    );
    expect(authIosHtml).toContain(
      "0 bytes Aula-data i skyen ved almindelig brug - kun valgfri anonymiseret fejlrapportering",
    );
    expect(authIosHtml).not.toContain("taskero.dk");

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
      "0 bytes Aula-data i skyen ved almindelig brug - kun valgfri anonymiseret fejlrapportering",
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
