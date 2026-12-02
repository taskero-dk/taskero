import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { loginTaskeroAccount } from "../src/auth/taskero-account-api.ts";
import {
  createBrowserFallbackBridge,
  getBridgePlatform,
  type HttpBridgeRequest,
  isIosBridge,
  isNativeBridge,
  nativeBridge,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../src/types.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readMobile(relPath: string): string {
  return readFileSync(join(MOBILE_ROOT, relPath), "utf8");
}

function expectTokens(text: string, tokens: string | string[]): void {
  const list = typeof tokens === "string" ? tokens.split("|") : tokens;
  for (const token of list) expect(text).toContain(token);
}

function extractTaskeroBridgeMethods(): string[] {
  const path = join(MOBILE_ROOT, "src/bridge/bridge-types.ts");
  const sf = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const iface = sf.statements.find(
    (s): s is ts.InterfaceDeclaration =>
      ts.isInterfaceDeclaration(s) && s.name.text === "TaskeroBridge",
  );
  return (iface?.members ?? [])
    .filter(
      (m) =>
        (ts.isMethodSignature(m) || ts.isPropertySignature(m)) &&
        m.name &&
        ts.isIdentifier(m.name),
    )
    .map((m) => (m.name as ts.Identifier).text);
}

type WebKitPostPayload = { callId: string; method: string; argsJson: string };

async function withMockIosWebKit(
  onCall: (payload: WebKitPostPayload) => unknown,
  run: (posted: WebKitPostPayload[]) => Promise<void>,
): Promise<void> {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const prevWindow = g.window;
  const posted: WebKitPostPayload[] = [];
  const fakeWindow: Record<string, unknown> = {
    webkit: {
      messageHandlers: {
        TaskeroNative: {
          postMessage(p: WebKitPostPayload) {
            posted.push(p);
            const resolve = fakeWindow.__taskeroResolve as (
              id: string,
              json: string,
            ) => void;
            resolve(p.callId, JSON.stringify({ ok: true, result: onCall(p) }));
          },
        },
      },
    },
  };
  g.window = fakeWindow;
  try {
    await run(posted);
  } finally {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
  }
}

describe("taskero-mobile iOS bridge platform & native dispatch", () => {
  it("resolves Android, iOS, and Web platform flags without breaking legacy Android mocks", () => {
    const webBridge = createBrowserFallbackBridge();
    expect(getBridgePlatform(webBridge)).toBe("web");
    expect(isNativeBridge(webBridge)).toBe(false);
    expect(isIosBridge(webBridge)).toBe(false);

    const legacyAndroidMock: TaskeroBridge = {
      ...webBridge,
      isAndroid: () => true,
    };
    expect(getBridgePlatform(legacyAndroidMock)).toBe("android");
    expect(isNativeBridge(legacyAndroidMock)).toBe(true);
    expect(isIosBridge(legacyAndroidMock)).toBe(false);

    const iosMock: TaskeroBridge = {
      ...webBridge,
      isIos: () => true,
      isNative: () => true,
      getPlatform: () => "ios",
    };
    expect(getBridgePlatform(iosMock)).toBe("ios");
    expect(isNativeBridge(iosMock)).toBe(true);
    expect(isIosBridge(iosMock)).toBe(true);
  });

  it("dispatches calls through webkit.messageHandlers.TaskeroNative on iOS", async () => {
    await withMockIosWebKit(
      () => ({
        connected: true,
        authMode: "oauth",
        expiresAt: 1_799_999_999_000,
        lastApiVersion: 26,
      }),
      async (posted) => {
        expect(nativeBridge.isAndroid()).toBe(false);
        expect(nativeBridge.isIos?.()).toBe(true);
        expect(nativeBridge.isNative?.()).toBe(true);
        expect(nativeBridge.getPlatform?.()).toBe("ios");

        const status = await nativeBridge.getAulaSessionStatus();
        expect(status).toEqual({
          connected: true,
          authMode: "oauth",
          expiresAt: 1_799_999_999_000,
          lastApiVersion: 26,
        });
        expect(posted).toHaveLength(1);
        expect(posted[0]?.method).toBe("getAulaSessionStatus");
        expect(posted[0]?.argsJson).toBe("{}");
      },
    );
  });

  it("routes iOS Taskero account login via native bridge with device='ios' and no Aula token", async () => {
    const requests: HttpBridgeRequest[] = [];
    let saved: TaskeroAccountState | null = null;
    const base = createBrowserFallbackBridge();

    const iosBridge: TaskeroBridge = {
      ...base,
      isIos: () => true,
      isNative: () => true,
      getPlatform: () => "ios",
      aulaHttpRequest: async (req) => {
        requests.push(req);
        return {
          status: 200,
          body: JSON.stringify({
            ok: true,
            sessionToken: "ios-sess-token",
            entitlement: {
              active: true,
              userId: "u-ios",
              email: "ios-parent@example.dk",
              plan: "schoolyear_signup",
              planLabel: "Skoleårspas",
              expiresAt: "2027-07-31T21:59:59.000Z",
              daysRemaining: 240,
              quotedProRataDkk: 87,
            },
          }),
        };
      },
      getTaskeroAccount: async () => saved,
      saveTaskeroAccount: async (acct) => {
        saved = acct;
      },
    };

    const res = await loginTaskeroAccount(
      iosBridge,
      "IOS-Parent@Example.dk",
      "secret123",
      Date.parse("2026-11-27T12:00:00.000Z"),
    );

    expect(res.token).toBe("ios-sess-token");
    expect((saved as TaskeroAccountState | null)?.email).toBe(
      "ios-parent@example.dk",
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]?.attachAulaToken).toBe(false);
    expect(JSON.parse(requests[0]?.body ?? "{}")).toMatchObject({
      email: "ios-parent@example.dk",
      device: "ios",
    });
  });

  it("handles every async method in TaskeroBridge on iOS and dispatches getDeviceAndLlmInfo", async () => {
    const syncHelpers = new Set([
      "isAndroid",
      "isIos",
      "isNative",
      "getPlatform",
    ]);
    const allMethods = extractTaskeroBridgeMethods().filter(
      (m) => !syncHelpers.has(m),
    );
    expect(allMethods.length).toBeGreaterThanOrEqual(35);

    const dispatcher = readMobile(
      "ios/Taskero/Services/TaskeroBridgeDispatcher.swift",
    );
    expectTokens(dispatcher, [
      ...allMethods.map((m) => `"${m}"`),
      '"manufacturer": "Apple"',
      '"modelFormat": "none"',
      '"backend": "none"',
    ]);

    const expected = {
      manufacturer: "Apple",
      model: "iPhone",
      sdkInt: 17,
      totalMemMb: 6144,
      availMemMb: null,
      lowMemory: false,
      activeModelKey: null,
      modelFormat: "none",
      backend: "none",
      gpuInitFailed: false,
      gpuInitError: null,
      lastInitMs: null,
      lastError: null,
    };
    await withMockIosWebKit(
      () => expected,
      async (posted) => {
        expect(await nativeBridge.getDeviceAndLlmInfo()).toEqual(expected);
        expect(posted[0]?.method).toBe("getDeviceAndLlmInfo");
      },
    );
  });

  it("registers taskero URL scheme and rewrites MitID app-switch callbacks cleanly on iOS", () => {
    expectTokens(
      readMobile("ios/Taskero/Info.plist"),
      "<key>CFBundleURLSchemes</key>|<string>taskero</string>|<key>LSApplicationQueriesSchemes</key>|<string>mitid-app</string>",
    );
    expectTokens(
      readMobile("ios/Taskero/Services/MitIdAppSwitchHelper.swift"),
      'taskeroReturnUrl = "taskero://mitid-return"|appswitch.mitid.dk|appswitchmitid.page.link|mitid-app|rewriteCallbackParamsForTaskero',
    );
    expectTokens(readMobile("ios/Taskero/UI/AulaAuthWebViewHelper.swift"), [
      "wakeAuthWebViewAfterMitIdReturn",
      "taskeroMitIdDidReturn",
    ]);
    expectTokens(readMobile("ios/Taskero/TaskeroApp.swift"), [
      ".onOpenURL",
      "handleIncomingUrl",
    ]);
  });
});
