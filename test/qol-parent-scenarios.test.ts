import type { ExtractedAction } from "skole-parser";
import { h, options, render } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { resolveCircadianPhase } from "../src/aula/circadian-rhythm.ts";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { selectHeroPreviewItems } from "../src/aula/hero-card-helpers.ts";
import { resolveSamvaerFilterState } from "../src/aula/samvaer-schedule.ts";
import { shouldHideSfoNavTab } from "../src/aula/udskoling-sfo.ts";
import { AulaChannelsTab } from "../src/components/AulaChannelsTab.tsx";
import { UNDO_TOAST_DURATION_MS } from "../src/components/CompletionUndoToast.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { AulaChild, ChildPresence } from "../src/types.ts";

const TODAY = "2026-12-01"; // Tuesday, ISO week 49 (odd week)
const TOMORROW = "2026-12-02";
const SUNDAY_W49 = "2026-12-06"; // Sunday W49 (odd) -> Monday W50 (even)
const MONDAY_W50 = "2026-12-07";
const noop = () => undefined;

class MiniEl {
  nodeType = 1;
  data?: string;
  parentNode: MiniEl | null = null;
  childNodes: MiniEl[] = [];
  props: Record<string, string> = {};
  style: Record<string, string> = {};
  on: Record<string, Array<(e: unknown) => void>> = {};
  onclick = null;
  constructor(public tagName?: string) {}
  setAttribute = (k: string, v: string) =>
    Object.assign(this.props, { [k]: v });
  removeAttribute = (k: string) => delete this.props[k];
  insertBefore = (c: MiniEl, r?: MiniEl | null) => {
    c.parentNode = this;
    const i = r ? this.childNodes.indexOf(r) : this.childNodes.length;
    this.childNodes.splice(i < 0 ? this.childNodes.length : i, 0, c);
  };
  removeChild = (c: MiniEl) => {
    this.childNodes = this.childNodes.filter((x) => x !== c);
  };
  addEventListener = (t: string, f: (e: unknown) => void) => {
    this.on[t] = [...(this.on[t] ?? []), f.bind(this)];
  };
  removeEventListener = noop;
}
const textOf = (n: MiniEl): string =>
  n.data ?? n.childNodes.map(textOf).join("");
const findAll = (n: MiniEl, p: (x: MiniEl) => boolean): MiniEl[] => [
  ...(p(n) ? [n] : []),
  ...n.childNodes.flatMap((c) => findAll(c, p)),
];
const flush = () =>
  new Promise<void>((r) => queueMicrotask(() => queueMicrotask(r)));

function withMiniDom<T>(fn: (root: MiniEl) => Promise<T>): Promise<T> {
  const prevRaf = options.requestAnimationFrame;
  const root = new MiniEl("DIV");
  vi.stubGlobal("window", {
    addEventListener: noop,
    removeEventListener: noop,
    scrollY: 0,
  });
  vi.stubGlobal("document", {
    createElement: (t: string) => new MiniEl(t.toUpperCase()),
    createElementNS: (_: string, t: string) => new MiniEl(t.toUpperCase()),
    createTextNode: (data: string) => ({ nodeType: 3, data, childNodes: [] }),
  });
  options.requestAnimationFrame = queueMicrotask;
  return fn(root).finally(() => {
    render(null, root as unknown as Element);
    options.requestAnimationFrame = prevRaf;
    vi.unstubAllGlobals();
  });
}

async function clickBtn(root: MiniEl, match: RegExp): Promise<boolean> {
  const btn = findAll(
    root,
    (x) =>
      x.tagName === "BUTTON" &&
      match.test(`${textOf(x)} ${x.props["aria-label"] ?? ""}`),
  )[0];
  if (!btn) return false;
  btn.on.click?.[0]?.({ type: "click" });
  await flush();
  return true;
}

const DEMO = buildDemoState(TODAY);
const mkChild = (
  id: string,
  firstName: string,
  className: string,
): AulaChild => ({
  ...(DEMO.children[0] as AulaChild),
  id,
  userId: `u-${id}`,
  profileId: `p-${id}`,
  name: `${firstName} Lindholm`,
  firstName,
  className,
  classGroupId: `g-${id}`,
});
const mkPresence = (
  childId: string,
  childName: string,
  location: string,
  extra?: Partial<ChildPresence>,
): ChildPresence => ({
  ...(DEMO.presence[1] as ChildPresence),
  childId,
  childName,
  location,
  isPickedUp: false,
  ...extra,
});
const mkAction = (
  id: string,
  type: ExtractedAction["type"],
  title: string,
  date: string | null,
  extra: Partial<ExtractedAction> = {},
): ExtractedAction => ({
  ...(DEMO.actions[0] as ExtractedAction),
  id,
  child: undefined,
  type,
  title,
  date,
  deadline: null,
  timePlace: null,
  rsvpPhone: null,
  mobilePayBox: null,
  amountDkk: null,
  url: null,
  quote: title,
  source: "prose",
  ...extra,
});

