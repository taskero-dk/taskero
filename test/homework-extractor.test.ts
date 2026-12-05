import { resolveActionCompletionKind } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  extractExplicitHomeworkActions,
  readShowHomeworkPreference,
  SHOW_HOMEWORK_STORAGE_KEY,
  writeShowHomeworkPreference,
} from "../src/aula/homework-extractor.ts";
import { resolveActionSource } from "../src/aula/source-message-lookup.ts";
import { NoiseLearningCard } from "../src/components/NoiseLearningCard.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import type { AulaPostItem, UgeplanDocument } from "../src/types.ts";

const TODAY = "2026-11-29";
const g = globalThis as { localStorage?: unknown; window?: unknown };
const prevLs = g.localStorage;
const prevWin = g.window;

afterEach(() => {
  g.localStorage = prevLs;
  g.window = prevWin;
});

function installStorageMock() {
  const store = new Map<string, string>();
  const target = new EventTarget();
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
    removeItem: (k: string) => store.delete(k),
    clear: () => store.clear(),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() {
      return store.size;
    },
  };
  g.window = {
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  };
  return store;
}

function makeUgeplan(overrides: Partial<UgeplanDocument>): UgeplanDocument {
  return {
    id: "uge:EasyIQ:c-sofie:naeste_uge",
    childId: "c-sofie",
    childName: "Sofie",
    weekKey: "naeste_uge",
    isoWeek: "2026-W49",
    provider: "EasyIQ",
    plainText: "",
    sections: [],
    contentHash: "hash-w49",
    ...overrides,
  };
}

