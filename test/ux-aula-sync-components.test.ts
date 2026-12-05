import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { fetchAllProviderWeekplans } from "../src/aula/aula-widgets.ts";
import {
  createBrowserFallbackBridge,
  type TaskeroBridge,
} from "../src/bridge/native-bridge.ts";
import { AulaConnectionCard } from "../src/components/AulaConnectionCard.tsx";
import { ClearCacheButtonAndModal } from "../src/components/ClearCacheButtonAndModal.tsx";
import { setAulaClearCacheContext } from "../src/components/clear-cache-context.ts";
import { MobilePasswordResetCard } from "../src/components/MobilePasswordResetCard.tsx";
import { SchoolPioneerCard } from "../src/components/SchoolPioneerCard.tsx";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function createStubDom() {
  type N = {
    nodeType: number;
    tagName?: string;
    data?: string;
    onclick?: null;
    onchange?: null;
    childNodes: N[];
    props: Record<string, unknown>;
    listeners: Record<string, Array<(e: unknown) => void>>;
    setAttribute: (k: string, v: string) => void;
    removeAttribute: (k: string) => void;
    insertBefore: (n: N, r?: N | null) => N;
    removeChild: (n: N) => N;
    addEventListener: (t: string, fn: (e: unknown) => void) => void;
    removeEventListener: (t: string, fn: (e: unknown) => void) => void;
    text: () => string;
    findButtons: () => N[];
  };
  const mk = (tag?: string, nodeType = 1, data = ""): N => ({
    nodeType,
    ...(tag ? { tagName: tag.toUpperCase() } : {}),
    ...(data ? { data } : {}),
    onclick: null,
    onchange: null,
    childNodes: [],
    props: {},
    listeners: {},
    setAttribute(k, v) {
      this.props[k] = v;
    },
    removeAttribute(k) {
      delete this.props[k];
    },
    insertBefore(n, ref) {
      const i = ref ? this.childNodes.indexOf(ref) : -1;
      if (i >= 0) this.childNodes.splice(i, 0, n);
      else this.childNodes.push(n);
      return n;
    },
    removeChild(n) {
      const i = this.childNodes.indexOf(n);
      if (i >= 0) this.childNodes.splice(i, 1);
      return n;
    },
    addEventListener(t, fn) {
      this.listeners[t] = [...(this.listeners[t] ?? []), fn];
    },
    removeEventListener(t, fn) {
      this.listeners[t] = (this.listeners[t] ?? []).filter((f) => f !== fn);
    },
    text() {
      return this.nodeType === 3
        ? (this.data ?? "")
        : this.childNodes.map((c) => c.text()).join("");
    },
    findButtons() {
      return [
        ...(this.tagName === "BUTTON" ? [this] : []),
        ...this.childNodes.flatMap((c) => c.findButtons()),
      ];
    },
  });
  return {
    root: mk("div"),
    doc: {
      createElement: (t: string) => mk(t),
      createElementNS: (_ns: string, t: string) => mk(t),
      createTextNode: (d: string) => mk(undefined, 3, d),
    },
  };
}

