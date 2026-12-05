import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { deleteTaskeroAccount } from "../src/auth/taskero-account-api.ts";
import { createBrowserFallbackBridge } from "../src/bridge/native-bridge.ts";
import { DeleteAccountButtonAndModal } from "../src/components/DeleteAccountButtonAndModal.tsx";
import type { TaskeroAccountState } from "../src/types.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function makeAccount(
  overrides: Partial<TaskeroAccountState> = {},
): TaskeroAccountState {
  return {
    token: "tok-delete-test-123",
    email: "foraelder@eksempel.dk",
    plan: "beta_founder",
    planLabel: "Beta Founder · Fuld adgang",
    expiresAt: "2027-06-30T23:59:59.000Z",
    expiresAtMs: Date.parse("2027-06-30T23:59:59.000Z"),
    quotedProRataDkk: 0,
    active: true,
    checkedAtMs: Date.now(),
    isBetaFounder: true,
    ...overrides,
  };
}

describe("In-app Taskero account deletion (Guideline 5.1.1(v) & Play Data Deletion)", () => {
  it("sends native DELETE /api/auth/account and clears saved account on 200 ok", async () => {
    const saveMock = vi.fn(async () => undefined);
    const reqMock = vi.fn(async () => ({
      status: 200,
      body: JSON.stringify({ ok: true, deleted: true }),
    }));
    const bridge = {
      ...createBrowserFallbackBridge(),
      isAndroid: () => true,
      isNative: () => true,
      getPlatform: () => "android" as const,
      aulaHttpRequest: reqMock,
      saveTaskeroAccount: saveMock,
    };

    const acct = makeAccount();
    await deleteTaskeroAccount(bridge, acct);

    expect(reqMock).toHaveBeenCalledWith({
      url: "https://taskero.dk/api/auth/account",
      method: "DELETE",
      headers: { Authorization: "Bearer tok-delete-test-123" },
      body: undefined,
      attachAulaToken: false,
    });
    expect(saveMock).toHaveBeenCalledWith(null);
  });

  it("preserves local credentials and surfaces server/offline errors when deletion fails", async () => {
    const cases: Array<{ status: number; body: string; expected: string }> = [
      {
        status: 409,
        body: JSON.stringify({
          ok: false,
          error: "Opsig aktivt abonnement først.",
        }),
        expected: "Opsig aktivt abonnement først.",
      },
      {
        status: 500,
        body: "{}",
        expected: "Taskero-serveren svarer ikke",
      },
      {
        status: 0,
        body: "",
        expected: "Ingen netværksforbindelse til taskero.dk",
      },
    ];

    for (const c of cases) {
      const saveMock = vi.fn(async () => undefined);
      const bridge = {
        ...createBrowserFallbackBridge(),
        isIos: () => true,
        isNative: () => true,
        getPlatform: () => "ios" as const,
        aulaHttpRequest: vi.fn(async () => ({
          status: c.status,
          body: c.body,
        })),
        saveTaskeroAccount: saveMock,
      };
      await expect(deleteTaskeroAccount(bridge, makeAccount())).rejects.toThrow(
        c.expected,
      );
      expect(saveMock).not.toHaveBeenCalled();
    }

    await expect(
      deleteTaskeroAccount(createBrowserFallbackBridge(), null),
    ).rejects.toThrow("Du er ikke logget ind");
  });

  it("renders 2-step confirmation modal with unchecked guard, disabled submit, and inline error", () => {
    const closedHtml = renderToString(
      h(DeleteAccountButtonAndModal, {
        email: "foraelder@eksempel.dk",
        onDeleteAccount: async () => true,
      }),
    );
    expect(closedHtml).toContain("Slet min konto");
    expect(closedHtml).not.toContain('role="dialog"');

    const openHtml = renderToString(
      h(DeleteAccountButtonAndModal, {
        email: "foraelder@eksempel.dk",
        defaultOpen: true,
        error: "Netværksfejl under sletning",
        onDeleteAccount: async () => false,
      }),
    );
    expect(openHtml).toContain('role="dialog"');
    expect(openHtml).toContain("foraelder@eksempel.dk");
    expect(openHtml).toContain(
      "Jeg forstår, at kontoen og alle data slettes permanent",
    );
    expect(openHtml).toContain("Slet min konto permanent");
    expect(openHtml).toMatch(
      /<button[^>]*disabled[^>]*>[\s\S]*Slet min konto permanent/,
    );
    expect(openHtml).toContain("Netværksfejl under sletning");
  });

  it("wires DeleteAccountButtonAndModal into TaskeroAccountCard and App.tsx without duplicating in PrivacyAndEngineTab", () => {
    const accountCard = readFileSync(
      resolve(MOBILE_ROOT, "src/components/TaskeroAccountCard.tsx"),
      "utf8",
    );
    const privacyTab = readFileSync(
      resolve(MOBILE_ROOT, "src/components/PrivacyAndEngineTab.tsx"),
      "utf8",
    );
    const appSrc = readFileSync(resolve(MOBILE_ROOT, "src/App.tsx"), "utf8");

    expect(accountCard).toContain("DeleteAccountButtonAndModal");
    expect(privacyTab).not.toContain("DeleteAccountButtonAndModal");
    expect(appSrc).toContain("acct.deleteAccount()");
    expect(appSrc).toContain("c.handleWipeAll()");
  });
});
