import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION, APP_VERSION_CODE } from "../src/app-version.ts";
import {
  normalizePresence,
  PRESENCE_LABELS,
} from "../src/aula/aula-presence-bday-parser.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { mergeSfoPresenceSnapshot } from "../src/aula/sfo-timeline.ts";
import { buildBenchmarkBundlePayload } from "../src/auth/benchmark-bundle.ts";
import * as fbApi from "../src/auth/beta-feedback-api.ts";
import {
  createBrowserFallbackBridge,
  nativeBridge,
  recordBetaFeedbackSubmittedSafe,
  type TaskeroBetaPromptBridge,
} from "../src/bridge/native-bridge.ts";
import { shouldShowBetaFounderCard } from "../src/components/BetaFounderPromptCard.tsx";
import { BetaSnapshotPromptModal } from "../src/components/BetaSnapshotPromptModal.tsx";
import { filterActivePresencePills } from "../src/components/OverblikHeroCard.tsx";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { AulaChild, TaskeroAccountState } from "../src/types.ts";
import {
  type BetaFeedbackPromptController,
  useBetaFeedbackPrompt,
} from "../src/useBetaFeedbackPrompt.ts";
import { useNoiseAndFeedback } from "../src/useNoiseAndFeedback.ts";
import { makeFeedbackCaptureBridge } from "./benchmark-test-helpers.ts";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-30";
const DEMO = buildDemoState(TODAY);
const EMIL = {
  ...(DEMO.children[0] as AulaChild),
  id: "c-emil",
  firstName: "Emil",
  name: "Emil Test",
};
const noop = () => undefined;
const acct = (over: Record<string, unknown> = {}) =>
  ({
    isBetaFounder: true,
    schoolPioneer: null,
    ...over,
  }) as unknown as TaskeroAccountState;

class N {
  nodeType = 1;
  childNodes: N[] = [];
  on: Record<string, Array<(e: unknown) => void>> = {};
  constructor(
    public tagName?: string,
    public data?: string,
  ) {}
  setAttribute = noop;
  removeAttribute = noop;
  insertBefore = (c: N, r?: N | null) => {
    this.childNodes.splice(
      r ? Math.max(0, this.childNodes.indexOf(r)) : this.childNodes.length,
      0,
      c,
    );
    return c;
  };
  removeChild = (c: N) => {
    this.childNodes.splice(this.childNodes.indexOf(c), 1);
    return c;
  };
  addEventListener = (t: string, f: (e: unknown) => void) =>
    (this.on[t] = [...(this.on[t] ?? []), f]);
  removeEventListener = noop;
  txt = (): string => this.data ?? this.childNodes.map((c) => c.txt()).join("");
  find = (p: (x: N) => boolean): N[] => [
    ...(p(this) ? [this] : []),
    ...this.childNodes.flatMap((c) => c.find(p)),
  ];
}