describe("extractExplicitHomeworkActions", () => {
  it("deduplicates W49 2.A intro and daily reading into one Monday 'udfoert' action and resolves Vis besked", () => {
    const doc = makeUgeplan({
      plainText: [
        "Ugebrev for 2.A",
        "",
        "Lektier til kommende uge:",
        "Mandag: Læsebogen: “På månen” s. 124-126",
        "",
        "2026-11-30 · Dansk",
        'Læsebogen s. 124 - 126 "En tur til månen" læses hjemmefra.',
        "Vi arbejder med arbejdsbogen s. 81 på klassen.",
        "",
        "God weekend, hilsen Kasper",
      ].join("\n"),
    });

    const actions = extractExplicitHomeworkActions({
      ugeplaner: [doc],
      todayIso: TODAY,
    });
    expect(actions).toHaveLength(1);
    const hw = actions[0];
    expect(hw).toBeDefined();
    if (!hw) return;

    expect(hw.child).toBe("Sofie");
    expect(hw.date).toBe("2026-11-30");
    expect(hw.type).toBe("husk");
    expect(hw.source).toBe("prose");
    expect(hw.title).toContain("Lektie (Dansk)");
    expect(hw.title).toContain("På månen");
    expect(hw.title).toContain("124-126");
    expect(resolveActionCompletionKind(hw)).toBe("udfoert");

    const state = buildDemoState(TODAY);
    const src = resolveActionSource({ ...state, ugeplaner: [doc] }, hw);
    expect(src?.kind).toBe("ugeplan");
    expect(src?.bodyText).toContain("På månen");

    const dailyOnly = makeUgeplan({
      id: "up-daily",
      plainText: [
        "2026-11-30 · Dansk",
        'Læsebogen s. 124 - 126 "En tur til månen" læses hjemmefra.',
      ].join("\n"),
    });
    const dailyActions = extractExplicitHomeworkActions({
      ugeplaner: [dailyOnly],
      todayIso: TODAY,
    });
    expect(dailyActions).toHaveLength(1);
    expect(dailyActions[0]?.title).toContain("En tur til månen");
    expect(dailyActions[0]?.date).toBe("2026-11-30");
  });

  it("excludes in-class work, conditional fallback homework, past weeks, deadlines, and gear items", () => {
    const current = makeUgeplan({
      plainText: [
        "2026-11-30 · Dansk",
        "Vi arbejder med arbejdsbogen s. 81 på klassen.",
        "Arbejdsbogen s. 78 - 80 laves hjemme, hvis de ikke er lavet på klassen.",
        "",
        "Lektier til kommende uge:",
        "Mandag: Arbejdsbogen s. 78 - 80 laves hjemme, hvis de ikke er lavet på klassen.",
        "Tirsdag: Deadline: månedsopgave afleveres senest kl. 12.",
        "Onsdag: Husk idrætstøj og svømmetøj.",
        "Torsdag: Alle skal have sin biblioteksbøger med.",
      ].join("\n"),
    });
    const pastWeek = makeUgeplan({
      id: "up-w47",
      isoWeek: "2026-W47",
      plainText: "Lektier til kommende uge:\nMandag: Læsebogen s. 10-12",
    });

    const actions = extractExplicitHomeworkActions({
      ugeplaner: [current, pastWeek],
      todayIso: TODAY,
    });
    expect(actions).toEqual([]);
  });

  it("extracts multi-line 'Ugens lektie til onsdag' onto Wednesday with concise joined text", () => {
    const doc = makeUgeplan({
      plainText: [
        "Matematik",
        "Ugens lektie til onsdag:",
        "Arbejdsbogen:",
        "s. 24 opgave 1",
        "s. 25 opgave 2.",
        "",
        "God uge!",
      ].join("\n"),
    });

    const actions = extractExplicitHomeworkActions({
      ugeplaner: [doc],
      todayIso: TODAY,
    });
    expect(actions).toHaveLength(1);
    const hw = actions[0];
    expect(hw).toBeDefined();
    if (!hw) return;

    expect(hw.date).toBe("2026-12-02");
    expect(hw.title.length).toBeLessThanOrEqual(60);
    expect(hw.title).toBe(
      "Lektie (Matematik): Arbejdsbogen s. 24 opgave 1, s. 25…",
    );
    expect(hw.quote).toContain("s. 25 opgave 2.");
    expect(resolveActionCompletionKind(hw)).toBe("udfoert");

    const noSubj = makeUgeplan({
      id: "up-ons-plain",
      plainText: [
        "Ugens lektie til onsdag:",
        "Arbejdsbogen:",
        "s. 24 opgave 1",
        "s. 25 opgave 2.",
      ].join("\n"),
    });
    const plainActions = extractExplicitHomeworkActions({
      ugeplaner: [noSubj],
      todayIso: TODAY,
    });
    expect(plainActions[0]?.title).toBe(
      "Lektie: Arbejdsbogen s. 24 opgave 1, s. 25 opgave 2",
    );

    const state = buildDemoState(TODAY);
    const src = resolveActionSource({ ...state, ugeplaner: [doc] }, hw);
    expect(src?.kind).toBe("ugeplan");
  });

  it("extracts booklet, Lektier til ugen, whole-week homework, and explicit Aula post homework with source lookup", () => {
    const bioDoc = makeUgeplan({
      id: "up-bio-w49",
      plainText: [
        "2026-11-30 · Biologi",
        'Lektier: Læs kapitel 3 i hæftet "På tur i kroppen" inden onsdag.',
      ].join("\n"),
    });
    const bioActs = extractExplicitHomeworkActions({
      ugeplaner: [bioDoc],
      todayIso: TODAY,
    });
    expect(bioActs).toHaveLength(1);
    expect(bioActs[0]?.type).toBe("husk");
    expect(bioActs[0]?.date).toBe("2026-12-02");
    expect(bioActs[0]?.title).toContain("Lektie (Biologi)");
    expect(bioActs[0]?.title).toContain("kapitel 3");

    const weekDoc = makeUgeplan({
      id: "up-week-phrases",
      plainText: [
        "Generelt om ugen",
        "Lektier til ugen: Engelsk workbook s. 12-16 laves inden fredag.",
        "Lektier hele ugen: Læs s. 12-16 i danskbogen 15 minutter dagligt.",
      ].join("\n"),
    });
    const weekActs = extractExplicitHomeworkActions({
      ugeplaner: [weekDoc],
      todayIso: TODAY,
    });
    expect(weekActs).toHaveLength(2);
    expect(weekActs.every((a) => a.date === "2026-12-04")).toBe(true);
    expect(weekActs.map((a) => a.title).join(" | ")).toContain("workbook");
    expect(weekActs.map((a) => a.title).join(" | ")).toContain("danskbogen");

    const post: AulaPostItem = {
      postId: "post-hw-1",
      title: "Dansk i uge 49",
      author: "Lærer",
      institution: "Engbæk Skole",
      groups: ["2.A"],
      publishedAt: "2026-11-29T18:00:00Z",
      childName: "Sofie",
      bodyText: "Lektier til torsdag: Stavebogen s. 8-9 laves hjemme.",
      isImportant: false,
      actionable: true,
      takeaway: "",
      isMenu: false,
      attachments: [],
      googleDocLinks: [],
      contentHash: "h-post-hw-1",
    };
    const postActs = extractExplicitHomeworkActions({
      ugeplaner: [],
      posts: [post],
      todayIso: TODAY,
    });
    expect(postActs).toHaveLength(1);
    expect(postActs[0]?.source).toBe("post");
    expect(postActs[0]?.date).toBe("2026-12-03");
    expect(postActs[0]?.title).toContain("Stavebogen");
    const state = buildDemoState(TODAY);
    const firstPostAct = postActs[0];
    if (!firstPostAct) throw new Error("Expected post homework action");
    const resolvedPost = resolveActionSource(
      { ...state, posts: [post] },
      firstPostAct,
    );
    expect(resolvedPost?.kind).toBe("post");
  });
});

