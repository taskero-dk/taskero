import { readFileSync } from "node:fs";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import * as api from "../src/auth/taskero-account-api.ts";
import * as nb from "../src/bridge/native-bridge.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { MobilePasswordResetCard } from "../src/components/MobilePasswordResetCard.tsx";
import type { TaskeroAccountState } from "../src/types.ts";
import { isAccountEntitled } from "../src/useTaskeroAccount.ts";

const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const noop = async () => {};
const res = (s: number, d: unknown) => ({ status: s, body: JSON.stringify(d) });
const bodyOf = (r?: nb.HttpBridgeRequest) =>
  JSON.parse(r?.body ?? "{}") as Record<string, unknown>;
const acct = (mustChangePassword: boolean): TaskeroAccountState => ({
  token: "t",
  email: "p@e.dk",
  plan: "beta",
  planLabel: "Beta",
  expiresAt: "2027-03-01",
  expiresAtMs: NOW + 1000,
  quotedProRataDkk: 0,
  active: true,
  checkedAtMs: NOW,
  mustChangePassword,
});
const ent = (m: boolean) => ({ ...acct(m), userId: "u1", daysRemaining: 90 });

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

describe("Mobile password reset & mustChangePassword flow", () => {
  it("blocks entitlement until changeMobilePassword clears mustChangePassword", async () => {
    const chg = api.changeMobilePassword;
    const { bridge, reqs, getStored } = mockBridge("android", (r) =>
      r.url.endsWith("/login")
        ? res(200, { ok: true, sessionToken: "tok", entitlement: ent(true) })
        : res(200, { ok: true, mustChangePassword: false }),
    );
    const logged = await api.loginTaskeroAccount(bridge, "P@E.dk", "Tmp1", NOW);
    expect(bodyOf(reqs[0]).supportsPasswordChange).toBe(true);
    expect(logged.mustChangePassword).toBe(true);
    expect(isAccountEntitled(logged, NOW)).toBe(false);

    const next = await chg(bridge, logged, "Tmp1", "Nyt99999");
    expect(reqs[1]?.url).toBe("https://taskero.dk/api/auth/password");
    expect(reqs[1]?.headers?.Authorization).toBe("Bearer tok");
    const p1 = bodyOf(reqs[1]);
    expect([p1.currentPassword, p1.newPassword]).toEqual(["Tmp1", "Nyt99999"]);
    expect(next.mustChangePassword).toBe(false);
    expect(getStored()?.mustChangePassword).toBe(false);
    expect(isAccountEntitled(next, NOW)).toBe(true);
  });

  it("sends request/confirm payloads with device, auto-logs in, and rejects invalid codes", async () => {
    const conf = api.confirmMobilePasswordReset;
    const { bridge: ios, reqs } = mockBridge("ios", (r) =>
      r.url.endsWith("/password-reset")
        ? bodyOf(r).action === "request"
          ? res(200, { ok: true, message: "Kode sendt." })
          : res(200, { ok: true })
        : res(200, { ok: true, sessionToken: "tok2", entitlement: ent(false) }),
    );
    const msg = await api.requestMobilePasswordReset(ios, "P@E.dk");
    expect(msg).toBe("Kode sendt.");
    const r0 = reqs[0]?.body;
    expect(r0).toBe('{"action":"request","email":"p@e.dk","device":"ios"}');

    const logged = await conf(ios, "p@e.dk", "123456", "Nyt99999", NOW);
    const b1 = bodyOf(reqs[1]);
    expect(
      `${b1.action}:${b1.email}:${b1.code}:${b1.newPassword}:${b1.device}`,
    ).toBe("confirm:p@e.dk:123456:Nyt99999:ios");
    expect(logged.token).toBe("tok2");
    expect(isAccountEntitled(logged, NOW)).toBe(true);

    const { bridge: bad, reqs: badReqs } = mockBridge("android", () =>
      res(400, { ok: false, error: "Ugyldig kode." }),
    );
    const err = (c: string) => conf(bad, "p@e.dk", c, "Nyt99999");
    await expect(err("12ab")).rejects.toThrow("6-cifrede");
    expect(badReqs).toHaveLength(0);
    await expect(err("654321")).rejects.toThrow("Ugyldig kode.");
    expect(bodyOf(badReqs[0]).device).toBe("android");
  });

  it("renders Glemt adgangskode?, must_change takeover, and MobilePasswordResetCard flows", () => {
    const gate = (account: TaskeroAccountState | null) =>
      renderToString(
        h(AccountGateScreen, {
          account,
          isEntitled: false,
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
    expect(gate(null)).toContain("Glemt adgangskode?");
    const gateMust = gate(acct(true));
    expect(gateMust).toContain("Vælg din egen adgangskode");
    expect(gateMust).not.toContain("Adgang udløbet");

    for (const [extra, toks] of [
      [
        { initialEmail: "a@b.dk" },
        "Send 6-cifret kode på mail|Jeg har allerede en kode",
      ],
      [
        { initialStep: "confirm" },
        'autocomplete="one-time-code"|autocomplete="new-password"|Gem ny adgangskode og log ind',
      ],
      [
        { mode: "must_change", email: "m@e.dk" },
        'autocomplete="current-password"|autocomplete="new-password"|Gem adgangskode og fortsæt',
      ],
    ] as const) {
      const html = renderToString(
        h(MobilePasswordResetCard, {
          mode: "forgot",
          busy: false,
          error: null,
          ...extra,
        }),
      );
      for (const t of toks.split("|")) expect(html).toContain(t);
    }

    const p = "../src/components/MobilePasswordResetCard.tsx";
    const src = readFileSync(new URL(p, import.meta.url), "utf8");
    expect(src).not.toMatch(
      /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b|taskero\.dk/,
    );
  });
});
