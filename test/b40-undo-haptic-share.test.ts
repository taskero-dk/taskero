import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  formatActionShareText,
  shareActionWithParent,
} from "../src/aula/share-summary.ts";
import { resolveActionSource } from "../src/aula/source-message-lookup.ts";
import {
  computeSwipeOffsetPx,
  shouldCompleteSwipeRight,
} from "../src/components/ActionCard.tsx";
import { UNDO_TOAST_DURATION_MS } from "../src/components/CompletionUndoToast.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { SourceMessageModal } from "../src/components/SourceMessageModal.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const noop = () => undefined;
const BAN =
  /rolig|assistent|støtter Aula|hjælp os forbedre|hvis du stadig driller|træne/i;
class N {
  nodeType = 1;
  data?: string;
  parentNode: N | null = null;
  childNodes: N[] = [];
  props: Record<string, string> = {};
  style: Record<string, string> = {};
  on: Record<string, Array<(e: unknown) => void>> = {};
  onclick = null;
  ontouchstart = null;
  ontouchmove = null;
  ontouchend = null;
  constructor(public tagName?: string) {}
  setAttribute = (k: string, v: string) =>
    Object.assign(this.props, { [k]: v });
  removeAttribute = noop;
  removeEventListener = noop;
  insertBefore = (c: N, r?: N | null) => {
    c.parentNode = this;
    const s = this.childNodes;
    s.splice(r ? s.indexOf(r) : s.length, 0, c);
  };
  removeChild = (c: N) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f.bind(this)];
  };
}
const txt = (n: N): string => n.data ?? n.childNodes.map(txt).join("");
const find = (n: N, p: (x: N) => boolean): N[] => [
  ...(p(n) ? [n] : []),
  ...n.childNodes.flatMap((c) => find(c, p)),
];
const flush = () =>
  new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));
const put = async (r: N, v: Parameters<typeof render>[0]) => {
  render(v, r as unknown as Element);
  await flush();
};
const tap = async (r: N, l: string) => {
  find(
    r,
    (x) =>
      x.tagName === "BUTTON" &&
      `${txt(x)}${x.props["aria-label"] ?? ""}`.includes(l),
  )[0]?.on.click?.[0]?.({ type: "click" });
  await flush();
};
const touch = (c: N | undefined, ev: string, x: number, y: number) => {
  const pt = [{ clientX: x, clientY: y }];
  c?.on?.[ev]?.[0]?.({ type: ev, touches: pt, changedTouches: pt });
};
const DEMO = buildDemoState("2026-11-30");
const D0 = DEMO.actions[0] as ExtractedAction;
const PAY = {
  ...(DEMO.actions.find((a) => a.type === "betaling") as ExtractedAction),
  date: "2026-12-03",
  deadline: "2026-12-01",
  amountDkk: 75,
};