describe("P1: AulaConnectionCard, Pioneer, ClearCache, PasswordReset, Widgets, Swift", () => {
  it("requires confirmation dialog before Aula logout & updates labels/institutions", async () => {
    const onLogout = vi.fn(async () => {});
    const origRaf = options.requestAnimationFrame;
    const prevDoc = (globalThis as { document?: unknown }).document;
    options.requestAnimationFrame = (cb) =>
      setTimeout(cb, 0) as unknown as number;
    const dom = createStubDom();
    (globalThis as { document?: unknown }).document = dom.doc;
    try {
      render(
        h(AulaConnectionCard, {
          mode: "live",
          session: {
            connected: true,
            authMode: "oauth",
            expiresAt: null,
            lastApiVersion: 26,
          },
          needsReauth: false,
          childrenCount: 2,
          institutionCount: 2,
          lastSyncAt: null,
          syncing: false,
          onLoginMitId: async () => {},
          onSyncNow: () => {},
          onLogout,
          onSwitchToDemo: () => {},
        }),
        dom.root as unknown as Element,
      );
      const initial = dom.root.text();
      expect(initial).toContain("Forny MitID-login eller demo-tilstand");
      expect(initial).not.toContain("Skift MitID-konto");
      expect(initial).toContain("2 børn på 2 institutioner");
      const logoutBtn = dom.root
        .findButtons()
        .find((b) => b.text().includes("Log ud af Aula"));
      for (const fn of logoutBtn?.listeners.click ?? []) {
        fn.call(logoutBtn, { type: "click" });
      }
      await new Promise((r) => setTimeout(r, 10));
      expect(onLogout).not.toHaveBeenCalled();
      expect(dom.root.text()).toContain("Bekræft log ud af Aula");
      const confirmBtn = dom.root
        .findButtons()
        .find((b) => b.text().includes("Bekræft log ud af Aula"));
      for (const fn of confirmBtn?.listeners.click ?? []) {
        fn.call(confirmBtn, { type: "click" });
      }
      await new Promise((r) => setTimeout(r, 10));
      expect(onLogout).toHaveBeenCalledTimes(1);
    } finally {
      options.requestAnimationFrame = origRaf;
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });

  it("gates SchoolPioneerCard banner in demo, renames Ophørt, disables disconnected ClearCache, keeps reset in-app", () => {
    const demoBanner = renderToString(
      h(SchoolPioneerCard, {
        pioneer: {
          schoolCode: "s1",
          schoolName: "Birkehøj",
          status: "active",
          compliance: "due",
          claimedAt: "2026-10-01T00:00:00Z",
          expiresAt: "2027-06-30T00:00:00Z",
          lastFullFeedbackAt: null,
          fullFeedbackCount: 3,
          nextFeedbackDueAt: "2026-12-05T00:00:00Z",
          daysUntilDue: 2,
          daysOverdue: 0,
        },
        mode: "demo",
        variant: "banner",
        onSendWeeklyFeedback: async () => ({ ok: true }),
      }),
    );
    expect(demoBanner).toBe("");

    const revoked = renderToString(
      h(SchoolPioneerCard, {
        pioneer: {
          schoolCode: "s1",
          schoolName: "Birkehøj",
          status: "revoked",
          compliance: "revoked",
          claimedAt: "2026-10-01T00:00:00Z",
          expiresAt: "2027-06-30T00:00:00Z",
          lastFullFeedbackAt: null,
          fullFeedbackCount: 4,
          nextFeedbackDueAt: "2026-12-05T00:00:00Z",
          daysUntilDue: 0,
          daysOverdue: 0,
        },
        mode: "live",
        variant: "full",
        onSendWeeklyFeedback: async () => ({ ok: true }),
      }),
    );
    expect(revoked).toContain("Ophørt");
    expect(revoked).not.toContain("Frigivet");
    expect(revoked).toContain("anonymiseret ugerapport");
    expect(revoked).toContain("hele husstanden");

    setAulaClearCacheContext({
      sessionConnected: false,
      reconnectMitId: () => {},
    });
    const disabledCache = renderToString(
      h(ClearCacheButtonAndModal, {
        manualSlipsCount: 0,
        onClearCacheAndReload: async () => {},
      }),
    );
    setAulaClearCacheContext(null);
    expect(disabledCache).toContain("disabled");
    expect(disabledCache).toContain("Log ind med MitID");

    const resetSrc = readFileSync(
      resolve(MOBILE_ROOT, "src/components/MobilePasswordResetCard.tsx"),
      "utf8",
    );
    expect(resetSrc).toContain("toInAppResetNotice");
    expect(resetSrc).toContain("andre enheder logges ud");
    const resetHtml = renderToString(
      h(MobilePasswordResetCard, { mode: "forgot", busy: false, error: null }),
    );
    expect(resetHtml.toLowerCase()).not.toContain("taskero.dk");
  });

  it("skips probing widgets on mismatched institutionCode & preserves Swift diagnosticErrorValue", async () => {
    const widgetReqs: string[] = [];
    const widgetBridge: TaskeroBridge = {
      ...createBrowserFallbackBridge(),
      aulaHttpRequest: async (req) => {
        widgetReqs.push(req.url);
        if (req.url.includes("aulaToken.getAulaToken")) {
          return {
            status: 200,
            body: JSON.stringify({ status: { code: 0 }, data: "jwt-1" }),
          };
        }
        if (req.url.includes("childId=child-a")) {
          return { status: 200, body: JSON.stringify({ data: [] }) };
        }
        return { status: 404, body: "" };
      },
    };
    await fetchAllProviderWeekplans({
      bridge: widgetBridge,
      apiUrl: "https://www.aula.dk/api/v26",
      widgets: { "0142": "EasyIQ" },
      widgetInstitutions: { "0142": ["INST-A"] },
      guardianUserId: "u-1",
      institutionCodes: ["INST-A", "INST-B"],
      children: [
        {
          id: "child-a",
          userId: "ca",
          profileId: "pa",
          name: "Emil",
          firstName: "Emil",
          institutionName: "Skole A",
          institutionCode: "INST-A",
          className: "1A",
          classGroupId: null,
        },
        {
          id: "child-b",
          userId: "cb",
          profileId: "pb",
          name: "Freja",
          firstName: "Freja",
          institutionName: "Børnehave B",
          institutionCode: "INST-B",
          className: "Stue",
          classGroupId: null,
        },
      ],
      thisWeek: "2026-W48",
      nextWeek: "2026-W49",
    });
    expect(widgetReqs.some((u) => u.includes("child-b"))).toBe(false);

    const swiftSrc = readFileSync(
      resolve(
        MOBILE_ROOT,
        "ios/Taskero/Services/TaskeroBridgeDispatcher.swift",
      ),
      "utf8",
    );
    expect(swiftSrc).toContain('"lastError": aiState.diagnosticErrorValue');
  });
});
