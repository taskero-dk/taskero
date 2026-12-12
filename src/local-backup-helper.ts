import { dedupeActions, type ExtractedAction } from "skole-parser";
import {
  readShowHomeworkPreference,
  writeShowHomeworkPreference,
} from "./aula/homework-extractor.ts";
import {
  type NoiseProfileWithRestored,
  normalizeNoiseProfile,
} from "./aula/noise-learning.ts";
import {
  applyUiThemePreference,
  syncWidgetAndNotifications,
  todayInCopenhagen,
} from "./aula/sync-helpers.ts";
import {
  dedupeSoftManualActions,
  loadPersistedState,
  savePersistedStateAsync,
} from "./aula/sync-state-persistence.ts";
import {
  readAutoShareNoisePref,
  writeAutoShareNoisePref,
} from "./auth/beta-report-telemetry.ts";
import { scrubSensitiveCredentials } from "./auth/bundle-anonymizer.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import {
  applyHoldsportBackupPrefs,
  buildHoldsportBackupPrefs,
  type LocalBackupHoldsportPrefs,
  sanitizeHoldsportBackupPrefs,
} from "./holdsport/holdsport-backup-prefs.ts";
import {
  loadManualReminders,
  mergeManualRemindersFromBackup,
  sanitizeManualRemindersList,
  saveManualReminders,
} from "./manual/manual-reminders-storage.ts";
import type { ManualReminderRule } from "./manual/manual-reminders-types.ts";
import type { TaskeroAppState } from "./types.ts";

export type {
  LocalBackupHoldsportPrefs,
  LocalBackupHoldsportProfileLink,
} from "./holdsport/holdsport-backup-prefs.ts";

export interface LocalBackupSettings {
  eveningWindowEnabled: boolean;
  backgroundSyncEnabled: boolean;
  autoCalendarSync: boolean;
  showHomework: boolean;
  autoShareNoise: boolean;
  theme: "light" | "dark";
}

export interface LocalBackupPayload {
  schemaVersion: 1;
  app: "taskero-mobile";
  exportedAt: string;
  noiseProfile: NoiseProfileWithRestored;
  manualActions: ExtractedAction[];
  manualReminders?: ManualReminderRule[];
  holdsportPrefs?: LocalBackupHoldsportPrefs;
  settings: LocalBackupSettings;
}

export interface LiveBackupHooks {
  getState: () => TaskeroAppState;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
  setAutoShareNoise?: (next: boolean) => void;
}

let liveHooks: LiveBackupHooks | null = null;

/** Registers active controller hooks for live backup export/import (returns unregister). */
export function registerLiveBackupHooks(hooks: LiveBackupHooks): () => void {
  liveHooks = hooks;
  return () => {
    if (liveHooks === hooks) liveHooks = null;
  };
}

/** Returns live app state if controller is mounted, else null. */
export function getRegisteredLiveState(): TaskeroAppState | null {
  return liveHooks ? liveHooks.getState() : null;
}

function readThemeSetting(): "light" | "dark" {
  try {
    if (typeof localStorage !== "undefined") {
      if (localStorage.getItem("taskero-mobile-theme-v2") === "dark") {
        return "dark";
      }
    }
    if (
      typeof document !== "undefined" &&
      document.documentElement.classList.contains("dark")
    ) {
      return "dark";
    }
  } catch {
    // Ignore storage access errors
  }
  return "light";
}

function sanitizeManualActionForBackup(a: ExtractedAction): ExtractedAction {
  const safeUrl = a.url ? scrubSensitiveCredentials(a.url) : null;
  return {
    id: a.id,
    ...(a.child ? { child: a.child } : {}),
    source: a.source,
    date: a.date,
    deadline: a.deadline,
    type: a.type,
    title: scrubSensitiveCredentials(a.title),
    timePlace: a.timePlace ? scrubSensitiveCredentials(a.timePlace) : null,
    rsvpPhone: a.rsvpPhone,
    mobilePayBox: a.mobilePayBox,
    amountDkk: a.amountDkk,
    url: safeUrl === "[holdsport-url]" ? null : safeUrl,
    quote: scrubSensitiveCredentials(a.quote),
    prepLeadDays: a.prepLeadDays,
    smsRsvpHref: a.smsRsvpHref,
  };
}