async function withDom(
  fn: (
    root: N,
    fire: (t: string, d?: Record<string, unknown>) => Promise<void>,
    flush: () => Promise<unknown>,
  ) => Promise<void>,
) {
  const g = globalThis as Record<string, unknown>;
  const prev = { w: g.window, d: g.document, r: options.requestAnimationFrame };
  const map = new Map<string, Set<(e: Event) => void>>();
  const on = (t: string, f: (e: Event) => void) =>
    (map.get(t) ?? map.set(t, new Set()).get(t))?.add(f);
  const off = (t: string, f: (e: Event) => void) => map.get(t)?.delete(f);
  g.document = {
    visibilityState: "visible" as DocumentVisibilityState,
    createElement: (t: string) => new N(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new N(t.toUpperCase()),
    createTextNode: (d: string) => ({ nodeType: 3, data: d }),
    addEventListener: on,
    removeEventListener: off,
  };
  g.window = { addEventListener: on, removeEventListener: off };
  options.requestAnimationFrame = (cb: () => void) => setTimeout(cb, 0);
  const flush = () => new Promise((r) => setTimeout(r, 15));
  const root = new N("DIV");
  try {
    await fn(
      root,
      async (t, detail) => {
        for (const cb of map.get(t) ?? []) cb({ detail } as unknown as Event);
        await flush();
      },
      flush,
    );
  } finally {
    render(null, root as unknown as Element);
    await flush();
    g.window = prev.w;
    g.document = prev.d;
    options.requestAnimationFrame = prev.r;
  }
}

afterEach(() => vi.restoreAllMocks());

describe("Build 39 SFO statusCode 6/7, benchmark note, beta prompt UI & version", () => {
  it("supports PRESENCE_LABELS[6]/[7], Emil statusCode 7 SFO timeline & active positive fallback", () => {
    expect(PRESENCE_LABELS[6]).toBe("Til undervisning");
    expect(PRESENCE_LABELS[7]).toBe("I SFO");
    const lbl = (raw: Record<string, unknown>) =>
      normalizePresence(raw, EMIL).statusLabel;
    expect(lbl({ status: 6 })).toBe("Til undervisning");

    const emil = normalizePresence(
      {
        status: 7,
        location: { name: "Skovbunden" },
        checkInTime: "07:51:00",
        checkOutTime: null,
      },
      EMIL,
    );
    expect([
      emil.statusCode,
      emil.statusLabel,
      emil.location,
      emil.checkInTime,
      emil.isPickedUp,
    ]).toEqual([7, "I SFO", "Skovbunden", "07:51", false]);

    const hist = mergeSfoPresenceSnapshot({}, [emil], TODAY, "14:05");
    expect(hist[EMIL.id]?.[TODAY]).toEqual([
      { time: "07:51", kind: "checkin", label: "Tjekket ind" },
      { time: "14:05", kind: "location", label: "Skovbunden" },
    ]);
    expect(filterActivePresencePills([emil], false)).toHaveLength(1);
    const sfoHtml = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [EMIL],
        presence: [emil],
        sfoHistory: hist,
        selectedChild: "ALL",
      }),
    );
    expect(sfoHtml).toContain("I SFO · Skovbunden");
    expect([
      lbl({ status: 11, checkInTime: "08:05:00" }),
      lbl({ status: 12, location: "Musikrummet" }),
      lbl({ status: 11 }),
      lbl({ status: 11, checkInTime: "08:05:00", checkOutTime: "15:10:00" }),
      lbl({ status: -1, checkInTime: "08:05:00" }),
      lbl({ status: 9 }),
      lbl({ status: 9, checkInTime: "08:05:00" }),
    ]).toEqual([
      "Til stede",
      "Til stede",
      "Ukendt",
      "Ukendt",
      "Ukendt",
      "Ikke mødt",
      "Ikke mødt",
    ]);
  });

  it("includes trimmed scrubbed note (<=240 chars) in bundle & resets native cooldown on ok", async () => {
    const noteOf = (anon: boolean, note: string) =>
      (
        buildBenchmarkBundlePayload(DEMO, TODAY, anon, { note }) as {
          itemData: { userNote?: string };
        }
      ).itemData.userNote;
    expect(
      noteOf(true, "  Manglende SFO-sted for Emil (ring 20304050)  "),
    ).toBe("Manglende SFO-sted for Barn A (ring [tlf])");
    expect(noteOf(false, `  ${"x".repeat(260)}  `)?.length).toBe(240);

    const { bridge: base } = createFakeAulaBridge();
    const sent: string[] = [];
    const recSpy = vi.fn(async () => true);
    let ctrl!: ReturnType<typeof useNoiseAndFeedback>;
    const mount = (b: TaskeroBetaPromptBridge) =>
      renderToString(
        h(() => {
          ctrl = useNoiseAndFeedback({
            bridge: b,
            state: DEMO,
            updateState: noop,
            accountToken: "tok-39",
            todayIso: TODAY,
            setBannerError: noop,
          });
          return null;
        }, null),
      );

    const okBridge: TaskeroBetaPromptBridge = {
      ...makeFeedbackCaptureBridge(base, sent),
      recordBetaFeedbackSubmitted: recSpy,
    };
    mount(okBridge);
    const r1 = await ctrl.handleSendBenchmarkBundle(
      true,
      true,
      "  Manglende SFO-sted  ",
    );
    const r2 = await ctrl.handleSendBenchmarkBundle(true, true);
    expect([r1.ok, r2.ok, recSpy.mock.calls.length]).toEqual([true, true, 2]);
    expect(sent[0]).toContain('"userNote":"Manglende SFO-sted"');
    expect(sent[1]).not.toContain('"userNote"');

    const badBridge: TaskeroBetaPromptBridge = {
      ...okBridge,
      recordBetaFeedbackSubmitted: () => Promise.reject(new Error("legacy")),
    };
    mount(badBridge);
    expect((await ctrl.handleSendBenchmarkBundle(true, true)).ok).toBe(true);
    expect(await recordBetaFeedbackSubmittedSafe(badBridge)).toBe(false);

    const failSpy = vi.fn(async () => true);
    mount({
      ...base,
      isAndroid: () => true,
      recordBetaFeedbackSubmitted: failSpy,
      aulaHttpRequest: async (req) =>
        req.url.endsWith("/api/beta-feedback")
          ? { status: 500, body: "{}" }
          : base.aulaHttpRequest(req),
    });
    expect((await ctrl.handleSendBenchmarkBundle(true, true)).ok).toBe(false);
    expect(failSpy).toHaveBeenCalledTimes(0);
  });

  it("wires native bridge methods and useBetaFeedbackPrompt mount, visibility & event triggers", async () => {
    const fb = createBrowserFallbackBridge();
    expect(await fb.consumePendingBetaFeedbackPrompt?.()).toBe(false);
    expect(await fb.recordBetaFeedbackSubmitted?.()).toBe(false);

    await withDom(async (root, fire, flush) => {
      const g = globalThis as Record<string, unknown>;
      const calls: string[] = [];
      (g.window as Record<string, unknown>).TaskeroNative = {
        platform: "android",
        callAsync: (id: string, m: string) => {
          calls.push(m);
          (
            g.window as { __taskeroResolve?: (c: string, p: string) => void }
          ).__taskeroResolve?.(id, JSON.stringify({ ok: true, result: true }));
        },
      };
      try {
        expect(
          await Promise.all([
            nativeBridge.consumePendingBetaFeedbackPrompt?.(),
            nativeBridge.recordBetaFeedbackSubmitted?.(),
          ]),
        ).toEqual([true, true]);
        expect(calls).toEqual([
          "consumePendingBetaFeedbackPrompt",
          "recordBetaFeedbackSubmitted",
        ]);
      } finally {
        delete (g.window as Record<string, unknown>).TaskeroNative;
      }

      const consume = vi
        .fn<() => Promise<boolean>>()
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true)
        .mockResolvedValue(false);
      let pc!: BetaFeedbackPromptController;
      render(
        h(() => {
          pc = useBetaFeedbackPrompt({
            bridge: { ...fb, consumePendingBetaFeedbackPrompt: consume },
            enabled: true,
          });
          return null;
        }, null),
        root as unknown as Element,
      );
      await flush();
      expect([consume.mock.calls.length, pc.open]).toEqual([1, false]);
      await fire("visibilitychange");
      expect([consume.mock.calls.length, pc.open]).toEqual([2, true]);
      pc.closePrompt();
      await flush();
      await fire("taskero:native-event", { type: "unrelated" });
      expect(pc.open).toBe(false);
      await fire("taskero:native-event", { type: "open_beta_feedback_prompt" });
      expect(pc.open).toBe(true);
    });
  });

  it("renders BetaSnapshotPromptModal Danish 1-tap copy & gates BetaFounderPromptCard", () => {
    const modalHtml = renderToString(
      h(BetaSnapshotPromptModal, {
        open: true,
        onClose: noop,
        onSendSnapshot: async () => ({ ok: true, reportId: "rep-1" }),
      }),
    );
    for (const s of "Beta-feedback · 1 tryk|Anonymisering er altid slået til:|private notater udelades altid|Valgfri kort kommentar (f.eks. manglende komme/gå-sted)|Send beta-snapshot nu|Ikke nu".split(
      "|",
    )) {
      expect(modalHtml).toContain(s);
    }
    expect(modalHtml.match(/type="checkbox"/g)).toBeNull();

    const betaAcct = acct();
    const pioneerAcct = acct({
      schoolPioneer: { schoolCode: "101003", schoolName: "Nyboder Skole" },
    });
    expect([
      shouldShowBetaFounderCard(betaAcct),
      shouldShowBetaFounderCard(pioneerAcct),
      shouldShowBetaFounderCard(acct({ isBetaFounder: false })),
    ]).toEqual([true, false, false]);
  });

  it("enforces APP_VERSION_CODE === 52, line limits & zero banned Danish copy", () => {
    expect([
      APP_VERSION,
      APP_VERSION_CODE,
      fbApi.APP_VERSION,
      fbApi.APP_VERSION_CODE,
    ]).toEqual(["0.3.14-beta", 52, "0.3.14-beta", 52]);
    const banned =
      /rolig|hjælp os forbedre|\bassistent|\bstøtter Aula\b|hvis du stadig driller/i;
    const files =
      "src/app-version.ts src/auth/beta-feedback-api.ts src/auth/benchmark-bundle.ts src/aula/aula-presence-bday-parser.ts src/bridge/native-bridge.ts src/useNoiseAndFeedback.ts src/useBetaFeedbackPrompt.ts src/components/BetaSnapshotPromptModal.tsx src/components/BetaFounderPromptCard.tsx src/components/PrivacyAndEngineTab.tsx src/components/AppModalsHost.tsx src/App.tsx test/b39-sfo-and-beta-push.test.ts".split(
        " ",
      );
    for (const rel of files) {
      const cap = rel.endsWith("BetaSnapshotPromptModal.tsx")
        ? 170
        : rel.endsWith("useBetaFeedbackPrompt.ts")
          ? 90
          : rel.endsWith("PrivacyAndEngineTab.tsx")
            ? 390
            : 400;
      const content = readFileSync(resolve(ROOT, rel), "utf8");
      expect(content.split("\n").length, rel).toBeLessThan(cap);
      if (rel.startsWith("src/")) expect(content, rel).not.toMatch(banned);
    }
  });
});
