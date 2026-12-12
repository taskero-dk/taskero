import type {
  ExtractedAction,
  TimetableLesson,
} from "skole-parser";
import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import {
  type CircadianPhaseResult,
  resolveCircadianPhase,
} from "../aula/circadian-rhythm.ts";
import {
  type ChildWeekScheduleMap,
  getChildWeekSchedule,
  isChildActiveInIsoWeek,
  resolveSamvaerFilterState,
  type SamvaerFilterResult,
} from "../aula/samvaer-schedule.ts";
import type { SchoolDayHighlight } from "../aula/school-highlights.ts";
import type { BetaReportReasonCode } from "../aula/telemetry-types.ts";
import { mapHoldsportToActions } from "../holdsport/holdsport-mapper.ts";
import type { HoldsportController } from "../holdsport/useHoldsport.ts";
import {
  mergeActionsWithManualReminders,
  projectManualRemindersToActions,
} from "../manual/manual-reminders-projector.ts";
import { loadManualReminders } from "../manual/manual-reminders-storage.ts";
import type { ManualReminderRule } from "../manual/manual-reminders-types.ts";
import type { ManualRemindersController } from "../manual/useManualReminders.ts";
import type {
  AulaChild,
  AulaPostItem,
  ChildPresence,
  LunchMenuNote,
  SchoolPioneerAccountStatus,
  UgeplanDocument,
  UserNoiseProfile,
} from "../types.ts";
import type { NoiseToastInfo } from "../useNoiseAndFeedback.ts";

export interface OverblikTabProps {
  todayIso: string;
  actions: ExtractedAction[];
  checkedIds: string[];
  presence: ChildPresence[];
  childrenList?: AulaChild[];
  lessons?: TimetableLesson[];
  ugeplaner?: UgeplanDocument[];
  posts?: AulaPostItem[];
  now?: Date | string | number;
  defaultShowAll?: boolean;
  lunchMenus: LunchMenuNote[];
  selectedChild: string;
  showTomorrow: boolean;
  showTomorrowOverride?: boolean | null;
  eveningWindowEnabled?: boolean;
  childWeekSchedules?: ChildWeekScheduleMap;
  copiedBox: string | null;
  quickFlaggedIds?: string[];
  noiseProfile?: UserNoiseProfile;
  noiseToast?: NoiseToastInfo | null;
  onToggleChecked: (id: string) => void;
  onCopyMobilePay: (box: string) => void;
  onOpenUrl: (url: string) => void;
  onOpenIntake: () => void;
  onOpenMissedReport?: () => void;
  onOpenSfo?: (childName: string) => void;
  onOpenMenu?: (menu: LunchMenuNote) => void;
  onOpenActionSource?: (action: ExtractedAction) => void;
  canOpenActionSource?: (action: ExtractedAction) => boolean;
  onOpenHighlight?: (highlight: SchoolDayHighlight) => void;
  onReportAction?: (
    action: ExtractedAction,
    initialReasonCode?: BetaReportReasonCode,
  ) => void;
  onQuickFlagAction?: (
    action: ExtractedAction,
    reasonCode: "noise" | "wrong_child",
  ) => void;
  onUndoNoiseToast?: () => void;
  onShareNoiseToast?: () => void;
  canShareNoiseToast?: boolean;
  onDismissNoiseToast?: () => void;
  onRestoreSuppressed?: (actionId: string) => void;
  mode?: "demo" | "live";
  isEntitled?: boolean;
  onConnectMitId?: () => void;
  schoolPioneer?: SchoolPioneerAccountStatus | null;
  onSendWeeklyPioneerFeedback?: (
    anonymize: boolean,
    note?: string,
  ) => Promise<{ ok: boolean; reportId?: string; error?: string }>;
  onOpenBetaSnapshotPrompt?: () => void;
  holdsport?: HoldsportController;
  manual?: ManualRemindersController;
  manualRules?: readonly ManualReminderRule[];
}

/** Combines Aula, Holdsport, explicit homework, and local manual reminders without duplicate IDs. */
export function buildOverblikSourceActions(params: {
  props: OverblikTabProps;
  hwActions: ExtractedAction[];
  showHomework: boolean;
  showPausedAnyway: boolean;
}): {
  manualRules: readonly ManualReminderRule[];
  sourceActions: ExtractedAction[];
} {
  const { props, hwActions, showHomework, showPausedAnyway } = params;
  const existingIds = new Set(props.actions.map((a) => a.id));
  const holdsportActions = mapHoldsportToActions(
    props.holdsport?.state,
    props.todayIso,
  ).filter((h) => !existingIds.has(h.id));
  const mergedBase = [...props.actions, ...holdsportActions];
  const mergedIds = new Set(mergedBase.map((a) => a.id));
  const baseWithHw = showHomework
    ? [...mergedBase, ...hwActions.filter((h) => !mergedIds.has(h.id))]
    : mergedBase;
  const manualRules =
    props.manual?.rules ?? props.manualRules ?? loadManualReminders();
  const manualProjected = projectManualRemindersToActions({
    rules: manualRules,
    todayIso: props.todayIso,
    childWeekSchedules: props.childWeekSchedules,
    includeSamvaerPaused: true,
    showPausedAnyway,
    checkedIds: props.checkedIds,
  });
  return {
    manualRules,
    sourceActions: mergeActionsWithManualReminders(baseWithHw, manualProjected),
  };
}

/** Filters Hero SFO presence pills by selected child and active 7/7 samvær week. */
export function filterHeroPresence(params: {
  presence: readonly ChildPresence[];
  selectedChild: string;
  focusIso: string;
  childWeekSchedules?: ChildWeekScheduleMap;
  showPausedAnyway: boolean;
}): ChildPresence[] {
  return params.presence.filter(
    (p) =>
      doesChildFilterMatch(p.childName, params.selectedChild, false) &&
      (params.showPausedAnyway ||
        isChildActiveInIsoWeek(
          getChildWeekSchedule(
            params.childWeekSchedules,
            p.childName,
            p.childId,
          ),
          params.focusIso,
        )),
  );
}

/** Resolves circadian focus day alongside non-destructive 7/7 samvær week filtering. */
export function resolveOverblikCircadianAndSamvaer(params: {
  props: OverblikTabProps;
  childFiltered: ExtractedAction[];
  showPausedAnyway: boolean;
}): { circadian: CircadianPhaseResult; samvaer: SamvaerFilterResult } {
  const { props, childFiltered, showPausedAnyway } = params;
  const circadianBase = {
    now: props.now,
    todayIso: props.todayIso,
    presence: props.presence,
    lessons: props.lessons,
    doneIds: props.checkedIds,
    showTomorrowOverride:
      props.showTomorrowOverride === null
        ? undefined
        : (props.showTomorrowOverride ?? props.showTomorrow),
    eveningWindowEnabled: props.eveningWindowEnabled,
  };
  const baseCircadian = resolveCircadianPhase({
    ...circadianBase,
    actions: childFiltered,
  });
  const samvaer = resolveSamvaerFilterState({
    actions: childFiltered,
    childrenList: props.childrenList,
    presence: props.presence,
    selectedChild: props.selectedChild,
    focusIso: baseCircadian.focusIso,
    schedules: props.childWeekSchedules,
    overrideShowAll: showPausedAnyway,
  });
  const circadian =
    samvaer.pausedActions.length > 0 && !showPausedAnyway
      ? resolveCircadianPhase({
          ...circadianBase,
          actions: samvaer.visibleActions,
        })
      : baseCircadian;
  return { circadian, samvaer };
}
