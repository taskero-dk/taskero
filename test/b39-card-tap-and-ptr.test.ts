import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h, options, render } from "preact";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import * as Ptr from "../src/components/PullToRefreshBanner.tsx";

const noop = () => undefined;
const flush = () => new Promise<void>((r) => setTimeout(r, 15));
class N {
  nodeType: number;
  onclick = null;
  style = {};
  parentNode: N | null = null;
  childNodes: N[] = [];
  attrs: Record<string, string> = {};
  on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(
    public tagName?: string,
    public data?: string,
  ) {
    this.nodeType = tagName ? 1 : 3;
  }
  get nextSibling(): N | null {
    const s = this.parentNode?.childNodes;
    return s?.[s.indexOf(this) + 1] ?? null;
  }
  setAttribute = (k: string, v: string) => {
    this.attrs[k] = v;
  };
  removeAttribute = (k: string) => {
    delete this.attrs[k];
  };
  removeEventListener = noop;
  insertBefore = (c: N, r?: N | null) => {
    c.parentNode?.removeChild(c);
    c.parentNode = this;
    this.childNodes.splice(
      r ? this.childNodes.indexOf(r) : this.childNodes.length,
      0,
      c,
    );
    return c;
  };
  removeChild = (c: N) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
    return c;
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f];
  };
}

const txt = (n: N): string => n.data ?? n.childNodes.map(txt).join("");
const btns = (n: N): N[] => [
  ...(n.tagName === "BUTTON" ? [n] : []),
  ...n.childNodes.flatMap(btns),
];
const nested = (r: N) =>
  btns(r).some((b) => b.childNodes.some((c) => btns(c).length > 0));

let offDom: (() => Promise<void>) | null = null;
function setupDom() {
  const g = globalThis as Record<string, unknown>;
  const { document: d, window: w } = g;
  const r = options.requestAnimationFrame;
  const ls: Record<string, Array<(e: unknown) => void>> = {};
  const opts: Record<string, unknown> = {};
  const ts = (xy: number[][]) =>
    xy.map(([clientX, clientY]) => ({ clientX, clientY }));
  const win = {
    scrollY: 0,
    opts,
    addEventListener: (t: string, f: (e: unknown) => void, o?: unknown) => {
      ls[t] = [...(ls[t] ?? []), f];
      opts[t] = o;
    },
    removeEventListener: (t: string, f: (e: unknown) => void) => {
      ls[t] = (ls[t] ?? []).filter((x) => x !== f);
    },
    touch: (t: string, xy: number[][], tgt: unknown = new N("DIV")) => {
      for (const fn of ls[t] ?? [])
        fn({ type: t, touches: ts(xy), target: tgt });
    },
  };
  const mk = (t: string) => new N(t.toUpperCase());
  g.document = {
    createElement: mk,
    createElementNS: (_: string, t: string) => mk(t),
    createTextNode: (s: string) => new N(undefined, s),
    scrollingElement: { scrollTop: 0 },
  };
  g.window = win;
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const root = new N("DIV");
  const el = root as unknown as Element;
  const put = async (v: Parameters<typeof render>[0]) => {
    render(v, el);
    await flush();
  };
  offDom = async () => {
    render(null, el);
    await flush();
    Object.assign(g, { document: d, window: w });
    options.requestAnimationFrame = r;
    offDom = null;
  };
  return { root, win, put };
}