describe("Build 40 QoL: 4s undo toast, haptic, swipe-right & 1-tap share", () => {
  it("handles swipe-right, 10ms haptic, 4s undo toast, 1-tap share & file caps", async () => {
    const raf0 = options.requestAnimationFrame;
    const vibrate = vi.fn();
    const share = vi.fn(
      async (_: { title: string; text: string }) => undefined,
    );
    const writeText = vi.fn(async (_: string) => undefined);
    const nav: Record<string, unknown> = { vibrate };
    nav.share = share;
    nav.clipboard = { writeText };
    const r = new N("DIV");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.stubGlobal("navigator", nav);
    vi.stubGlobal("window", {
      addEventListener: noop,
      removeEventListener: noop,
    });
    vi.stubGlobal("document", {
      createElement: (t: string) => new N(t.toUpperCase()),
      createElementNS: (_: string, t: string) => new N(t.toUpperCase()),
      createTextNode: (data: string) => ({ nodeType: 3, data, childNodes: [] }),
    });
    options.requestAnimationFrame = queueMicrotask;
    try {
      expect(shouldCompleteSwipeRight(75, 0)).toBe(false);
      expect(shouldCompleteSwipeRight(76, 26)).toBe(true);
      expect(shouldCompleteSwipeRight(90, 27)).toBe(false);
      expect(computeSwipeOffsetPx(200)).toBe(64);

      let checked: string[] = [];
      const onToggle = vi.fn((id: string) => {
        checked = checked.includes(id) ? [] : [id];
        void paint();
      });
      const paint = (acts = [D0, PAY]) =>
        put(
          r,
          h(OverblikTab, {
            todayIso: "2026-11-30",
            now: "2026-11-30T19:00:00+01:00",
            actions: acts,
            checkedIds: checked,
            presence: [],
            lunchMenus: [],
            selectedChild: "ALL",
            showTomorrow: true,
            copiedBox: null,
            onToggleChecked: onToggle,
            onCopyMobilePay: noop,
            onOpenUrl: noop,
            onOpenIntake: noop,
          }),
        );
      await paint();
      const cards = find(r, (x) => Boolean(x.on?.touchstart));
      const d0Card = cards.find((c) => txt(c).includes("Pakket")) ?? cards[1];
      const payCard = cards.find((c) => txt(c).includes("Udført")) ?? cards[0];
      const sw = (mx: number, my: number, ex: number, ey: number) => {
        touch(payCard, "touchstart", 50, 100);
        touch(payCard, "touchmove", mx, my);
        touch(payCard, "touchend", ex, ey);
      };
      sw(55, 140, 140, 110);
      sw(10, 100, 5, 100);
      sw(52, 102, 52, 102);
      expect(onToggle).not.toHaveBeenCalled();
      touch(d0Card, "touchstart", 20, 100);
      touch(d0Card, "touchmove", 80, 105);
      await flush();
      expect(d0Card?.style.transform).toContain("translateX(");
      touch(d0Card, "touchend", 104, 112);
      await flush();
      expect([checked, vibrate.mock.calls]).toEqual([[D0.id], [[10]]]);
      const toast = find(r, (x) => x.props?.role === "status")[0];
      expect(toast?.props.class).toMatch(/bottom-\[84px\].*bg-brand/);
      expect(txt(r)).toContain("Pakket ✓");
      await tap(r, "Fortryd");
      expect(checked).toEqual([]);
      await tap(r, "Udført");
      expect(txt(r)).toContain("Udført ✓");
      await vi.advanceTimersByTimeAsync(UNDO_TOAST_DURATION_MS);
      expect(txt(r)).not.toContain("Udført ✓");
      await tap(r, "1 udført");
      await tap(r, "Indbetaling");
      expect([checked, vibrate.mock.calls.length]).toEqual([[], 2]);
      const out = formatActionShareText(PAY);
      expect(out).toMatch(/Frist: Tir 1\/12[\s\S]*1234AB \(75 kr\.\)/);
      const res = await shareActionWithParent(PAY);
      expect(res).toEqual({ ok: true, method: "share", text: out });
      expect(share.mock.calls[0]?.[0]?.text).toBe(out);
      nav.share = () => Promise.reject({ name: "AbortError" });
      const ab = await shareActionWithParent(PAY);
      expect(ab).toEqual({ ok: false, cancelled: true });
      expect(writeText).not.toHaveBeenCalled();
      nav.share = undefined;
      await paint([PAY]);
      await tap(r, "Flere handlinger");
      await tap(r, "Del med medforælder");
      expect(writeText).toHaveBeenCalledWith(out);
      expect(txt(r)).toContain("Kopieret til udklipsholder ✓");
      const source = resolveActionSource(DEMO, D0, "ALL");
      await put(
        r,
        h(SourceMessageModal, {
          source,
          bridge: createFakeAulaBridge().bridge,
          mode: "demo",
          sessionConnected: false,
          apiVersion: 25,
          onClose: noop,
          onJumpToAula: noop,
          onOpenUrl: noop,
        }),
      );
      await tap(r, "Del");
      expect(writeText.mock.calls.at(-1)?.[0]).toContain(source?.title);
      expect(txt(r)).toContain("Kopieret ✓");
      const CAPS =
        "components/CompletionUndoToast.tsx:150|aula/share-summary.ts:120|components/SourceMessageHeader.tsx:110|components/OverblikTab.tsx:395|components/SourceMessageModal.tsx:365|components/ActionCard.tsx:400|components/ActionCardMenu.tsx:400";
      for (const row of CAPS.split("|")) {
        const [rel, cap] = row.split(":");
        const src = readFileSync(
          resolve(import.meta.dirname, `../src/${rel}`),
          "utf8",
        );
        expect(src.split("\n").length, rel).toBeLessThan(Number(cap));
        expect(src, rel).not.toMatch(BAN);
      }
    } finally {
      vi.useRealTimers();
      await put(r, null);
      vi.unstubAllGlobals();
      options.requestAnimationFrame = raf0;
    }
  });
});