const FAMILY = {
  children: [
    mkChild("c-emil", "Emil", "1.A"),
    mkChild("c-freja", "Freja", "4.B"),
    mkChild("c-lukas", "Lukas", "8.C"),
  ],
  presence: [
    mkPresence("c-emil", "Emil", "SFO Solstuen"),
    mkPresence("c-freja", "Freja", "Klubben", {
      exitTime: "15:30",
      exitWith: null,
      selfDeciderStartTime: "15:00",
    }),
  ],
  actions: [
    mkAction("a-emil-bag", "husk", "Husk regntøj og gummistøvler", TODAY, {
      child: "Emil",
      timePlace: "Skovtur 09:00",
    }),
    mkAction("a-emil-dup", "husk", "Husk regntøj og gummistøvler…", TODAY, {
      child: "Emil",
      source: "post",
    }),
    mkAction(
      "a-lukas-urgent",
      "aendring",
      "Første time aflyst - møder kl. 09:00",
      TODAY,
      { child: "Lukas", timePlace: "8.C", source: "post" },
    ),
    mkAction("a-freja-tomorrow", "tur", "Svømmetøj og håndklæde", TOMORROW, {
      child: "Freja",
      timePlace: "Svømmehal 10:00",
    }),
    mkAction(
      "a-shared-pay",
      "betaling",
      "Betal 45 kr. til julefrokost",
      TOMORROW,
      {
        deadline: TOMORROW,
        amountDkk: 45,
        mobilePayBox: "429110",
        source: "post",
      },
    ),
  ],
};

const OVERBLIK_BASE: Parameters<typeof OverblikTab>[0] = {
  todayIso: TODAY,
  now: "2026-12-01T07:15:00+01:00",
  actions: FAMILY.actions,
  checkedIds: [],
  presence: FAMILY.presence,
  childrenList: FAMILY.children,
  lunchMenus: [],
  selectedChild: "ALL",
  showTomorrow: false,
  showTomorrowOverride: null,
  copiedBox: null,
  onToggleChecked: noop,
  onCopyMobilePay: noop,
  onOpenUrl: noop,
  onOpenIntake: noop,
};

