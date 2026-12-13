import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { loginTaskeroAccount } from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  type HttpBridgeRequest,
  type HttpBridgeResponse,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { TaskeroAccountCard } from "../src/components/TaskeroAccountCard.tsx";
import type { TaskeroAccountState } from "../src/types.ts";

const noopAsync = async () => {};

function mockBridge(
  platform: "ios" | "android",
  responder: (req: HttpBridgeRequest) => HttpBridgeResponse,
) {
  const requests: HttpBridgeRequest[] = [];
  const base = createBrowserFallbackBridge();
  const bridge: TaskeroBridge = {
    ...base,
    isIos: () => platform === "ios",
    isAndroid: () => platform === "android",
    aulaHttpRequest: async (req) => {
      requests.push(req);
      return responder(req);
    },
    saveTaskeroAccount: async () => {},
  };
  return { bridge, requests };
}

function renderOptionalFoldout(opts: {
  isIos: boolean;
  isPlayChannel?: boolean;
  hasAccount?: boolean;
  initialAuthView?: "signup" | "password";
}) {
  const account: TaskeroAccountState | null = opts.hasAccount
    ? {
        token: "tok",
        email: "tester@eksempel.invalid",
        plan: "free",
        planLabel: "Gratis",
        expiresAt: "2099-12-31T23:59:59.000Z",
        expiresAtMs: Date.parse("2099-12-31T23:59:59.000Z"),
        quotedProRataDkk: 0,
        active: true,
        checkedAtMs: Date.now(),
        isBetaFounder: false,
      }
    : null;

  return renderToString(
    h(TaskeroAccountCard, {
      account,
      isIos: opts.isIos,
      isPlayChannel: opts.isPlayChannel,
      defaultOpen: true,
      initialAuthView: opts.initialAuthView,
      onRefreshAccount: noopAsync,
      onLogoutAccount: noopAsync,
      onOpenExternalUrl: () => {},
    }),
  );
}

describe("2C optional free account foldout & store compliance", () => {
  it("shows optional free 6-digit signup and hides external/APK copy on iOS & Play", () => {
    const androidHtml = renderOptionalFoldout({
      isIos: false,
      isPlayChannel: false,
    });
    expect(androidHtml).toContain("Valgfri Taskero-konto (ikke påkrævet)");
    expect(androidHtml).toContain("Valgfri gratis konto (0 kr.)");
    expect(androidHtml).toContain("Åbn konto på taskero.dk");
    expect(androidHtml).toContain(
      "app-opdateringer virker automatisk uden konto",
    );
    expect(androidHtml).toContain(
      "eksisterende betatestere (dataeksport/sletning)",
    );
    expect(androidHtml).not.toContain("Android beta-opdateringer");
    expect(androidHtml).not.toContain("5 dage gratis");
    expect(androidHtml).not.toMatch(/abonnement|prøveperiode/i);

    const iosHtml = renderOptionalFoldout({ isIos: true });
    expect(iosHtml).toContain("Valgfri Taskero-konto (ikke påkrævet)");
    expect(iosHtml).toContain("Valgfri gratis konto (0 kr.)");
    expect(iosHtml).not.toContain("Åbn konto på taskero.dk");
    expect(iosHtml).not.toContain("taskero.dk");
    expect(iosHtml).not.toContain("Android beta-opdateringer");

    const playHtml = renderOptionalFoldout({
      isIos: false,
      isPlayChannel: true,
    });
    expect(playHtml).not.toContain("taskero.dk");
    expect(playHtml).not.toContain("Android beta-opdateringer");

    const signedInHtml = renderOptionalFoldout({
      isIos: true,
      hasAccount: true,
    });
    expect(signedInHtml).toContain("Gratis konto");
    expect(signedInHtml).not.toContain("Udløbet");
    expect(signedInHtml).not.toContain("taskero.dk");
  });

  it("handles empty credentials, network offline, 5xx errors, and 401 errors via bridge", async () => {
    const { bridge: iosEmpty } = mockBridge("ios", () => ({
      status: 500,
      headers: {},
      body: "",
    }));
    await expect(loginTaskeroAccount(iosEmpty, "  ", "")).rejects.toThrow(
      "Indtast både e-mail og adgangskode",
    );

    const { bridge: offlineBridge } = mockBridge("ios", () => ({
      status: 0,
      headers: {},
      body: "",
    }));
    await expect(
      loginTaskeroAccount(
        offlineBridge,
        "tester@eksempel.invalid",
        "Kode1234!",
      ),
    ).rejects.toThrow("netværksforbindelse");

    const unactMsg =
      "Din invitation er klar - vælg adgangskode under Opret konto.";
    const { bridge: unactBridge, requests } = mockBridge("ios", () => ({
      status: 401,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        error: unactMsg,
        code: "beta_invite_unactivated",
      }),
    }));
    await expect(
      loginTaskeroAccount(unactBridge, "tester@eksempel.invalid", "Kode1234!"),
    ).rejects.toThrow("Opret konto");
    expect(JSON.parse(requests[0]?.body ?? "{}").device).toBe("ios");

    const { bridge: srvBridge } = mockBridge("android", () => ({
      status: 503,
      headers: {},
      body: "Upstream unavailable",
    }));
    await expect(
      loginTaskeroAccount(srvBridge, "tester@eksempel.invalid", "Kode1234!"),
    ).rejects.toThrow("svarer ikke lige nu");
  });

  it("keeps mobile account & update files free of banned copy, em-dashes, and OSS leaks", () => {
    const root = resolve(import.meta.dirname, "..");
    for (const rel of [
      "src/components/OptionalAccountAuthPanel.tsx",
      "src/components/TaskeroAccountCard.tsx",
      "src/components/AppUpdateCard.tsx",
      "src/components/AppUpdateModal.tsx",
      "src/auth/taskero-account-api.ts",
    ]) {
      const text = readFileSync(resolve(root, rel), "utf8");
      expect(text).not.toContain("—");
      expect(text).not.toMatch(/rolig/i);
      expect(text).not.toContain("hvis du stadig driller");
      expect(text).not.toMatch(/\bstøtter Aula\b/);
      expect(text).not.toContain("hjælp os forbedre");
      expect(text).not.toContain(`/${"config"}/`);
      expect(text).not.toContain(`@${"venture"}-kit/`);
    }
  });
});
