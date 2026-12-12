import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION, APP_VERSION_CODE } from "../src/app-version.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import * as fbApi from "../src/auth/beta-feedback-api.ts";
import { BottomDockNav } from "../src/components/BottomDockNav.tsx";
import { PrivacyAndEngineTab } from "../src/components/PrivacyAndEngineTab.tsx";
import {
  formatSyncClockLabel,
  TopHeader,
} from "../src/components/TopHeader.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-30";
const DEMO = buildDemoState(TODAY);
const noop = () => undefined;
const flush = () => new Promise((r) => setTimeout(r, 15));
const SESS = { ...DEMO.session, connected: true };

class N {
  parentNode: N | null = null;
  childNodes: N[] = [];
  on: Record<string, Array<(e: unknown) => void>> = {};
  onclick = null;
  constructor(
    public nodeType = 1,
    public tagName?: string,
    public data?: string,
  ) {}
  setAttribute = noop;
  removeAttribute = noop;
  removeEventListener = noop;
  addEventListener = (t: string, f: (e: unknown) => void) =>
    (this.on[t] = [...(this.on[t] ?? []), f]);
  insertBefore = (c: N, r?: N | null) => {
    c.parentNode = this;
    const i = r ? this.childNodes.indexOf(r) : -1;
    this.childNodes.splice(i >= 0 ? i : 999, 0, c);
    return c;
  };
  removeChild = (c: N) => {
    const i = this.childNodes.indexOf(c);
    if (i >= 0) this.childNodes.splice(i, 1);
    return c;
  };
  txt = (): string => this.data ?? this.childNodes.map((c) => c.txt()).join("");
}

async function runDom(
  fn: (
    r: N,
    scroll: ReturnType<typeof vi.fn>,
    mount: (v: unknown) => Promise<void>,
    click: (l: string) => Promise<void>,
  ) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const prev = { w: g.window, d: g.document, r: options.requestAnimationFrame };
  const scroll = vi.fn();
  g.document = {
    createElement: (t: string) => new N(1, t.toUpperCase()),
    createElementNS: (_: string, t: string) => new N(1, t.toUpperCase()),
    createTextNode: (d: string) => new N(3, undefined, d),
  };
  g.window = {
    scrollTo: scroll,
    addEventListener: noop,
    removeEventListener: noop,
  };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const root = new N(1, "DIV");
  const mount = async (v: unknown) => {
    render(v as never, root as unknown as Element);
    await flush();
  };
  const click = async (lbl: string) => {
    const walk = (n: N): N[] => [n, ...n.childNodes.flatMap(walk)];
    const b = walk(root).find(
      (x) => x.tagName === "BUTTON" && x.txt().includes(lbl),
    );
    b?.on.click?.[0]?.call(b, { type: "click" });
    await flush();
  };
  try {
    await fn(root, scroll, mount, click);
  } finally {
    await mount(null);
    Object.assign(g, { window: prev.w, document: prev.d });
    options.requestAnimationFrame = prev.r;
  }
}

afterEach(() => vi.restoreAllMocks());

