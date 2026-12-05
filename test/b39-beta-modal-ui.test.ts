import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import type { TaskeroAccountState } from "../src/types.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const TODAY = "2026-11-30";
const DEMO = buildDemoState(TODAY);
const noop = () => undefined;

class DomNode {
  nodeType: number;
  value = "";
  checked = false;
  onclick = null;
  oninput = null;
  onchange = null;
  style: Record<string, string> = {};
  parentNode: DomNode | null = null;
  childNodes: DomNode[] = [];
  on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(
    public tagName?: string,
    public data?: string,
  ) {
    this.nodeType = tagName === "#text" ? 3 : 1;
  }
  get nextSibling(): DomNode | null {
    const s = this.parentNode?.childNodes;
    return s ? (s[s.indexOf(this) + 1] ?? null) : null;
  }
  setAttribute = noop;
  removeAttribute = noop;
  insertBefore = (c: DomNode, r?: DomNode | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    const i = r ? this.childNodes.indexOf(r) : -1;
    this.childNodes.splice(i >= 0 ? i : this.childNodes.length, 0, c);
    return c;
  };
  removeChild = (c: DomNode) => {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    c.parentNode = null;
    return c;
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f];
  };
  removeEventListener = noop;
  dispatch = (t: string) => {
    for (const f of this.on[t] ?? []) {
      f.call(this, { type: t, target: this, currentTarget: this });
    }
  };
  txt = (): string =>
    this.nodeType === 3
      ? (this.data ?? "")
      : this.childNodes.map((c) => c.txt()).join("");
  find = (p: (x: DomNode) => boolean): DomNode[] => [
    ...(p(this) ? [this] : []),
    ...this.childNodes.flatMap((c) => c.find(p)),
  ];
}

describe("Build 39 BetaSnapshotPromptModal interaction & PrivacyAndEngineTab card", () => {
  it("submits optional comment via 1-tap CTA and transitions to success state", async () => {
    const g = globalThis as Record<string, unknown>;
    const prev = {
      d: g.document,
      w: g.window,
      r: options.requestAnimationFrame,
    };
    g.document = {
      createElement: (t: string) => new DomNode(t.toUpperCase()),
      createElementNS: (_: string, t: string) => new DomNode(t.toUpperCase()),
      createTextNode: (d: string) => new DomNode("#text", d),
    };
    g.window = { addEventListener: noop, removeEventListener: noop };
    options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
    const flush = () => new Promise((r) => setTimeout(r, 15));
    const root = new DomNode("DIV");
    const spy = vi.fn(async () => ({ ok: true, reportId: "rep-b39-1" }));
    try {
      render(
        h(BetaSnapshotPromptModal, {
          open: true,
          onClose: noop,
          onSendSnapshot: spy,
        }),
        root as unknown as Element,
      );
      await flush();
      const [noteInput, ...checks] = root.find((x) => x.tagName === "INPUT");
      expect(checks).toHaveLength(0);
      expect(root.txt()).toContain("Anonymisering er altid slået til:");
      if (noteInput) {
        noteInput.value = "Manglende Skovbunden";
        noteInput.dispatch("input");
      }
      await flush();
      root
        .find(
          (x) =>
            x.tagName === "BUTTON" && x.txt().includes("Send beta-snapshot nu"),
        )[0]
        ?.dispatch("click");
      await flush();
      expect(spy).toHaveBeenCalledWith(true, true, "Manglende Skovbunden");
      expect(root.txt()).toContain("Sendt ✓");
    } finally {
      render(null, root as unknown as Element);
      await flush();
      g.document = prev.d;
      g.window = prev.w;
      options.requestAnimationFrame = prev.r;
    }
  });

  it("renders non-collapsed Beta-feedback card for Beta Founders and hides it for Skole-pioner", () => {
    const { bridge } = createFakeAulaBridge();
    const baseAcct = {
      email: "b@taskero.dk",
      active: true,
      expiresAt: "2027-07-31",
      isBetaFounder: true,
      schoolPioneer: null,
    } as unknown as TaskeroAccountState;
    const pioneerAcct = {
      ...baseAcct,
      schoolPioneer: {
        schoolCode: "101003",
        schoolName: "Nyboder Skole",
        compliance: "on_track",
        expiresAt: "2027-07-31",
        nextFeedbackDueAt: "2026-12-04",
        fullFeedbackCount: 0,
      },
    } as unknown as TaskeroAccountState;
    const renderTab = (account: TaskeroAccountState | null) =>
      renderToString(
        h(PrivacyAndEngineTab, {
          bridge,
          account,
          isEntitled: Boolean(account),
          mode: "live",
          session: DEMO.session,
          childrenCount: 2,
          diagnostics: DEMO.diagnostics,
          onOpenBetaSnapshotPrompt: noop,
          onSendWeeklyPioneerFeedback: async () => ({ ok: true }),
        } as unknown as Parameters<typeof PrivacyAndEngineTab>[0]),
      );
    expect(renderTab(baseAcct)).toContain("Beta-feedback · 1 tryk");
    expect(renderTab(pioneerAcct)).not.toContain("Beta-feedback · 1 tryk");
    expect(renderTab(pioneerAcct)).toContain("Skole-pioner · Nyboder Skole");
  });
});
