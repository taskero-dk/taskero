import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import type { ExtractedAction } from "skole-parser";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import {
  applyUiThemePreference,
  syncWidgetAndNotifications,
} from "../src/aula/sync-helpers.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { OverblikEmptyCard } from "../src/components/OverblikCircadianHeader.tsx";
import {
  formatDoneActionsSummary,
  OverblikHeroCard,
} from "../src/components/OverblikHeroCard.tsx";
import { DoneActionsAccordion } from "../src/components/OverblikSuppressedAndMenus.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { createFakeAulaBridge } from "./mock-aula-bridge.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readMobile = (relPath: string) =>
  readFileSync(join(MOBILE_ROOT, relPath), "utf8");

function makeAction(
  overrides: Partial<ExtractedAction> & { id: string; title: string },
): ExtractedAction {
  return {
    child: "Alma",
    source: "prose",
    date: "2026-11-27",
    deadline: null,
    type: "husk",
    timePlace: null,
    rsvpPhone: null,
    mobilePayBox: null,
    amountDkk: null,
    url: null,
    quote: overrides.title,
    prepLeadDays: 1,
    smsRsvpHref: null,
    ...overrides,
  };
}

function createMockDom(storageInit: Record<string, string>) {
  const classes = new Set<string>();
  const metaAttrs: Record<string, string> = { content: "light" };
  const store = new Map<string, string>(Object.entries(storageInit));
  const docEl = {
    style: { colorScheme: "light" },
    classList: {
      add: (c: string) => classes.add(c),
      toggle: (c: string, force?: boolean) => {
        const next = force ?? !classes.has(c);
        if (next) classes.add(c);
        else classes.delete(c);
        return next;
      },
    },
  };
  const document = {
    documentElement: docEl,
    getElementById: (id: string) =>
      id === "taskero-color-scheme"
        ? {
            setAttribute: (k: string, v: string) => {
              metaAttrs[k] = v;
            },
          }
        : null,
  };
  const localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
  };
  return { classes, docEl, metaAttrs, store, document, localStorage };
}

function runIndexHtmlBootScript(storageInit: Record<string, string>) {
  const html = readMobile("index.html");
  const scriptMatch = /<script>\s*([\s\S]*?)\s*<\/script>/i.exec(html);
  expect(scriptMatch?.[1]).toBeTruthy();
  const mock = createMockDom(storageInit);
  vm.runInNewContext(scriptMatch?.[1] ?? "", {
    window: { matchMedia: () => ({ matches: true }) },
    localStorage: mock.localStorage,
    document: mock.document,
  });
  return mock;
}