describe("Valg 2 preference persistence & Overblik/Settings UI toggle", () => {
  it("defaults preference to true, persists opt-out updates, and toggles homework cards in OverblikTab and NoiseLearningCard", () => {
    const store = installStorageMock();
    expect(readShowHomeworkPreference()).toBe(true);

    const events: unknown[] = [];
    (g.window as Window).addEventListener("taskero-homework-pref", (ev) => {
      events.push((ev as CustomEvent).detail);
    });

    const w49Doc = makeUgeplan({
      plainText: [
        "2026-11-30 · Dansk",
        "Lektier til kommende uge:",
        "Mandag: Læsebogen: “På månen” s. 124-126",
      ].join("\n"),
    });

    const baseProps = {
      todayIso: TODAY,
      actions: [],
      checkedIds: [],
      presence: [],
      ugeplaner: [w49Doc],
      defaultShowAll: true,
      lunchMenus: [],
      selectedChild: "ALL",
      showTomorrow: true,
      copiedBox: null,
      onToggleChecked: vi.fn(),
      onCopyMobilePay: vi.fn(),
      onOpenUrl: vi.fn(),
      onOpenIntake: vi.fn(),
    };

    const defaultOnHtml = renderToString(h(OverblikTab, baseProps));
    expect(defaultOnHtml).toContain("Lektier (1) ✓");
    expect(defaultOnHtml).toContain("På månen");
    expect(defaultOnHtml).toContain("Udført");

    const cardOnDefaultHtml = renderToString(
      h(NoiseLearningCard, {
        noiseProfile: undefined,
        onRemoveRule: vi.fn(),
        onResetFilter: vi.fn(),
      }),
    );
    expect(cardOnDefaultHtml).toContain(
      "Vis hjemmelektier i Overblik (fx Læsebogen og ugens læse-/skrivelektier)",
    );
    expect(
      cardOnDefaultHtml.match(/type="checkbox"[^>]*checked/g)?.length,
    ).toBe(1);

    writeShowHomeworkPreference(false);
    expect(store.get(SHOW_HOMEWORK_STORAGE_KEY)).toBe("0");
    expect(readShowHomeworkPreference()).toBe(false);
    expect(events).toEqual([false]);

    const offHtml = renderToString(h(OverblikTab, baseProps));
    expect(offHtml).toContain("Lektier (1)");
    expect(offHtml).not.toContain("På månen");

    const cardOffHtml = renderToString(
      h(NoiseLearningCard, {
        noiseProfile: undefined,
        onRemoveRule: vi.fn(),
        onResetFilter: vi.fn(),
      }),
    );
    expect(cardOffHtml.match(/type="checkbox"[^>]*checked/g)).toBeNull();

    writeShowHomeworkPreference(true);
    expect(store.get(SHOW_HOMEWORK_STORAGE_KEY)).toBe("1");
    expect(readShowHomeworkPreference()).toBe(true);
    expect(events).toEqual([false, true]);
  });
});
