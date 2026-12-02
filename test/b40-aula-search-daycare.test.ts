import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { searchLocalAulaState } from "../src/aula/local-search.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { ScheduleMeetingsSection } from "../src/components/AulaInboxAndSchedule.tsx";
import {
  InboxPostCard,
  InboxThreadCard,
} from "../src/components/AulaInboxCards.tsx";
import {
  AulaLocalSearchBar,
  resolveHitSourceAndFocus,
} from "../src/components/AulaLocalSearchBar.tsx";

type VNode = {
  type: unknown;
  props: Record<string, unknown> & { children?: unknown };
};
const noop = () => {};
const LONG_BODY = `${"Besked fra stuen om ugens tur. ".repeat(12)}Slutnote.`;
const rep = <T>(n: number, v: T): T[] => Array.from({ length: n }, () => v);
const first = <T>(xs: T[]) => {
  if (xs[0] === undefined) throw 1;
  return xs[0];
};

function findVNode(node: unknown, p: (n: VNode) => boolean): VNode | undefined {
  if (!node || typeof node !== "object") return undefined;
  const v = node as VNode;
  if (typeof v.type === "function")
    return findVNode((v.type as (x: unknown) => unknown)(v.props), p);
  if (typeof v.type === "string" && p(v)) return v;
  const ch = v.props?.children;
  return (Array.isArray(ch) ? ch : [ch])
    .map((c) => findVNode(c, p))
    .find(Boolean);
}

const ord = (html: string, a: string, b: string) =>
  expect(html.indexOf(a)).toBeLessThan(html.indexOf(b));