describe("QoL Parent Scenarios: 07:15 3-kid morning, 20:00 rollover & 7/7 samvær", () => {
  it("07:15 3-kid morning rush, udskoling SFO auto-hide, 20:00 rollover & 4s Fortryd undo", async () => {
    const { children, presence, actions } = FAMILY;

    expect(
      shouldHideSfoNavTab({ childrenList: children, selectedChild: "ALL" }),
    ).toBe(false);
    expect(
      shouldHideSfoNavTab({ childrenList: children, selectedChild: "Lukas" }),
    ).toBe(true);
    expect(
      shouldHideSfoNavTab({
        childrenList: children,
        selectedChild: "Lukas",
        forceShowSfoTab: true,
      }),
    ).toBe(false);

    const lukasHtml = renderToString(
      h(AulaChannelsTab, {
        todayIso: TODAY,
        childrenList: children,
        presence,
        ugeplaner: [],
        threads: [],
        posts: [],
        lessons: [
          {
            child: "Lukas",
            date: TODAY,
            subject: "Dansk",
            note: "09:00-10:30",
          },
        ],
        meetings: [],
        birthdays: [],
        seenKeys: [],
        selectedChild: "Lukas",
        activeSubTab: "sfo",
        onMarkSeen: noop,
        onScanAttachment: async () => undefined,
        onOpenUrl: noop,
      }),
    );
    expect(lukasHtml).not.toContain(">SFO<");
    expect(lukasHtml).toContain("Ugeplaner");

    const morning = resolveCircadianPhase({
      now: "2026-12-01T07:15:00+01:00",
      todayIso: TODAY,
      presence,
      actions,
    });
    expect([morning.phase, morning.focusIso]).toEqual(["morning_rush", TODAY]);
    expect(
      selectHeroPreviewItems(morning.activePending, TODAY, 3).visible.map(
        (a) => a.id,
      ),
    ).toEqual(["a-lukas-urgent", "a-emil-bag"]);

    const evening = resolveCircadianPhase({
      now: "2026-12-01T20:00:00+01:00",
      todayIso: TODAY,
      presence,
      actions,
    });
    expect([evening.phase, evening.focusIso]).toEqual([
      "evening_prep",
      TOMORROW,
    ]);
    expect(evening.activePending.map((a) => a.id)).toEqual(
      expect.arrayContaining(["a-freja-tomorrow", "a-shared-pay"]),
    );

    const vibrate = vi.fn();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      await withMiniDom(async (root) => {
        vi.stubGlobal("navigator", { vibrate });
        let checked: string[] = [];
        const paint = async () => {
          render(
            h(OverblikTab, {
              ...OVERBLIK_BASE,
              checkedIds: checked,
              onToggleChecked: (id: string) => {
                checked = checked.includes(id)
                  ? checked.filter((x) => x !== id)
                  : [...checked, id];
                void paint();
              },
            }),
            root as unknown as Element,
          );
          await flush();
        };
        await paint();
        expect(textOf(root)).toContain("Lukas");
        expect(textOf(root)).toContain("Emil");
        expect(await clickBtn(root, /Marker .*aflyst.* som set/i)).toBe(true);
        expect(checked).toEqual(["a-lukas-urgent"]);
        expect(vibrate).toHaveBeenCalledWith(10);
        expect(textOf(root)).toContain("Fortryd");

        expect(await clickBtn(root, /Fortryd/)).toBe(true);
        expect(checked).toEqual([]);
        expect(textOf(root)).not.toContain("Fortryd");

        expect(await clickBtn(root, /Marker .*regntøj.* som pakket/i)).toBe(
          true,
        );
        expect(textOf(root)).toContain("Pakket ✓");
        vi.advanceTimersByTime(UNDO_TOAST_DURATION_MS);
        await flush();
        expect(textOf(root)).not.toContain("Fortryd");
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("7/7 samvær week-pause hides off-week child tasks, handles Sunday->Monday parity & toggles cleanly", async () => {
    const { children, presence, actions } = FAMILY;
    const schedules = { emil: "even" as const };
    const filtered = resolveSamvaerFilterState({
      actions,
      childrenList: children,
      presence,
      selectedChild: "ALL",
      focusIso: TODAY,
      schedules,
    });
    expect([filtered.weekNumber, filtered.weekParity]).toEqual([49, "odd"]);
    expect(filtered.pausedChildren.map((c) => c.firstName)).toEqual(["Emil"]);
    expect(filtered.visibleActions.some((a) => a.child === "Emil")).toBe(false);
    expect(filtered.pausedActions.map((a) => a.id)).toEqual([
      "a-emil-bag",
      "a-emil-dup",
    ]);

    const monAct = mkAction(
      "a-emil-mon",
      "husk",
      "Idrætstøj mandag",
      MONDAY_W50,
      { child: "Emil" },
    );
    const sundayRollover = resolveCircadianPhase({
      now: "2026-12-06T18:00:00+01:00",
      todayIso: SUNDAY_W49,
      presence,
      actions: [monAct],
    });
    expect(sundayRollover.focusIso).toBe(MONDAY_W50);
    const w50 = resolveSamvaerFilterState({
      actions: sundayRollover.activePending,
      childrenList: children,
      presence,
      selectedChild: "ALL",
      focusIso: MONDAY_W50,
      schedules,
    });
    expect([w50.weekNumber, w50.weekParity]).toEqual([50, "even"]);
    expect(w50.pausedChildren).toEqual([]);
    expect(w50.visibleActions.map((a) => a.id)).toEqual(["a-emil-mon"]);

    await withMiniDom(async (root) => {
      render(
        h(OverblikTab, { ...OVERBLIK_BASE, childWeekSchedules: schedules }),
        root as unknown as Element,
      );
      await flush();
      expect(textOf(root)).toContain("Samværspause");
      expect(textOf(root)).toContain("Uge 49 (ulige uge)");
      expect(textOf(root)).not.toContain("regntøj og gummistøvler");

      expect(await clickBtn(root, /Vis alligevel/)).toBe(true);
      expect(textOf(root)).toContain("regntøj og gummistøvler");
      expect(textOf(root)).toContain("Skjul pauseuge");

      expect(await clickBtn(root, /Skjul pauseuge/)).toBe(true);
      expect(textOf(root)).not.toContain("regntøj og gummistøvler");
    });
  });
});