describe("Build 40 header, BottomDockNav & compact Settings", () => {
  it("bumps Build 60 versionCode and 0.3.20-beta & formats TopHeader", () => {
    const gr = readFileSync(
      resolve(ROOT, "android/app/build.gradle.kts"),
      "utf8",
    );
    expect(
      `${APP_VERSION}|${APP_VERSION_CODE}|${fbApi.APP_VERSION_CODE}|${gr.includes("versionCode = 60")}|${gr.includes('versionName = "0.3.20-beta"')}`,
    ).toBe("0.3.20-beta|60|60|true|true");

    vi.stubGlobal("navigator", { onLine: false });
    expect(formatSyncClockLabel("2026-11-30T14:25:00+01:00", TODAY)).toBe(
      "Offline · 14:25",
    );
    vi.unstubAllGlobals();
    const ts = (iso: string | null, on?: boolean) =>
      formatSyncClockLabel(iso, TODAY, on) ?? "null";
    const got = [
      ts("2026-11-30T14:25:00+01:00", true),
      ts("2026-11-29T16:40:00+01:00", true),
      ts("2026-11-27T08:05:00+01:00", true),
      ts("2026-11-30T14:25:00+01:00", false),
      ts(null, true),
    ].join("|");
    expect(got).toBe("14:25|i går 16:40|27/11 08:05|Offline · 14:25|null");

    const hdr = {
      mode: "live",
      session: SESS,
      lastSyncAt: "2026-11-29T16:40:00+01:00",
      childrenList: DEMO.children,
      selectedChild: "ALL",
      todayIso: TODAY,
    };
    const tStr = (t: string, on = true) =>
      renderToString(
        h(TopHeader, { ...hdr, activeTab: t, isOnline: on } as never),
      );
    for (const row of "overblik|1|i går 16:40,I dag|;aula|1|Uge 49|I dag;kalender|1|Emil|I dag,Uge 49;privatliv|0|Offline|Alle".split(
      ";",
    )) {
      const [t = "", on = "1", has = "", lacks = ""] = row.split("|");
      const s = tStr(t, on === "1");
      for (const x of has.split(",").filter(Boolean)) expect(s).toContain(x);
      for (const x of lacks.split(",").filter(Boolean))
        expect(s).not.toContain(x);
    }
  });

  it("extracts BottomDockNav, collapses Settings connected strip & enforces caps", async () => {
    const dStr = (hasSettingsAlert: boolean) =>
      renderToString(
        h(BottomDockNav, {
          activeTab: "overblik",
          hasSettingsAlert,
          onSelectTab: noop,
          onClearAulaFocus: noop,
        }),
      );
    expect(dStr(true)).toContain("h-1.5 w-1.5 rounded-full bg-clay");
    expect(dStr(false)).not.toContain("bg-clay");

    const { bridge } = createFakeAulaBridge();
    const props = {
      bridge,
      account: { email: "f@taskero.dk", active: true, expiresAt: "2027-07-31" },
      isEntitled: true,
      mode: "live",
      session: SESS,
      childrenCount: 2,
      diagnostics: DEMO.diagnostics,
      calendarPush: { bridge },
    };
    const html = renderToString(h(PrivacyAndEngineTab, props as never));
    const tok =
      "Aula &amp; konto forbundet ✓|Vis detaljer ▾|taskero-calendar-settings|Diagnose, Beta &amp; Data";
    for (const s of tok.split("|")) expect(html).toContain(s);
    expect(html).not.toContain("Log ud af Aula");
    expect(html).not.toContain("06 ·");

    await runDom(async (root, scroll, mount, click) => {
      const [clearSpy, tabSpy] = [vi.fn(), vi.fn()];
      const dp = {
        activeTab: "aula",
        onSelectTab: tabSpy,
        onClearAulaFocus: clearSpy,
      };
      await mount(h(BottomDockNav, dp as never));
      await click("Kalender");
      expect(scroll).toHaveBeenCalledTimes(0);
      expect(tabSpy).toHaveBeenCalledWith("kalender");
      await click("Aula");
      expect(clearSpy).toHaveBeenCalledTimes(2);
      expect(scroll).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });

      const setTab = (needsReauth = false) =>
        mount(h(PrivacyAndEngineTab, { ...props, needsReauth } as never));
      await setTab(false);
      await click("Vis detaljer");
      expect(root.txt()).toMatch(/Skjul detaljer ▴[\s\S]*Log ud af Aula/);
      await setTab(true);
      expect(root.txt()).not.toContain("Aula & konto forbundet ✓");
      expect(root.txt()).toContain("Aula-sessionen er udløbet");
    });

    const appSrc = readFileSync(resolve(ROOT, "src/App.tsx"), "utf8");
    expect(appSrc).toMatch(/activeTab=\{c\.tab\}[\s\S]*<BottomDockNav/);
    const bad =
      /rolig|\bassistent|\bstøtter Aula\b|hjælp os forbedre|hvis du stadig driller|\btræne\b/i;
    const caps =
      "src/components/BottomDockNav.tsx:100 test/b40-header-nav-settings.test.ts:220 src/components/PrivacyAndEngineTab.tsx:390 src/components/TopHeader.tsx:400 src/App.tsx:400";
    for (const s of caps.split(" ")) {
      const [rel = "", cap = "400"] = s.split(":");
      const txt = readFileSync(resolve(ROOT, rel), "utf8");
      expect(txt.split("\n").length, rel).toBeLessThan(Number(cap));
      if (rel.startsWith("src/")) expect(txt, rel).not.toMatch(bad);
    }
  });
});
