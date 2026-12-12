import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { submitBenchmarkBundleReport } from "../src/auth/beta-feedback-api.ts";
import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../src/auth/taskero-account-api.ts";
import type { TaskeroBridge } from "../src/bridge/native-bridge.ts";
import { AccountGateScreen } from "../src/components/AccountGateScreen.tsx";
import { buildSnapshotPreviewJson } from "../src/components/BetaJsonPreviewPanel.tsx";
import { MobileOpenSignupCard } from "../src/components/MobileOpenSignupCard.tsx";
import { PrivacyAdvancedFoldout } from "../src/components/PrivacyAdvancedFoldout.tsx";
import { PrivacyAgplFooter } from "../src/components/PrivacyAgplFooter.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-12-11";
const rd = (rel: string) => readFileSync(resolve(__dirname, "..", rel), "utf8");
const flush = () => new Promise<void>((r) => setTimeout(r, 25));

class MiniNode {
  nodeType = 1;
  value = "";
  onclick = null;
  oninput = null;
  parentNode?: MiniNode;
  childNodes: MiniNode[] = [];
  on: Record<string, Array<(e: unknown) => void>> = {};
  style: Record<string, string> = {};
  setAttribute = () => undefined;
  removeAttribute = () => undefined;
  removeEventListener = () => undefined;
  constructor(
    public tagName = "",
    public data?: string,
  ) {
    if (data !== undefined) this.nodeType = 3;
  }
  removeChild(c: MiniNode) {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  }
  insertBefore(c: MiniNode, r?: MiniNode | null) {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(r ? this.childNodes.indexOf(r) : 1e9, 0, c);
    return c;
  }
  addEventListener(t: string, f: (e: unknown) => void) {
    this.on[t] = [...(this.on[t] ?? []), f];
  }
  click() {
    for (const f of this.on.click ?? []) f.call(this, { type: "click" });
  }
}
const nodeText = (n: MiniNode): string =>
  n.data ?? n.childNodes.map(nodeText).join("");
const findTag = (n: MiniNode, tag: string): MiniNode[] => [
  ...(n.tagName === tag ? [n] : []),
  ...n.childNodes.flatMap((c) => findTag(c, tag)),
];