describe("Part A: default light theme across WebView, controller, Android, and iOS", () => {
  it("enforces light-first boot in index.html without matchMedia or legacy theme carry-over", () => {
    const html = readMobile("index.html");
    expect(html).toContain('<html lang="da" style="color-scheme: light">');
    expect(html).toContain(
      '<meta name="color-scheme" content="light" id="taskero-color-scheme" />',
    );
    expect(html).not.toContain("prefers-color-scheme");
    expect(html).not.toContain("matchMedia");
    expect(html).toContain('"taskero-mobile-theme-v2"');

    const inits: Record<string, string>[] = [
      {},
      { "taskero-mobile-theme": "dark" },
    ];
    for (const init of inits) {
      const res = runIndexHtmlBootScript(init);
      expect(res.classes.has("dark")).toBe(false);
      expect(res.docEl.style.colorScheme).toBe("light");
      expect(res.metaAttrs.content).toBe("light");
    }

    const dark = runIndexHtmlBootScript({ "taskero-mobile-theme-v2": "dark" });
    expect(dark.classes.has("dark")).toBe(true);
    expect(dark.docEl.style.colorScheme).toBe("dark");
    expect(dark.metaAttrs.content).toBe("dark");
  });

  it("syncs #taskero-color-scheme and taskero-mobile-theme-v2 in applyUiThemePreference and controller", () => {
    const g = globalThis as { document?: unknown; localStorage?: unknown };
    const prevDoc = g.document;
    const prevLs = g.localStorage;
    const mock = createMockDom({});
    g.document = mock.document;
    g.localStorage = mock.localStorage;
    try {
      applyUiThemePreference(true);
      expect(mock.classes.has("dark")).toBe(true);
      expect(mock.docEl.style.colorScheme).toBe("dark");
      expect(mock.metaAttrs.content).toBe("dark");
      expect(mock.store.get("taskero-mobile-theme-v2")).toBe("dark");

      applyUiThemePreference(false);
      expect(mock.classes.has("dark")).toBe(false);
      expect(mock.docEl.style.colorScheme).toBe("light");
      expect(mock.metaAttrs.content).toBe("light");
      expect(mock.store.get("taskero-mobile-theme-v2")).toBe("light");
    } finally {
      g.document = prevDoc;
      g.localStorage = prevLs;
    }

    const ctrlSrc = readMobile("src/useTaskeroController.ts");
    expect(ctrlSrc).toContain("nativeBridge.setSystemBarTheme(isDark)");
    expect(ctrlSrc).toContain(
      "toggleUiThemeWithBridge(isDark, setIsDark, nativeBridge)",
    );
    const helperSrc = readMobile("src/controller-action-helpers.ts");
    expect(helperSrc).toContain("bridge.setSystemBarTheme(next)");
  });

  it("locks Android MainActivity and iOS WKWebView host to light mode on startup", () => {
    const mainKt = readMobile(
      "android/app/src/main/java/dk/taskero/app/MainActivity.kt",
    );
    expect(mainKt).toContain("AppCompatDelegate.MODE_NIGHT_NO");
    expect(mainKt).toContain(
      "EdgeToEdgeHelper.wrapMainWebView(this, webView, false)",
    );
    expect(mainKt).not.toContain("EdgeToEdgeHelper.isNightMode(this)");
    expect(mainKt).toContain("isAlgorithmicDarkeningAllowed = false");

    const iosHost = readMobile("ios/Taskero/UI/TaskeroWebViewHost.swift");
    expect(iosHost).toContain("@Published var isDark = false");
    expect(iosHost).toContain("overrideUserInterfaceStyle");
  });
});

