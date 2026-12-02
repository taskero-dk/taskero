import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import {
  buildClearedCacheState,
  executeClearCacheAndReload,
} from "../src/aula/clear-cache-helper.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { ClearCacheButtonAndModal } from "../src/components/ClearCacheButtonAndModal.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-29";

type StubNode = {
  nodeType: number;
  tagName?: string;
  data?: string;
  className?: string;
  type?: string;
  checked?: boolean;
  disabled?: boolean;
  onclick?: null;
  onchange?: null;
  childNodes: StubNode[];
  props: Record<string, unknown>;
  listeners: Record<string, Array<(e: unknown) => void>>;
  setAttribute: (k: string, v: string) => void;
  removeAttribute: (k: string) => void;
  insertBefore: (n: StubNode, ref?: StubNode | null) => StubNode;
  removeChild: (n: StubNode) => StubNode;
  addEventListener: (t: string, fn: (e: unknown) => void) => void;
  removeEventListener: (t: string, fn: (e: unknown) => void) => void;
  text: () => string;
  findAll: (pred: (n: StubNode) => boolean) => StubNode[];
};

function createStubDom() {
  const mkNode = (tag?: string, nodeType = 1, data = ""): StubNode => {
    const node: StubNode = {
      nodeType,
      ...(tag ? { tagName: tag.toUpperCase() } : {}),
      ...(data ? { data } : {}),
      checked: false,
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
        const idx = ref ? this.childNodes.indexOf(ref) : -1;
        if (idx >= 0) this.childNodes.splice(idx, 0, n);
        else this.childNodes.push(n);
        return n;
      },
      removeChild(n) {
        const idx = this.childNodes.indexOf(n);
        if (idx >= 0) this.childNodes.splice(idx, 1);
        return n;
      },
      addEventListener(t, fn) {
        this.listeners[t] = [...(this.listeners[t] ?? []), fn];
      },
      removeEventListener(t, fn) {
        this.listeners[t] = (this.listeners[t] ?? []).filter((f) => f !== fn);
      },
      text() {
        return nodeType === 3
          ? (this.data ?? "")
          : this.childNodes.map((c) => c.text()).join("");
      },
      findAll(pred) {
        return [
          ...(pred(this) ? [this] : []),
          ...this.childNodes.flatMap((c) => c.findAll(pred)),
        ];
      },
    };
    return node;
  };
  return {
    root: mkNode("div"),
    doc: {
      createElement: (tag: string) => mkNode(tag, 1),
      createElementNS: (_ns: string, tag: string) => mkNode(tag, 1),
      createTextNode: (d: string) => mkNode(undefined, 3, d),
    },
  };
}