/** Builds a portable local backup object covering noise filter, manual slips/reminders, Holdsport prefs, and settings (zero credentials). */
export function buildLocalBackupPayload(params?: {
  state?: TaskeroAppState;
  noiseProfile?: NoiseProfileWithRestored;
  nowIso?: string;
}): LocalBackupPayload {
  const base = params?.state ?? liveHooks?.getState() ?? loadPersistedState();
  const noiseProfile = normalizeNoiseProfile(
    params?.noiseProfile ?? base.noiseProfile,
  );
  const manualActions = dedupeSoftManualActions(base.manualActions ?? []).map(
    sanitizeManualActionForBackup,
  );
  const holdsportPrefs = buildHoldsportBackupPrefs();
  return {
    schemaVersion: 1,
    app: "taskero-mobile",
    exportedAt: params?.nowIso ?? new Date().toISOString(),
    noiseProfile,
    manualActions,
    manualReminders: loadManualReminders(),
    ...(holdsportPrefs ? { holdsportPrefs } : {}),
    settings: {
      eveningWindowEnabled: Boolean(base.eveningWindowEnabled),
      backgroundSyncEnabled: Boolean(base.backgroundSyncEnabled),
      autoCalendarSync: Boolean(base.autoCalendarSync),
      showHomework: readShowHomeworkPreference(),
      autoShareNoise: readAutoShareNoisePref(),
      theme: readThemeSetting(),
    },
  };
}

function isValidManualAction(val: unknown): val is ExtractedAction {
  if (!val || typeof val !== "object") return false;
  const r = val as Record<string, unknown>;
  return (
    typeof r.id === "string" &&
    r.id.trim().length > 0 &&
    typeof r.title === "string" &&
    r.title.trim().length > 0 &&
    typeof r.quote === "string" &&
    typeof r.source === "string" &&
    typeof r.type === "string"
  );
}

/** Parses and validates a JSON backup string exported from Taskero mobile. */
export function parseLocalBackupJson(
  rawJson: string,
): { ok: true; backup: LocalBackupPayload } | { ok: false; error: string } {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return { ok: false, error: "Indsæt eller vælg en backup-fil (.json)." };
  }
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(trimmed) as Record<string, unknown>;
  } catch {
    return {
      ok: false,
      error: "Ugyldig JSON-fil. Tjek at hele teksten kom med.",
    };
  }
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.app !== "taskero-mobile" ||
    parsed.schemaVersion !== 1
  ) {
    return {
      ok: false,
      error: "Filen genkendes ikke som en Taskero-backup.",
    };
  }
  const rawNoise = parsed.noiseProfile as NoiseProfileWithRestored | undefined;
  const noiseProfile = normalizeNoiseProfile(
    rawNoise && typeof rawNoise === "object" ? rawNoise : undefined,
  );
  const manualActions = Array.isArray(parsed.manualActions)
    ? dedupeSoftManualActions(
        parsed.manualActions.filter(isValidManualAction),
      ).map(sanitizeManualActionForBackup)
    : [];
  const manualReminders = sanitizeManualRemindersList(parsed.manualReminders);
  const holdsportPrefs = sanitizeHoldsportBackupPrefs(parsed.holdsportPrefs);
  const rawSettings = (parsed.settings ?? {}) as Record<string, unknown>;
  const settings: LocalBackupSettings = {
    eveningWindowEnabled: rawSettings.eveningWindowEnabled !== false,
    backgroundSyncEnabled: rawSettings.backgroundSyncEnabled !== false,
    autoCalendarSync: Boolean(rawSettings.autoCalendarSync),
    showHomework: rawSettings.showHomework !== false,
    autoShareNoise: Boolean(rawSettings.autoShareNoise),
    theme: rawSettings.theme === "dark" ? "dark" : "light",
  };
  return {
    ok: true,
    backup: {
      schemaVersion: 1,
      app: "taskero-mobile",
      exportedAt:
        typeof parsed.exportedAt === "string" ? parsed.exportedAt : "",
      noiseProfile,
      manualActions,
      ...(manualReminders.length > 0 ? { manualReminders } : {}),
      ...(holdsportPrefs ? { holdsportPrefs } : {}),
      settings,
    },
  };
}

