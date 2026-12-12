import { readFileSync } from "node:fs";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import {
  confirmMobileSignupCode,
  requestMobileSignupCode,
} from "../src/auth/taskero-mobile-signup-api.ts";
import * as nb from "../src/bridge/native-bridge.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { MobileOpenSignupCard } from "../src/components/MobileOpenSignupCard.tsx";
import type { TaskeroAccountState } from "../src/types.ts";

const NOW = Date.parse("2026-12-08T19:30:00.000Z");
const noop = async () => {};
const res = (s: number, d: unknown) => ({ status: s, body: JSON.stringify(d) });
const bodyOf = (r?: nb.HttpBridgeRequest) =>
  JSON.parse(r?.body ?? "{}") as Record<string, unknown>;

const ent = {
  userId: "u-open-1",
  email: "mor@eksempel.dk",
  plan: "schoolyear_signup",
  planLabel: "Beta Founder · Fuld adgang",
  expiresAt: "2027-07-31T23:59:59.000Z",
  quotedProRataDkk: 0,
  active: true,
  daysRemaining: 600,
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

describe("Mobile open-beta 6-digit signup API, UI & AccountGateScreen default", () => {
  it("requests and confirms 6-digit signup code via bridge and persists account", async () => {
    const { bridge, reqs, getStored } = mockBridge("ios", (r) =>
      bodyOf(r).action === "request"
        ? res(200, { ok: true, message: "Kode sendt." })
        : res(201, {
            ok: true,
            isNewAccount: true,
            sessionToken: "tok-open-signup",
            entitlement: ent,
          }),
    );

    const msg = await requestMobileSignupCode(bridge, "  Mor@Eksempel.dk ");
    expect(msg).toBe("Kode sendt.");
    expect(reqs[0]?.url).toBe("https://taskero.dk/api/auth/mobile-signup");
    expect(bodyOf(reqs[0])).toEqual({
      action: "request",
      email: "mor@eksempel.dk",
      device: "ios",
    });

    await expect(
      confirmMobileSignupCode(bridge, "mor@eksempel.dk", "12ab", NOW),
    ).rejects.toThrow("6-cifrede");
    expect(reqs).toHaveLength(1);

    const saved = await confirmMobileSignupCode(
      bridge,
      "mor@eksempel.dk",
      "654 321",
      NOW,
    );
    expect(bodyOf(reqs[1])).toEqual({
      action: "confirm",
      email: "mor@eksempel.dk",
      code: "654321",
      device: "ios",
    });
    expect(saved.token).toBe("tok-open-signup");
    expect(saved.active).toBe(true);
    expect(getStored()?.token).toBe("tok-open-signup");
  });

  it("renders MobileOpenSignupCard steps & AccountGateScreen default open-signup without taskero.dk on iOS/Play", () => {
    const reqHtml = renderToString(
      h(MobileOpenSignupCard, {
        initialStep: "request",
        initialEmail: "mor@eksempel.dk",
        busy: false,
        error: null,
        onSwitchToPassword: () => undefined,
      }),
    );
    expect(reqHtml).toContain("Åben beta · Gratis (0 kr.)");
    expect(reqHtml).toContain("Kom i gang med din e-mail");
    expect(reqHtml).toContain("Send 6-cifret kode på mail");
    expect(reqHtml).toContain("Jeg har allerede en kode");
    expect(reqHtml).toContain("Log ind med adgangskode i stedet");
    expect(reqHtml).not.toContain("taskero.dk");

    const confirmHtml = renderToString(
      h(MobileOpenSignupCard, {
        initialStep: "confirm",
        initialEmail: "mor@eksempel.dk",
        busy: false,
        error: null,
        onSwitchToPassword: () => undefined,
      }),
    );
    expect(confirmHtml).toContain('autocomplete="one-time-code"');
    expect(confirmHtml).toContain("Bekræft kode og åbn Taskero");
    expect(confirmHtml).toContain("Send ny kode");
    expect(confirmHtml).not.toContain("taskero.dk");

    const cardSrc = readFileSync(
      new URL("../src/components/MobileOpenSignupCard.tsx", import.meta.url),
      "utf8",
    );
    expect(cardSrc).not.toMatch(
      /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b|taskero\.dk/,
    );
    expect(cardSrc).not.toMatch(
      /rolig|assistent|støtter Aula|hjælp os forbedre/i,
    );

    const iosGate = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: true,
        busy: false,
        error: null,
        onLogin: noop,
        onRefresh: async () => null,
        onLogout: noop,
        onOpenExternalUrl: noop,
        onOpenDemoPreview: noop,
      }),
    );
    expect(iosGate).toContain("Kom i gang (gratis)");
    expect(iosGate).toContain("Log ind med kodeord");
    expect(iosGate).toContain("Send 6-cifret kode på mail");
    expect(iosGate).toContain("Se interaktiv demo uden konto");
    expect(iosGate).not.toContain("taskero.dk");

    const playGate = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: false,
        isPlayChannel: true,
        busy: false,
        error: null,
        onLogin: noop,
        onRefresh: async () => null,
        onLogout: noop,
        onOpenExternalUrl: noop,
        onOpenDemoPreview: noop,
      }),
    );
    expect(playGate).toContain("Send 6-cifret kode på mail");
    expect(playGate).not.toContain("taskero.dk");

    const sideloadAndroidGate = renderToString(
      h(AccountGateScreen, {
        account: null,
        isEntitled: false,
        isIos: false,
        isPlayChannel: false,
        busy: false,
        error: null,
        onLogin: noop,
        onRefresh: async () => null,
        onLogout: noop,
        onOpenExternalUrl: noop,
        onOpenDemoPreview: noop,
      }),
    );
    expect(sideloadAndroidGate).toContain("Opret på taskero.dk");
    expect(sideloadAndroidGate).toContain("Send 6-cifret kode på mail");
  });
});