describe("GDPR remediation — mobile preview gate, links & native compliance", () => {
  it("P1 #7: preview matches submitBenchmarkBundleReport & PrivacyAdvancedFoldout gates upload", async () => {
    const base = buildDemoState(TODAY);
    const state = {
      ...base,
      mode: "live" as const,
      children: base.children.map((c, i) =>
        i === 0 ? { ...c, firstName: "Sofie" } : c,
      ),
    };
    const rawNote = "Mangler for Sofie — ring 22334455 eller mor@skole.dk";
    const preview = JSON.parse(
      buildSnapshotPreviewJson({
        state,
        todayIso: TODAY,
        note: rawNote,
        reasonCode: "weekly_pioneer_feedback",
      }),
    );
    expect(preview.reasonCode).toBe("weekly_pioneer_feedback");
    for (const leaked of ["Sofie", "22334455", "mor@skole.dk"]) {
      expect(preview.note).not.toContain(leaked);
    }

    const posted: Array<Record<string, unknown>> = [];
    const postBridge = {
      ...createFakeAulaBridge().bridge,
      aulaHttpRequest: vi
        .fn()
        .mockImplementation(async (req: { body?: string }) => {
          if (req.body) posted.push(JSON.parse(req.body));
          return { status: 201, body: '{"ok":true,"id":"rep-1"}', headers: {} };
        }),
    } as unknown as TaskeroBridge;
    await submitBenchmarkBundleReport({
      bridge: postBridge,
      token: "tok-1",
      state,
      todayIso: TODAY,
      reasonCode: "weekly_pioneer_feedback",
      note: rawNote,
    });
    expect(posted[0]?.note).toBe(preview.note);
    expect(posted[0]?.reasonCode).toBe(preview.reasonCode);
    expect(posted[0]?.itemKind).toBe(preview.itemKind);

    const onSendBenchmarkBundle = vi
      .fn()
      .mockResolvedValue({ ok: true, reportId: "rep-42" });
    const g0 = globalThis as Record<string, unknown>;
    const [prevDoc, prevWin, prevRaf] = [
      g0.document,
      g0.window,
      options.requestAnimationFrame,
    ];
    g0.document = {
      createElement: (t: string) => new MiniNode(t.toUpperCase()),
      createElementNS: (_: string, t: string) => new MiniNode(t.toUpperCase()),
      createTextNode: (d: string) => new MiniNode("#text", d),
    };
    g0.window = {
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const host = new MiniNode("DIV");
    try {
      render(
        h(PrivacyAdvancedFoldout, {
          bridge: createFakeAulaBridge().bridge,
          devInfo: null,
          diagnostics: buildDemoState(TODAY).diagnostics,
          onDeviceInfoChange: vi.fn(),
          onSendBenchmarkBundle,
        }),
        host as unknown as Element,
      );
      await flush();
      findTag(host, "BUTTON")
        .find((b) => nodeText(b).includes("Gennemse & send benchmark-pakke"))
        ?.click();
      await flush();
      expect(onSendBenchmarkBundle).not.toHaveBeenCalled();
      expect(nodeText(host)).toContain("Se JSON-data");
      findTag(host, "BUTTON")
        .find((b) => nodeText(b).includes("Send benchmark-pakke nu"))
        ?.click();
      await flush();
      expect(onSendBenchmarkBundle).toHaveBeenCalledWith(true, true, undefined);
    } finally {
      render(null, host as unknown as Element);
      g0.document = prevDoc;
      g0.window = prevWin;
      options.requestAnimationFrame = prevRaf;
    }
  });

  it("P1 #6a & #6b: privacy/terms links and native iOS/Android compliance artifacts", () => {
    expect(TASKERO_PRIVACY_URL).toBe("https://taskero.dk/privatliv");
    expect(TASKERO_TERMS_URL).toBe("https://taskero.dk/vilkaar");
    const openExternalUrl = vi.fn().mockResolvedValue(undefined);
    const bridge = {
      ...createFakeAulaBridge().bridge,
      openExternalUrl,
    } as unknown as TaskeroBridge;
    const demo = buildDemoState(TODAY);
    const noop = vi.fn();
    const fnMap = (keys: string) =>
      Object.fromEntries(keys.split("|").map((k) => [k, noop]));
    const htmls = [
      renderToString(
        h(MobileOpenSignupCard, {
          busy: false,
          error: null,
          onSwitchToPassword: noop,
          onOpenExternalUrl: openExternalUrl,
        }),
      ),
      renderToString(
        h(AccountGateScreen, {
          account: null,
          isEntitled: false,
          isIos: true,
          busy: false,
          error: null,
          onOpenExternalUrl: openExternalUrl,
          ...fnMap("onLogin|onRefresh|onLogout|onOpenDemoPreview"),
        } as never),
      ),
      renderToString(
        h(PrivacyAndEngineTab, {
          bridge,
          account: null,
          isEntitled: true,
          mode: "demo",
          session: demo.session,
          needsReauth: false,
          childrenCount: 1,
          syncing: false,
          diagnostics: demo.diagnostics,
          ...fnMap(
            "onRefreshAccount|onLogoutAccount|onOpenAccountGate|onLoginMitId|onSyncNow|onLogout|onSwitchToDemo|onWipeLocalData|onRemoveNoiseRule|onResetNoiseFilter",
          ),
        } as never),
      ),
      renderToString(h(PrivacyAgplFooter, { bridge })),
    ];
    for (const html of htmls) {
      expect(html).toContain("Privatlivspolitik");
      expect(html).toContain("Vilkår");
    }

    expect(rd("ios/Taskero/PrivacyInfo.xcprivacy")).toMatch(
      /NSPrivacyCollectedDataTypeOtherDiagnosticData[\s\S]*?<key>NSPrivacyCollectedDataTypeLinked<\/key>\s*<true\/>/,
    );
    for (const [file, syms] of [
      [
        "ios/Taskero/Services/AulaSessionStore.swift",
        "taskero_acct_email|clearWidgetAndShareState",
      ],
      [
        "ios/Taskero/Services/TaskeroBridgeDispatcher.swift",
        'reloadAllTimelines|allWebsiteDataTypes|case "clearAttachmentCache"',
      ],
      [
        "android/app/src/main/java/dk/taskero/app/MainActivity.kt",
        "migrateLegacyPlaintextStorage()",
      ],
      [
        "android/app/src/main/java/dk/taskero/app/TaskeroJsInterface.kt",
        "clearScopedCookies()|deleteAllCameraFiles|refreshAllWidgets|clearAttachmentCache",
      ],
    ] as const) {
      const src = rd(file);
      for (const tok of syms.split("|")) expect(src, tok).toContain(tok);
    }
  });
});
