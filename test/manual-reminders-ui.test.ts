import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it, vi } from "vitest";
import { buildDemoState } from "../src/aula/demo-fixtures.ts";
import { ActionCard } from "../src/components/ActionCard.tsx";
import { CalendarEventsTab } from "../src/components/CalendarEventsTab.tsx";
import { ManualReminderModal } from "../src/components/ManualReminderModal.tsx";
import { ManualRemindersBar } from "../src/components/ManualRemindersBar.tsx";
import { ManualRemindersSheet } from "../src/components/ManualRemindersSheet.tsx";
import { OverblikTab } from "../src/components/OverblikTab.tsx";
import { projectManualRemindersToActions } from "../src/manual/manual-reminders-projector.ts";
import type { ManualReminderRule } from "../src/manual/manual-reminders-types.ts";
import type { ManualRemindersController } from "../src/manual/useManualReminders.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-12-07"; // Monday of ISO 2026-W50 (even week)
const DEMO = buildDemoState(TODAY);

const SAMPLE_RULES: ManualReminderRule[] = [
  {
    id: "gym_rule",
    kind: "recurring",
    title: "Husk idrætstøj",
    note: "Indendørssko og drikkedunk",
    category: "medbring",
    scope: { mode: "children", childNames: ["Emil"] },
    timeHHMM: "08:00",
    recurrence: {
      cadence: "biweekly_even",
      weekdays: [1, 3], // Mon & Wed -> Dec 7, Dec 9
      startDateIso: TODAY,
      endDateIso: null,
    },
    paused: false,
    respectSamvaer: true,
    createdAt: "2026-12-07T07:00:00Z",
    updatedAt: "2026-12-07T07:00:00Z",
  },
  {
    id: "bib_oneoff",
    kind: "one_off",
    title: "Aflevér biblioteksbog",
    note: "Læsebog fra 2.A",
    category: "huskeliste",
    scope: { mode: "all" },
    dueDateIso: "2026-12-08",
    timeHHMM: null,
    recurrence: null,
    paused: false,
    respectSamvaer: true,
    createdAt: "2026-12-07T07:00:00Z",
    updatedAt: "2026-12-07T07:00:00Z",
  },
  {
    id: "paused_swim",
    kind: "recurring",
    title: "Svømmetøj",
    category: "medbring",
    scope: { mode: "children", childNames: ["Freja"] },
    recurrence: {
      cadence: "weekly",
      weekdays: [4],
      startDateIso: TODAY,
      endDateIso: null,
    },
    paused: true,
    respectSamvaer: false,
    createdAt: "2026-12-07T07:00:00Z",
    updatedAt: "2026-12-07T07:00:00Z",
  },
];

function makeFakeManualController(
  rules: ManualReminderRule[],
): ManualRemindersController {
  return {
    rules,
    modalOpen: false,
    sheetOpen: false,
    editingRule: null,
    defaultChild: null,
    openCreateModal: vi.fn(),
    openEditModal: vi.fn(),
    openEditByRuleId: vi.fn(),
    closeModal: vi.fn(),
    openManagerSheet: vi.fn(),
    closeManagerSheet: vi.fn(),
    saveDraft: vi.fn(),
    togglePause: vi.fn(),
    removeRule: vi.fn(),
  };
}