describe("Build 35 Deliverable 6: Ryd cache & genindlæs", () => {
  it("clears caches/feeds/checkmarks while preserving session, children, presence, SFO history, noise profile, and toggling manualActions", () => {
    const base = buildDemoState(TODAY);
    const liveState = {
      ...base,
      mode: "live" as const,
      session: {
        connected: true,
        authMode: "oauth" as const,
        expiresAt: Date.now() + 60_000,
        lastApiVersion: 26,
      },
      checkedActionIds: [base.actions[0]?.id ?? "a1"],
      notifiedActionKeys: ["2026-11-30|a1"],
      chunkActionCache: { k1: base.actions },
      attachmentTextCache: { "att-1": "cached ocr" },
      birthdayCache: { c1: { fetchedAt: 1, items: base.birthdays } },
      actionSourceMap: { a1: "th:t1" },
      noiseProfile: {
        dismissedIds: ["n1"],
        flagEvents: [],
        learnedRules: [
          {
            id: "r1",
            label: "Test",
            stems: ["test"],
            source: "any" as const,
            createdAt: TODAY,
            lastMatchedAt: TODAY,
            matchCount: 2,
          },
        ],
      },
      diagnostics: {
        ...base.diagnostics,
        cacheHits: 7,
        cacheMisses: 2,
        lastError: "Old err",
      },
    };

    const keptManual = buildClearedCacheState(liveState, false, TODAY);
    expect(keptManual.chunkActionCache).toEqual({});
    expect(keptManual.attachmentTextCache).toEqual({});
    expect(keptManual.birthdayCache).toEqual({});
    expect(keptManual.checkedActionIds).toEqual([]);
    expect(keptManual.notifiedActionKeys).toEqual([]);
    expect(keptManual.threads).toEqual([]);
    expect(keptManual.posts).toEqual([]);
    expect(keptManual.ugeplaner).toEqual([]);
    expect(keptManual.lessons).toEqual([]);
    expect(keptManual.meetings).toEqual([]);
    expect(keptManual.birthdays).toEqual([]);
    expect(keptManual.lunchMenus).toEqual([]);
    expect(keptManual.actionSourceMap).toEqual({});
    expect(keptManual.diagnostics.cacheHits).toBe(0);
    expect(keptManual.diagnostics.cacheMisses).toBe(0);
    expect(keptManual.diagnostics.lastError).toBeNull();
    expect(keptManual.manualActions).toEqual(liveState.manualActions);
    expect(keptManual.actions).toEqual(liveState.manualActions);

    expect(keptManual.mode).toBe("live");
    expect(keptManual.session.connected).toBe(true);
    expect(keptManual.children).toEqual(liveState.children);
    expect(keptManual.presence).toEqual(liveState.presence);
    expect(keptManual.sfoHistory).toEqual(liveState.sfoHistory);
    expect(keptManual.noiseProfile).toEqual(liveState.noiseProfile);
    expect(keptManual.selectedCalendarId).toBe(liveState.selectedCalendarId);

    const clearedManual = buildClearedCacheState(liveState, true, TODAY);
    expect(clearedManual.manualActions).toEqual([]);
    expect(clearedManual.actions).toEqual([]);
  });

  it("drains native checked IDs, persists cleared state, updates widget, and syncs live connected session", async () => {
    const { bridge, widgetPayloads } = createFakeAulaBridge();
    const persisted: string[] = [];
    const consumedCalls: number[] = [];
    const customBridge = {
      ...bridge,
      consumeNativeCheckedIds: async () => {
        consumedCalls.push(1);
        return ["stale-checked-id"];
      },
      writeNativeAppState: async (json: string) => {
        persisted.push(json);
      },
    };
    const base = buildDemoState(TODAY);
    let applied = base;
    let reloadCount = 0;

    await executeClearCacheAndReload({
      bridge: customBridge,
      prevState: {
        ...base,
        mode: "live",
        session: { ...base.session, connected: true },
        checkedActionIds: ["stale-checked-id"],
      },
      clearManualSlips: false,
      todayIso: TODAY,
      applyState: (next) => {
        applied = next;
      },
      onReloadSync: async () => {
        reloadCount += 1;
      },
    });

    expect(consumedCalls).toHaveLength(1);
    expect(persisted).toHaveLength(1);
    expect(widgetPayloads.length).toBeGreaterThanOrEqual(1);
    expect(applied.checkedActionIds).toEqual([]);
    expect(reloadCount).toBe(1);

    await executeClearCacheAndReload({
      bridge: customBridge,
      prevState: { ...base, mode: "demo" },
      clearManualSlips: true,
      todayIso: TODAY,
      applyState: (next) => {
        applied = next;
      },
      onReloadSync: async () => {
        reloadCount += 1;
      },
    });
    expect(reloadCount).toBe(1);
    expect(applied.manualActions).toEqual([]);
  });

  it("renders button under Diagnose, confirmation modal, slip toggle, and avoids banned copy", async () => {
    const { bridge } = createFakeAulaBridge();
    const base = buildDemoState(TODAY);
    const tabHtml = renderToString(
      h(PrivacyAndEngineTab, {
        bridge,
        account: null,
        isEntitled: false,
        mode: "demo",
        session: base.session,
        needsReauth: false,
        childrenCount: 2,
        syncing: false,
        diagnostics: base.diagnostics,
        manualSlipsCount: 2,
        onClearCacheAndReload: vi.fn(async () => undefined),
        onRefreshAccount: vi.fn(async () => undefined),
        onLogoutAccount: vi.fn(async () => undefined),
        onOpenAccountGate: vi.fn(),
        onLoginMitId: vi.fn(async () => undefined),
        onSyncNow: vi.fn(),
        onLogout: vi.fn(async () => undefined),
        onSwitchToDemo: vi.fn(),
        onWipeLocalData: vi.fn(async () => undefined),
        onRemoveNoiseRule: vi.fn(),
        onResetNoiseFilter: vi.fn(),
      }),
    );
    expect(tabHtml).toContain("Diagnose, Beta &amp; Data");
    expect(tabHtml).not.toContain("06 ·");
    expect(tabHtml).toContain("Ryd cache &amp; genindlæs");

    const modalHtmlWithSlips = renderToString(
      h(ClearCacheButtonAndModal, {
        manualSlipsCount: 3,
        defaultOpen: true,
        onClearCacheAndReload: vi.fn(async () => undefined),
      }),
    );
    for (const expected of [
      "Ryd cache og genindlæs alt?",
      "Komplet genindlæsning af ugeplaner, beskeder og bilag på den nyeste motor (nul cache-genbrug)",
      "Dine markeringer (Pakket, Set og Udført) nulstilles",
      "Dit MitID/Aula-login, din Taskero-konto og hentede AI-modeller bevares",
      "Ryd også manuelt indscannede sedler/fotos (3)",
      "Annullér",
      "Ryd cache &amp; genindlæs nu",
    ]) {
      expect(modalHtmlWithSlips).toContain(expected);
    }

    const modalHtmlNoSlips = renderToString(
      h(ClearCacheButtonAndModal, {
        manualSlipsCount: 0,
        defaultOpen: true,
        onClearCacheAndReload: vi.fn(async () => undefined),
      }),
    );
    expect(modalHtmlNoSlips).not.toContain("manuelt indscannede sedler");

    const src = readFileSync(
      join(MOBILE_ROOT, "src/components/ClearCacheButtonAndModal.tsx"),
      "utf8",
    );
    for (const banned of [
      /rolig/i,
      /hvis du stadig driller/i,
      /\bstøtter Aula\b/,
      /hjælp os forbedre/i,
      /aula[\s-]*assistent/i,
      /andre\s+aula-løsninger/i,
    ]) {
      expect(src).not.toMatch(banned);
    }

    const { root, doc } = createStubDom();
    const g = globalThis as Record<string, unknown>;
    const prevDoc = g.document;
    const prevRaf = options.requestAnimationFrame;
    g.document = doc;
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    const onClear = vi.fn(async (_clearManualSlips: boolean) => undefined);
    try {
      render(
        h(ClearCacheButtonAndModal, {
          manualSlipsCount: 2,
          onClearCacheAndReload: onClear,
        }),
        root as unknown as Element,
      );
      await flush();

      const triggerBtn = root.findAll(
        (n) => n.tagName === "BUTTON" && n.text().includes("Ryd cache"),
      )[0];
      triggerBtn?.listeners.click?.[0]?.call(triggerBtn, { type: "click" });
      await flush();
      expect(root.text()).toContain("Ryd cache og genindlæs alt?");

      const checkbox = root.findAll((n) => n.tagName === "INPUT")[0];
      expect(checkbox?.checked).toBe(false);
      if (checkbox) {
        checkbox.checked = true;
        checkbox.listeners.change?.[0]?.call(checkbox, {
          type: "change",
          currentTarget: checkbox,
          target: checkbox,
        });
      }
      await flush();

      const confirmBtn = root.findAll(
        (n) =>
          n.tagName === "BUTTON" &&
          n.text().includes("Ryd cache & genindlæs nu"),
      )[0];
      confirmBtn?.listeners.click?.[0]?.call(confirmBtn, { type: "click" });
      await flush();
      expect(onClear).toHaveBeenCalledWith(true);

      const helperSrc = readFileSync(
        join(MOBILE_ROOT, "src/aula/clear-cache-helper.ts"),
        "utf8",
      );
      expect(helperSrc.split("\n").length).toBeLessThan(90);
      expect(src.split("\n").length).toBeLessThan(175);
      const dummy: ExtractedAction[] = [];
      expect(dummy).toHaveLength(0);
    } finally {
      render(null, root as unknown as Element);
      await flush();
      g.document = prevDoc;
      options.requestAnimationFrame = prevRaf;
    }
  });
});