describe("Build 40 Aula offline local search, daycare-smart UI & cards", () => {
  it("searches actions, threads, posts, ugeplaner/weekPlans and OCR < 5ms offline with æøå folding", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const d = buildDemoState("2026-11-27");
    const th0 = first(d.threads);
    th0.attachments = [
      { id: "att-1", name: "Madplan_Rødkål.pdf", kind: "pdf", url: "#att" },
    ];
    d.attachmentTextCache = { "att-1": "Menu: Blåbærgrød og rugbrød torsdag" };

    const hOcr = searchLocalAulaState(d, "blaabaergroed");
    expect(hOcr.some((x) => x.sourceKind === "thread")).toBe(true);
    const h0 = first(first(d.ugeplaner).sections).heading;
    const wk = searchLocalAulaState({ weekPlans: d.ugeplaner }, h0);
    expect(wk.some((x) => x.kind === "ugeplan")).toBe(true);
    const freja = searchLocalAulaState(d, "Emil", "Freja");
    expect(freja.every((x) => x.child !== "Emil")).toBe(true);

    const a0 = first(d.actions);
    const a55 = { ...a0, id: "a55", title: "regntøj Freja" };
    const big = {
      actions: [...rep(59, a0), a55],
      threads: rep(80, th0),
      posts: rep(80, first(d.posts)),
    };
    const samples = Array.from({ length: 6 }, () => {
      const t0 = performance.now();
      const hits = searchLocalAulaState(big, "regntøj");
      return { ms: performance.now() - t0, hits };
    });
    expect(Math.min(...samples.map((s) => s.ms))).toBeLessThan(5);
    expect(samples[0]?.hits[0]?.title).toContain("regntøj");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("renders AulaLocalSearchBar, resolves source hits, clears with × and omits unbacked timetable hits", () => {
    const d = buildDemoState("2026-11-27");
    const q = first(d.posts).title;
    const hits = searchLocalAulaState(d, q, "ALL");
    const hit0 = first(hits);
    const onChangeQuery = vi.fn();
    const bar = AulaLocalSearchBar({
      query: q,
      hits,
      onChangeQuery,
      onSelectHit: noop,
      selectedChild: "ALL",
    });
    const clr = findVNode(bar, (n) => n.props["aria-label"] === "Ryd søgning");
    (clr?.props.onClick as (() => void) | undefined)?.();
    expect(onChangeQuery).toHaveBeenCalledWith("");

    const backed = hits.find((x) => x.sourceKind && x.sourceId);
    expect(backed).toBeDefined();
    if (backed) {
      const res = resolveHitSourceAndFocus(d, backed, "ALL", 1);
      expect(res.src && res.focus?.focusKey).toBeTruthy();
    }
    const action = {
      ...first(d.actions),
      id: "u-tt",
      source: "timetable" as const,
      url: null,
    };
    const ttHit = { ...hit0, sourceKind: null, sourceId: null, action };
    expect(resolveHitSourceAndFocus(d, ttHit, "Emil", 2).src).toBeNull();
  });

  it("defaults pure daycare context to Indbakke with Komme & Gå pill and keeps SFO for school children", () => {
    const d = buildDemoState("2026-11-27");
    const maja = { ...first(d.children), id: "c-vug", name: "Maja" };
    const base = {
      ...d,
      todayIso: "2026-11-27",
      seenKeys: [],
      childrenList: [maja],
      presence: [{ ...first(d.presence), childName: "Maja" }],
      ugeplaner: [],
      threads: [],
      posts: [{ ...first(d.posts), postId: "p-vug", childName: "Maja" }],
      lessons: [],
      selectedChild: "Maja",
      onMarkSeen: noop,
      onScanAttachment: async () => {},
      onOpenUrl: noop,
    };
    const daycareHtml = renderToString(
      h(AulaChannelsTab, { ...base, activeSubTab: "ugeplaner" }),
    );
    expect(daycareHtml).toContain("Søg lokalt i beskeder, opslag og ugeplaner");
    expect(daycareHtml).toContain("Komme &amp; Gå");
    expect(daycareHtml).not.toContain(">SFO<");
    expect(daycareHtml).toContain('data-focus-key="post:p-vug"');

    const sc = {
      ...base,
      ...d,
      childrenList: d.children,
      selectedChild: "Emil",
    };
    const school = renderToString(h(AulaChannelsTab, sc));
    expect(school).toContain(">SFO<");
    expect(school).not.toContain("Komme &amp; Gå");
  });

  it("places Ugeskema before Skole-hjem samtaler by default, unless an unbooked meeting exists", () => {
    const d = buildDemoState("2026-11-27");
    const sp = { ...d, matchesChild: () => true, todayIso: "2026-11-27" };
    const rSched = (meetings: typeof d.meetings) =>
      renderToString(h(ScheduleMeetingsSection, { ...sp, meetings }));
    const bHtml = rSched(d.meetings.map((m) => ({ ...m, booked: true })));
    ord(bHtml, "Ugeskema", "Skole-hjem samtaler");
    const uHtml = rSched(d.meetings);
    ord(uHtml, "Skole-hjem samtaler", "Ugeskema");
    ord(uHtml, "Afventer booking", "Booket");
  });

  it("toggles expand/collapse when tapping truncated thread/post body while ignoring button and anchor clicks", () => {
    const d = buildDemoState("2026-11-27");
    const th = { ...first(d.threads), bodyText: LONG_BODY };
    const post = { ...first(d.posts), bodyText: LONG_BODY };
    const pred = (n: VNode) => n.props["data-inbox-body"] === "true";
    const btnP = { tagName: "BUTTON" };
    const sh = {
      focused: false,
      expanded: false,
      scanningId: null,
      setCardRef: noop,
      onMarkSeen: noop,
      onScanAtt: noop,
      onOpenUrl: noop,
    };
    for (const isTh of [true, false]) {
      const toggle = vi.fn();
      const node = isTh
        ? InboxThreadCard({ ...sh, onToggleExpand: toggle, th })
        : InboxPostCard({ ...sh, onToggleExpand: toggle, post });
      const body = findVNode(node, pred);
      expect(body).toBeDefined();
      const click = body?.props.onClick as ((e: unknown) => void) | undefined;
      click?.({ target: { tagName: "P", closest: () => null } });
      click?.({ target: { tagName: "SPAN", parentNode: btnP } });
      click?.({ target: { tagName: "A", closest: () => ({ tagName: "A" }) } });
      expect(toggle).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps all 7 owned Build 40 files under line caps without banned copy or legacy palette", () => {
    const root = resolve(__dirname, "..");
    const banned =
      /\b(?:rolig|assistent|støtter Aula|hjælp os forbedre|hvis du stadig driller|træne)\b/i;
    const legacy =
      /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/;
    const caps = [
      ["src/aula/local-search.ts", 180],
      ["src/components/AulaLocalSearchBar.tsx", 180],
      ["src/components/SkoleHjemMeetingsCard.tsx", 140],
      ["src/components/AulaInboxAndSchedule.tsx", 340],
      ["src/components/AulaChannelsTab.tsx", 400],
      ["src/components/AulaInboxCards.tsx", 400],
      ["test/b40-aula-search-daycare.test.ts", 220],
    ] as const;
    for (const [rel, cap] of caps) {
      const txt = readFileSync(resolve(root, rel), "utf8");
      expect(txt.split("\n").length - 1, rel).toBeLessThan(cap);
      if (!rel.startsWith("test/")) {
        expect(txt, rel).not.toMatch(banned);
        expect(txt, rel).not.toMatch(legacy);
      }
    }
  });
});