describe("manual reminders UI (Papir & Ler, Danish copy, badges & Overblik integration)", () => {
  it("renders accessible + Husk bar with active and paused counts", () => {
    const html = renderToString(
      h(ManualRemindersBar, {
        rulesCount: 3,
        pausedCount: 1,
        onOpenCreate: vi.fn(),
        onOpenManage: vi.fn(),
      }),
    );
    expect(html).toContain(">Husk<");
    expect(html).not.toContain(">+ Husk<");
    expect(html).toContain("Faste regler (3 · 1 pause)");
    expect(html).toContain("min-h-[44px]");
  });

  it("renders ManualReminderModal in create mode with 1-tap presets and edit mode with recurring ISO week info", () => {
    const createHtml = renderToString(
      h(ManualReminderModal, {
        open: true,
        todayIso: TODAY,
        childrenList: DEMO.children,
        onClose: vi.fn(),
        onSave: vi.fn(),
      }),
    );
    for (const token of [
      "Ny påmindelse",
      "Idrætstøj",
      "Svømmetøj",
      "Biblioteksbøger",
      "Madpakke / frugt",
      "Alle børn",
      "Medbring",
      "Huskeliste",
      "Betaling",
      "Svar",
      "Skema",
      "Gemmes kun lokalt på din enhed",
    ]) {
      expect(createHtml).toContain(token);
    }

    const editHtml = renderToString(
      h(ManualReminderModal, {
        open: true,
        todayIso: TODAY,
        childrenList: DEMO.children,
        childWeekSchedules: { emil: "even" },
        editingRule: SAMPLE_RULES[0],
        onClose: vi.fn(),
        onSave: vi.fn(),
        onDelete: vi.fn(),
      }),
    );
    for (const token of [
      "Rediger påmindelse",
      "Husk idrætstøj",
      "Lige uger",
      "Ulige uger",
      "Uge 50 (lige uge)",
      "Følg 7/7 samværsuge",
      "Gem ændringer",
      "Slet",
    ]) {
      expect(editHtml).toContain(token);
    }
  });

  it("renders ManualRemindersSheet empty state with quick presets and populated rules list", () => {
    const emptyHtml = renderToString(
      h(ManualRemindersSheet, {
        open: true,
        todayIso: TODAY,
        rules: [],
        onClose: vi.fn(),
        onCreateNew: vi.fn(),
        onEdit: vi.fn(),
        onTogglePause: vi.fn(),
        onDelete: vi.fn(),
      }),
    );
    expect(emptyHtml).toContain("+ Idrætstøj");
    expect(emptyHtml).toContain("+ Svømmetøj");

    const listHtml = renderToString(
      h(ManualRemindersSheet, {
        open: true,
        todayIso: TODAY,
        rules: SAMPLE_RULES,
        onClose: vi.fn(),
        onCreateNew: vi.fn(),
        onEdit: vi.fn(),
        onTogglePause: vi.fn(),
        onDelete: vi.fn(),
      }),
    );
    for (const token of [
      "Faste regler (2)",
      "Engangs-påmindelser (1)",
      "Lige uger · man &amp; ons · kl. 08:00",
      "Pauseret",
      "Genoptag",
      "Pause",
      "Viser også i 7/7 samværspause",
      "Alle børn",
    ]) {
      expect(listHtml).toContain(token);
    }
  });

  it("shows subtle Fast/Egen badge on ActionCard and hides beta-report controls in ActionCardMenu", () => {
    const projected = projectManualRemindersToActions({
      rules: SAMPLE_RULES,
      todayIso: TODAY,
      horizonDays: 7,
    });
    const recAct = projected.find((a) => a.id === "manual:gym_rule:2026-12-07");
    const oneOffAct = projected.find(
      (a) => a.id === "manual:bib_oneoff:2026-12-08",
    );
    expect(recAct).toBeDefined();
    expect(oneOffAct).toBeDefined();
    if (!recAct || !oneOffAct) return;

    const recHtml = renderToString(
      h(ActionCard, {
        action: recAct,
        copiedBox: null,
        defaultMenuOpen: true,
        onCheck: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
        onReport: vi.fn(),
        onQuickFlag: vi.fn(),
        onEditManualReminder: vi.fn(),
      }),
    );
    expect(recHtml).toContain(">Fast<");
    expect(recHtml).toContain("Fast regel (lokal)");
    expect(recHtml).toContain("Rediger påmindelse");
    expect(recHtml).toContain("Vis note / regel");
    // GDPR defense-in-depth: never expose Aula beta-reporting buttons on manual reminders
    expect(recHtml).not.toContain("Rapportér");
    expect(recHtml).not.toContain("Forkert barn");

    const oneOffHtml = renderToString(
      h(ActionCard, {
        action: oneOffAct,
        copiedBox: null,
        onCheck: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
      }),
    );
    expect(oneOffHtml).toContain(">Egen<");
  });

  it("projects manual & recurring items into Overblik Hero & WeekGroups and enforces zero legacy palette leaks", () => {
    const manual = makeFakeManualController(SAMPLE_RULES);
    const html = renderToString(
      h(OverblikTab, {
        todayIso: TODAY,
        now: "2026-12-07T07:30:00+01:00",
        actions: [],
        checkedIds: ["manual:gym_rule:2026-12-07"], // Today checked -> Wed Dec 9 stays pending!
        presence: DEMO.presence,
        childrenList: DEMO.children,
        lunchMenus: [],
        selectedChild: "ALL",
        showTomorrow: false,
        copiedBox: null,
        onToggleChecked: vi.fn(),
        onCopyMobilePay: vi.fn(),
        onOpenUrl: vi.fn(),
        onOpenIntake: vi.fn(),
        manual,
      }),
    );
    expect(html).toContain(">Husk<");
    expect(html).toContain("Aflevér biblioteksbog");
    expect(html).toContain("Husk idrætstøj");
    expect(html).toContain(">Fast<");
    expect(html).toContain(">Egen<");
    // Paused rule should not project into active cards
    expect(html).not.toContain("Svømmetøj");

    // CalendarEventsTab respects childWeekSchedules + manualReminders props
    const calHtml = renderToString(
      h(CalendarEventsTab, {
        todayIso: TODAY, // W50 (even)
        actions: [],
        manualReminders: SAMPLE_RULES,
        childWeekSchedules: { emil: "odd" }, // Emil paused in W50 -> gym_rule hidden on Dec 7/9
        selectedChild: "ALL",
      }),
    );
    expect(calHtml).toContain("Aflevér biblioteksbog");
    expect(calHtml).not.toContain("Husk idrætstøj");

    const newUiFiles = [
      "src/components/ManualRemindersBar.tsx",
      "src/components/ManualReminderFormParts.tsx",
      "src/components/ManualReminderModal.tsx",
      "src/components/ManualRemindersSheet.tsx",
    ];
    for (const rel of newUiFiles) {
      const src = readFileSync(resolve(MOBILE_ROOT, rel), "utf8");
      expect(src, rel).not.toMatch(
        /\b(?:slate|blue|indigo|sky|amber|rose|emerald|pink)-\d+|font-mono\b/,
      );
    }
  });
});
