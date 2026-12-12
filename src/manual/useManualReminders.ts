import { useEffect, useState } from "preact/hooks";
import { syncWidgetAndNotifications } from "../aula/sync-helpers.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { TaskeroAppState } from "../types.ts";
import {
  deleteManualReminder,
  loadManualReminders,
  subscribeManualReminders,
  togglePauseManualReminder,
  upsertManualReminder,
} from "./manual-reminders-storage.ts";
import type {
  ManualReminderDraft,
  ManualReminderRule,
} from "./manual-reminders-types.ts";

export interface ManualRemindersController {
  rules: ManualReminderRule[];
  modalOpen: boolean;
  sheetOpen: boolean;
  editingRule: ManualReminderRule | null;
  defaultChild: string | null;
  openCreateModal: (defaultChild?: string) => void;
  openEditModal: (rule: ManualReminderRule) => void;
  openEditByRuleId: (ruleId: string) => void;
  closeModal: () => void;
  openManagerSheet: () => void;
  closeManagerSheet: () => void;
  saveDraft: (draft: ManualReminderDraft) => void;
  togglePause: (ruleId: string) => void;
  removeRule: (ruleId: string) => void;
}

/** Manages local manual/recurring reminders state, modal/sheet visibility, and widget sync. */
export function useManualReminders(params: {
  bridge: TaskeroBridge;
  getState: () => TaskeroAppState;
  todayIso: string;
}): ManualRemindersController {
  const { bridge, getState, todayIso } = params;
  const [rules, setRules] = useState<ManualReminderRule[]>(() =>
    loadManualReminders(),
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<ManualReminderRule | null>(
    null,
  );
  const [defaultChild, setDefaultChild] = useState<string | null>(null);

  useEffect(() => subscribeManualReminders(setRules), []);

  function syncWidget() {
    void syncWidgetAndNotifications(getState(), bridge, todayIso, false);
  }

  return {
    rules,
    modalOpen,
    sheetOpen,
    editingRule,
    defaultChild,
    openCreateModal: (child?: string) => {
      setEditingRule(null);
      setDefaultChild(child && child !== "ALL" ? child : null);
      setModalOpen(true);
    },
    openEditModal: (rule: ManualReminderRule) => {
      setEditingRule(rule);
      setDefaultChild(null);
      setSheetOpen(false);
      setModalOpen(true);
    },
    openEditByRuleId: (ruleId: string) => {
      const hit = loadManualReminders().find((r) => r.id === ruleId);
      if (!hit) return;
      setEditingRule(hit);
      setDefaultChild(null);
      setSheetOpen(false);
      setModalOpen(true);
    },
    closeModal: () => {
      setModalOpen(false);
      setEditingRule(null);
    },
    openManagerSheet: () => setSheetOpen(true),
    closeManagerSheet: () => setSheetOpen(false),
    saveDraft: (draft: ManualReminderDraft) => {
      upsertManualReminder(draft);
      setModalOpen(false);
      setEditingRule(null);
      syncWidget();
    },
    togglePause: (ruleId: string) => {
      togglePauseManualReminder(ruleId);
      syncWidget();
    },
    removeRule: (ruleId: string) => {
      deleteManualReminder(ruleId);
      if (editingRule?.id === ruleId) {
        setModalOpen(false);
        setEditingRule(null);
      }
      syncWidget();
    },
  };
}
