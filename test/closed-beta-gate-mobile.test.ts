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
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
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

function renderGate(opts: {
  isIos: boolean;
  isBetaFounder?: boolean;
  hasAccount?: boolean;
  initialAuthView?: "signup" | "password";
}) {
  const account: TaskeroAccountState | null = opts.hasAccount
    ? {
        token: "tok",
        email: "tester@eksempel.invalid",
        plan: "beta_founder",
        planLabel: "Beta Founder",
        expiresAt: "2026-01-01T00:00:00.000Z",
        expiresAtMs: 0,
        quotedProRataDkk: 0,
        active: false,
        checkedAtMs: Date.now(),
        isBetaFounder: opts.isBetaFounder ?? false,
      }
    : null;

  return renderToString(
    h(AccountGateScreen, {
      account,
      isEntitled: false,
      isIos: opts.isIos,
      initialAuthView: opts.initialAuthView,
      busy: false,
      error: null,
      onLogin: noopAsync,
      onRefresh: async () => null,
      onLogout: noopAsync,
      onOpenExternalUrl: () => {},
      onOpenDemoPreview: () => {},
    }),
  );
}

describe("Open-beta mobile gate & Apple 3.1.1 compliance", () => {
  it("shows open-beta 6-digit signup + Demo guidance and hides external links on iOS", () => {
    const androidHtml = renderGate({ isIos: false });
    expect(androidHtml).toContain("Åben beta · Gratis (0 kr.)");
    expect(androidHtml).toContain("Kom i gang (gratis)");
    expect(androidHtml).toContain("Se interaktiv demo uden konto");
    expect(androidHtml).toContain("Opret på taskero.dk");
    expect(androidHtml).not.toContain("5 dage gratis");

    const iosHtml = renderGate({ isIos: true });
    expect(iosHtml).toContain("Åben beta · Gratis (0 kr.)");
    expect(iosHtml).toContain("Log ind med kodeord");
    expect(iosHtml).toContain("Se interaktiv demo uden konto");
    expect(iosHtml).not.toContain("Opret på taskero.dk");
    expect(iosHtml).not.toContain("taskero.dk");
    expect(iosHtml).not.toContain("5 dage gratis");

    const iosPwHtml = renderGate({ isIos: true, initialAuthView: "password" });
    expect(iosPwHtml).toContain("Åben beta · Gratis adgang");
    expect(iosPwHtml).not.toContain("taskero.dk");
  });

  it("shows Beta-adgang udløbet and hides taskero.dk renewal link on iOS", () => {
    const androidExpired = renderGate({
      isIos: false,
      hasAccount: true,
      isBetaFounder: true,
    });
    expect(androidExpired).toContain("Beta-adgang udløbet");
    expect(androidExpired).toContain("Forny / vælg abonnement på taskero.dk");
    expect(androidExpired).toContain("Se interaktiv demo uden konto");

    const iosExpired = renderGate({
      isIos: true,
      hasAccount: true,
      isBetaFounder: true,
    });
    expect(iosExpired).toContain("Beta-adgang udløbet");
    expect(iosExpired).toContain("Se interaktiv demo uden konto");
    expect(iosExpired).not.toContain("Forny / vælg abonnement på taskero.dk");
    expect(iosExpired).not.toContain("taskero.dk");
  });

  it("handles empty credentials, network offline, 5xx errors, and beta activation prompts via bridge", async () => {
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
      "Din beta-invitation er klar — vælg adgangskode under Opret konto.";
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

  it("keeps mobile files free of banned copy and OSS leaks", () => {
    const root = resolve(import.meta.dirname, "..");
    for (const rel of [
      "src/components/AccountGateScreen.tsx",
      "src/auth/taskero-account-api.ts",
    ]) {
      const text = readFileSync(resolve(root, rel), "utf8");
      expect(text).not.toMatch(/rolig/i);
      expect(text).not.toContain("hvis du stadig driller");
      expect(text).not.toMatch(/\bstøtter Aula\b/);
      expect(text).not.toContain("hjælp os forbedre");
      expect(text).not.toContain(`/${"config"}/`);
      expect(text).not.toContain(`@${"venture"}-kit/`);
    }
  });
});