/** Applies a validated backup payload to state, storage preferences, and native bridge. */
export function mergeBackupIntoState(
  prev: TaskeroAppState,
  backup: LocalBackupPayload,
): TaskeroAppState {
  const mergedManual = dedupeSoftManualActions([
    ...(prev.manualActions ?? []),
    ...backup.manualActions,
  ]);
  const manualIds = new Set(mergedManual.map((m) => m.id));
  const mergedActions = dedupeActions([
    ...mergedManual,
    ...(prev.actions ?? []).filter((a) => !manualIds.has(a.id)),
  ]);
  const nextSourceMap = { ...(prev.actionSourceMap ?? {}) };
  for (const m of mergedManual) {
    if (!nextSourceMap[m.id]) nextSourceMap[m.id] = "manual";
  }
  return {
    ...prev,
    noiseProfile: backup.noiseProfile,
    manualActions: mergedManual,
    actions: mergedActions,
    actionSourceMap: nextSourceMap,
    eveningWindowEnabled: backup.settings.eveningWindowEnabled,
    backgroundSyncEnabled: backup.settings.backgroundSyncEnabled,
    autoCalendarSync: backup.settings.autoCalendarSync,
  };
}

export async function applyLocalBackup(params: {
  backup: LocalBackupPayload;
  bridge?: TaskeroBridge;
  onToggleAutoShareNoise?: (next: boolean) => void;
}): Promise<{ summary: string }> {
  const { backup, bridge, onToggleAutoShareNoise } = params;
  writeShowHomeworkPreference(backup.settings.showHomework);
  writeAutoShareNoisePref(backup.settings.autoShareNoise);
  onToggleAutoShareNoise?.(backup.settings.autoShareNoise);
  liveHooks?.setAutoShareNoise?.(backup.settings.autoShareNoise);
  applyUiThemePreference(backup.settings.theme === "dark");
  const importedReminders = backup.manualReminders ?? [];
  if (importedReminders.length > 0) {
    saveManualReminders(
      mergeManualRemindersFromBackup(loadManualReminders(), importedReminders),
    );
  }
  if (backup.holdsportPrefs) {
    applyHoldsportBackupPrefs(backup.holdsportPrefs);
  }

  if (liveHooks) {
    liveHooks.updateState((prev) => {
      const next = mergeBackupIntoState(prev, backup);
      if (bridge) {
        void syncWidgetAndNotifications(
          next,
          bridge,
          todayInCopenhagen(),
          false,
        );
      }
      return next;
    });
  } else {
    const next = mergeBackupIntoState(loadPersistedState(), backup);
    await savePersistedStateAsync(next, bridge);
  }

  const ruleCount = backup.noiseProfile.learnedRules.length;
  const slipCount = backup.manualActions.length;
  const reminderPart =
    importedReminders.length > 0
      ? `, ${importedReminders.length} ${importedReminders.length === 1 ? "husketing" : "husketing/regler"}`
      : "";
  return {
    summary: `Gendannet: ${ruleCount} ${ruleCount === 1 ? "støjregel" : "støjregler"}, ${slipCount} ${slipCount === 1 ? "seddel" : "sedler"}${reminderPart} og indstillinger ✓`,
  };
}