describe("Part B: 'Pakket' vs 'Set' vs 'Udført' across cards, Overblik, and notifications", () => {
  const packAction = makeAction({
    id: "p1",
    child: "Alma",
    type: "husk",
    title: "Husk frugt og idrætstøj",
  });
  const taskAction = makeAction({
    id: "u1",
    child: "Emil",
    type: "betaling",
    title: "Klassekasse",
    mobilePayBox: "1234AB",
    amountDkk: 150,
  });
  const infoAction = makeAction({
    id: "s1",
    child: "Freja",
    type: "husk",
    title: "Fotograf på skolen",
  });
  const baseHandlers = {
    copiedBox: null,
    onCheck: vi.fn(),
    onCopyMobilePay: vi.fn(),
    onOpenUrl: vi.fn(),
  };

  it("renders Pakket, Udført, and Set action buttons with distinct styling", () => {
    const renderCard = (action: ExtractedAction) =>
      renderToString(h(ActionCard, { action, ...baseHandlers }));
    const packHtml = renderCard(packAction);
    expect(packHtml).toContain("Pakket");
    expect(packHtml).toContain(
      "border border-pine-border bg-pine-soft text-pine-soft-ink",
    );
    const urgentHtml = renderCard(
      makeAction({
        id: "p-urg",
        title: "Husk regntøj",
        date: "2026-11-28",
        deadline: "2026-11-27",
      }),
    );
    expect(urgentHtml).toContain("bg-pine text-pine-ink");
    const taskHtml = renderCard(taskAction);
    expect(taskHtml).toContain("Udført");
    expect(taskHtml).toContain("border border-hairline bg-tinted text-ink");
    const setHtml = renderCard(infoAction);
    expect(setHtml).toContain("Set");
    expect(setHtml).toContain("border border-hairline bg-tinted text-ink");
  });

  it("formats hero/accordion summaries and switches empty card between pakket and gennemgået", () => {
    expect(formatDoneActionsSummary([packAction, infoAction, infoAction])).toBe(
      "1 pakket · 2 set",
    );
    expect(formatDoneActionsSummary([infoAction, infoAction])).toBe("2 set");
    expect(formatDoneActionsSummary([])).toBe("0 klaret");
    expect(formatDoneActionsSummary(undefined, 3)).toBe("3 klaret");

    const heroHtml = renderToString(
      h(OverblikHeroCard, {
        todayIso: "2026-11-26",
        showTomorrow: true,
        pendingActions: [packAction],
        doneCount: 3,
        doneActions: [packAction, infoAction, infoAction],
        presence: [],
        onOpenIntake: vi.fn(),
      }),
    );
    expect(heroHtml).toContain("1 tilbage · 1 pakket · 2 set");

    const accHtml = renderToString(
      h(DoneActionsAccordion, {
        done: [packAction, packAction, infoAction],
        onToggleChecked: vi.fn(),
      }),
    );
    expect(accHtml).toContain("2 pakket · 1 set");

    const emptyBase = {
      showAll: false,
      phase: "evening_prep" as const,
      hiddenInPhaseCount: 0,
      unassignedCount: 0,
    };
    expect(
      renderToString(
        h(OverblikEmptyCard, { ...emptyBase, doneActions: [packAction] }),
      ),
    ).toContain("Alt er parat til i morgen 🎉");
    expect(
      renderToString(
        h(OverblikEmptyCard, {
          ...emptyBase,
          showAll: true,
          doneActions: [infoAction, taskAction],
        }),
      ),
    ).toContain("Alt er gennemgået 🎉");
    expect(
      renderToString(
        h(OverblikEmptyCard, {
          ...emptyBase,
          showAll: true,
          phase: "daytime_admin",
        }),
      ),
    ).toContain("Alt er pakket!");
  });

  it("shows 4 Vis alle filter pills (Alle, Skoletaske, Opgaver, Info) and passes doneActions to Hero", () => {
    const html = renderToString(
      h(OverblikTab, {
        todayIso: "2026-11-26",
        now: "2026-11-26T19:00:00+01:00",
        defaultShowAll: true,
        actions: [
          packAction,
          taskAction,
          infoAction,
          makeAction({
            id: "d-set",
            child: "Alma",
            type: "aendring",
            title: "Mødetid flyttet til kl. 09:00",
          }),
        ],
        checkedIds: ["d-set"],
        presence: [],
        lunchMenus: [],
        selectedChild: "ALL",
        showTomorrow: true,
        copiedBox: null,
        onToggleChecked: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
        onOpenIntake: vi.fn(),
      }),
    );
    expect(html).toContain("Alle (3)");
    expect(html).toContain("Taske (1)");
    expect(html).toContain("Opgaver (1)");
    expect(html).toContain("Info (1)");
    expect(html).toContain("3 tilbage · 1 set");
  });

  it("sends distinct Pakket, Set, and Udført tomorrow notifications without 'i X's taske' on Set/Udført", async () => {
    const TODAY = "2026-11-26";
    const TOMORROW = "2026-11-27";
    const { bridge, notifications } = createFakeAulaBridge();
    const base = buildDemoState(TODAY);

    await syncWidgetAndNotifications(
      {
        ...base,
        actions: [
          makeAction({
            id: "n-pack",
            child: "Alma",
            date: TOMORROW,
            type: "husk",
            title: "Husk frugt og drikkedunk",
          }),
          makeAction({
            id: "n-set",
            child: "Emil",
            date: TOMORROW,
            type: "husk",
            title: "Fotograf på skolen",
          }),
        ],
        checkedActionIds: [],
        notifiedActionKeys: [],
      },
      bridge,
      TODAY,
      true,
    );
    expect(notifications).toHaveLength(2);
    expect(notifications[0]?.title).toBe("🎒 Forbered til i morgen (Alma)");
    expect(notifications[0]?.body).toBe(
      "Husk frugt og drikkedunk i Almas taske",
    );
    expect(notifications[1]?.title).toBe("📌 Godt at vide til i morgen (Emil)");
    expect(notifications[1]?.body).toBe("Fotograf på skolen");

    const { bridge: b2, notifications: n2 } = createFakeAulaBridge();
    await syncWidgetAndNotifications(
      {
        ...base,
        actions: [
          makeAction({
            id: "n-task",
            child: "Freja",
            date: TOMORROW,
            type: "svarfrist",
            title: "Book skole-hjem samtale",
            deadline: TOMORROW,
          }),
        ],
        checkedActionIds: [],
        notifiedActionKeys: [],
      },
      b2,
      TODAY,
      true,
    );
    expect(n2).toHaveLength(1);
    expect(n2[0]?.title).toBe("📋 Husk inden i morgen (Freja)");
    expect(n2[0]?.body).toBe("Book skole-hjem samtale");
  });
});