const DEMO0 = buildDemoState("2026-12-01").actions[0];
if (!DEMO0) throw new Error("Missing demo action");
const ACT = {
  ...DEMO0,
  title: "Idrætstøj",
  timePlace: "Salen 08:15",
  quote: "Husk idrætstøj.",
  mobilePayBox: "1234AB",
  smsRsvpHref: "sms:12345678",
  rsvpPhone: "12345678",
  url: "https://aula.dk/1",
};
describe("Build 39 ActionCard whole-content tap & PullToRefreshBanner", () => {
  afterEach(() => offDom?.());
  it("handles card content/quote taps, quote fallback, zero nested buttons, and sibling isolation", async () => {
    const { root, put } = setupDom();
    const v = vi.fn;
    const [chk, mp, url, src, rep, qf] = [v(), v(), v(), v(), v(), v()];
    const tap = async (t: string) => {
      const b = btns(root).find(
        (x) => txt(x).includes(t) || x.attrs["aria-label"] === t,
      );
      b?.on.click?.[0]?.call(b, { type: "click", target: b });
      await flush();
    };
    const base = {
      action: ACT,
      copiedBox: null,
      onCheck: chk,
      onCopyMobilePay: mp,
      onOpenUrl: url,
    };
    const full = { ...base, onOpenSource: src, onReport: rep, onQuickFlag: qf };
    await put(h(ActionCard, full));
    await tap(ACT.title);
    expect([nested(root), src.mock.calls]).toEqual([false, [[ACT]]]);
    expect(txt(root)).not.toContain("Vis ordret kildecitat");
    await tap("Flere handlinger");
    await tap("Vis ordret kildecitat");
    expect([nested(root), src.mock.calls.length]).toEqual([false, 1]);
    await tap("Vis hele kildebeskeden");
    expect(src).toHaveBeenCalledTimes(2);
    await tap(`“${ACT.quote}”`);
    expect(src).toHaveBeenCalledTimes(3);
    const sibs =
      "Udført|MobilePay|1-klik SMS SU|Åbn link|Støj|Forkert barn|Forkert dato|Rapportér";
    for (const lbl of sibs.split("|")) await tap(lbl);
    expect(chk).toHaveBeenCalledWith(ACT.id);
    expect(mp).toHaveBeenCalledWith("1234AB");
    expect(qf).toHaveBeenCalledWith(ACT, "noise");
    const [urls, reasons] = [
      url.mock.calls.flat().join(),
      rep.mock.calls.map((c) => c[1] ?? "-").join(),
    ];
    expect([urls, reasons]).toEqual([
      "sms:12345678,https://aula.dk/1",
      "wrong_child,wrong_date,-",
    ]);
    await put(null);
    await put(h(ActionCard, base));
    await tap(ACT.title);
    expect(txt(root)).toContain(`“${ACT.quote}”`);
    expect(txt(root)).not.toContain("Vis hele kildebeskeden");
    await tap(ACT.title);
    expect(txt(root)).not.toContain(`“${ACT.quote}”`);
    const noQ = { ...base, action: { ...ACT, quote: "", timePlace: null } };
    await put(h(ActionCard, noQ));
    expect(btns(root).some((b) => txt(b).includes(ACT.title))).toBe(false);
  });
  it("validates PullToRefreshBanner helpers, touch thresholds, exclusions, and copy guard", async () => {
    expect([Ptr.PULL_TRIGGER_PX, Ptr.MAX_PULL_PX]).toEqual([56, 92]);
    const offs = [-10, 0, 125, 500].map(Ptr.computePullOffsetPx);
    expect(offs).toEqual([0, 0, 56, 92]);
    const dEl = {
      getAttribute: (k: string) => (k === "role" ? "dialog" : null),
    };
    const inDlg = { parentElement: dEl } as unknown as EventTarget;
    const noPtr = { getAttribute: () => "" } as unknown as EventTarget;
    const inputEl = { tagName: "INPUT" } as unknown as EventTarget;
    const ok = { enabled: true, syncing: false, touchCount: 1, scrollY: 0 };
    expect(Ptr.shouldStartPullGesture({ ...ok, scrollY: 2 })).toBe(true);
    const b1 = [{ enabled: false }, { syncing: true }, { touchCount: 2 }];
    const b2 = [{ scrollY: 3 }, { scrollingElementScrollTop: 5 }];
    const b3 = [{ target: inDlg }, { target: inputEl }, { target: noPtr }];
    for (const ov of [...b1, ...b2, ...b3])
      expect(Ptr.shouldStartPullGesture({ ...ok, ...ov })).toBe(false);
    const { root, win, put } = setupDom();
    const onRefresh = vi.fn();
    const ptr = { enabled: true, syncing: false, onRefresh };
    await put(h(Ptr.PullToRefreshBanner, ptr));
    expect(Object.values(win.opts)).toEqual(Array(4).fill({ passive: true }));
    const pull = async (y: number, x = 50, t?: unknown, end = "touchend") => {
      win.touch("touchstart", [[50, 100]], t);
      win.touch("touchmove", [[x, y]], t);
      await flush();
      const res = txt(root);
      win.touch(end, [], t);
      await flush();
      return res;
    };
    expect(await pull(190)).toContain("Træk ned for at opdatere…");
    expect(onRefresh).not.toHaveBeenCalled();
    expect(await pull(240)).toContain("Slip for at opdatere Aula");
    expect([onRefresh.mock.calls.length, txt(root)]).toEqual([1, ""]);
    expect(await pull(130, 160)).toBe("");
    for (const tgt of [inDlg, inputEl]) await pull(260, 50, tgt);
    await pull(260, 50, undefined, "touchcancel");
    win.scrollY = 12;
    expect(await pull(260)).toBe("");
    expect(onRefresh).toHaveBeenCalledTimes(1);
    const ban =
      /rolig|hjælp os forbedre|\bassistent|\bstøtter Aula\b|hvis du stadig driller/i;
    const rd = (f: string) =>
      readFileSync(
        resolve(import.meta.dirname, `../src/components/${f}.tsx`),
        "utf8",
      );
    expect(rd("ActionCard") + rd("PullToRefreshBanner")).not.toMatch(ban);
  });
});
