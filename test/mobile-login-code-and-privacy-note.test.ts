import { readFileSync } from "node:fs";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  confirmMobileLoginCode,
  requestMobileLoginCode,
} from "../src/auth/taskero-login-code-api.ts";
import * as nb from "../src/bridge/native-bridge.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { MobileLoginCodeCard } from "../src/components/MobileLoginCodeCard.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import type { TaskeroAccountState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const NOW = Date.parse("2026-12-02T12:00:00.000Z");
const noop = async () => {};
const res = (s: number, d: unknown) => ({ status: s, body: JSON.stringify(d) });
const bodyOf = (r?: nb.HttpBridgeRequest) =>
  JSON.parse(r?.body ?? "{}") as Record<string, unknown>;

const ent = {
  userId: "u1",
  email: "p@e.dk",
  plan: "beta",
  planLabel: "Beta Founder",
  expiresAt: "2027-07-31T23:59:59.000Z",
  quotedProRataDkk: 0,
  active: true,
  daysRemaining: 240,
  mustChangePassword: false,
};

function mockBridge(
  os: "ios" | "android",
  fn: (r: nb.HttpBridgeRequest) => nb.HttpBridgeResponse,
) {
  let stored: TaskeroAccountState | null = null;
  const reqs: nb.HttpBridgeRequest[] = [];
  const bridge: nb.TaskeroBridge = {
    ...nb.createBrowserFallbackBridge(),
    isIos: () => os === "ios",
    isAndroid: () => os === "android",
    aulaHttpRequest: async (r) => {
      reqs.push(r);
      return fn(r);
    },
    saveTaskeroAccount: async (a) => {
      stored = a;
    },
  };
  return { bridge, reqs, getStored: () => stored };
}

describe("Mobile 6-digit login code API/UI & always-on privacy notes", () => {
  it("requests and confirms spaced 6-digit login code via bridge and validates client format", async () => {
    const { bridge, reqs, getStored } = mockBridge("ios", (r) =>
      bodyOf(r).action === "request"
        ? res(200, { ok: true, message: "Loginkode sendt." })
        : res(200, { ok: true, sessionToken: "tok-otp", entitlement: ent }),
    );

    const msg = await requestMobileLoginCode(bridge, "  P@E.DK ");
    expect(msg).toBe("Loginkode sendt.");
    expect(reqs[0]?.url).toBe("https://taskero.dk/api/auth/login-code");
    expect(bodyOf(reqs[0])).toEqual({
      action: "request",
      email: "p@e.dk",
      device: "ios",
    });

    await expect(
      confirmMobileLoginCode(bridge, "p@e.dk", "12ab", NOW),
    ).rejects.toThrow("6-cifrede");
    expect(reqs).toHaveLength(1);

    const saved = await confirmMobileLoginCode(
      bridge,
      "p@e.dk",
      "123 456",
      NOW,
    );
    expect(bodyOf(reqs[1])).toEqual({
      action: "confirm",
      email: "p@e.dk",
      code: "123456",
      device: "ios",
    });
    expect(saved.token).toBe("tok-otp");
    expect(getStored()?.token).toBe("tok-otp");
  });

  it("renders iOS login-code button + MobileLoginCodeCard steps without forbidden tokens", () => {
    const gateHtml = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: true,
        initialAuthView: "password",
        busy: false,
        error: null,
        onLogin: noop,
        onRefresh: async () => null,
        onLogout: noop,
        onOpenExternalUrl: noop,
        onOpenDemoPreview: noop,
      }),
    );
    expect(gateHtml).toContain("Log ind med 6-cifret kode på mail");
    expect(gateHtml).not.toContain("taskero.dk");

    const reqHtml = renderToString(
      h(MobileLoginCodeCard, {
        initialStep: "request",
        initialEmail: "p@e.dk",
        busy: false,
        error: null,
        onBackToPassword: () => undefined,
      }),
    );
    expect(reqHtml).toContain("Send 6-cifret loginkode på mail");
    expect(reqHtml).toContain("Jeg har allerede en kode");
    expect(reqHtml).not.toContain("taskero.dk");

    const confirmHtml = renderToString(
      h(MobileLoginCodeCard, {
        initialStep: "confirm",
        initialEmail: "p@e.dk",
        busy: false,
        error: null,
        onBackToPassword: () => undefined,
      }),
    );
    expect(confirmHtml).toContain('autocomplete="one-time-code"');
    expect(confirmHtml).toContain("Log ind med kode");
    expect(confirmHtml).toContain("Send ny kode");
    expect(confirmHtml).not.toContain("taskero.dk");

    const cardSrc = readFileSync(
      new URL("../src/components/MobileLoginCodeCard.tsx", import.meta.url),
      "utf8",
    );
    expect(cardSrc).not.toMatch(
      /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b|taskero\.dk/,
    );
  });

  it("renders always-on anonymization notes with zero disabled checkboxes in modal and privacy foldout", () => {
    const modalHtml = renderToString(
      h(BetaSnapshotPromptModal, {
        open: true,
        onClose: () => undefined,
        onSendSnapshot: async () => ({ ok: true }),
      }),
    );
    expect(modalHtml).toContain("Anonymisering er altid slået til:");
    expect(modalHtml.match(/type="checkbox"/g)).toBeNull();

    const { bridge } = createFakeAulaBridge();
    const demo = buildDemoState("2026-12-02");
    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: demo.session,
        needsReauth: false,
        childrenCount: 1,
        syncing: false,
        diagnostics: demo.diagnostics,
        onRefreshAccount: noop,
        onLogoutAccount: noop,
        onOpenAccountGate: () => undefined,
        onLoginMitId: noop,
        onSyncNow: noop,
        onLogout: noop,
        onSwitchToDemo: () => undefined,
        onWipeLocalData: noop,
        onRemoveNoiseRule: () => undefined,
        onResetNoiseFilter: () => undefined,
        onSendBenchmarkBundle: async () => ({ ok: true }),
      }),
    );
    expect(tabHtml).toContain("Anonymisering er altid slået til:");
    expect(
      tabHtml.match(
        /disabled[^>]*type="checkbox"|type="checkbox"[^>]*disabled/g,
      ),
    ).toBeNull();
  });
});
