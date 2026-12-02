import {
  type ActionCompletionKind,
  type ExtractedAction,
  resolveActionCompletionKind,
  type TimetableLesson,
} from "skole-parser";
import { useState } from "preact/hooks";
import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import { resolveCircadianPhase } from "../aula/circadian-rhythm.ts";
import { resolveOverblikDaycareOnly } from "../aula/daycare-mode.ts";
import {
  extractExplicitHomeworkActions,
  useShowHomeworkPreference,
} from "../aula/homework-extractor.ts";
import { filterActionsWithNoiseProfile } from "../aula/noise-learning.ts";
import {
  extractSchoolDayHighlights,
  type SchoolDayHighlight,
} from "../aula/school-highlights.ts";
import type {
  AulaChild,
  ChildPresence,
  LunchMenuNote,
  SchoolPioneerAccountStatus,
  UgeplanDocument,
  UserNoiseProfile,
} from "../types.ts";
import type { NoiseToastInfo } from "../useNoiseAndFeedback.ts";
import { ActionCard } from "./ActionCard.tsx";
import {
  CompletionUndoToast,
  useCompletionUndo,
} from "./CompletionUndoToast.tsx";
import {
  DemoConnectBanner,
  OverblikCircadianHeader,
  OverblikEmptyCard,
} from "./OverblikCircadianHeader.tsx";
import { OverblikFloatingActions } from "./OverblikFloatingActions.tsx";
import { OverblikHeroCard } from "./OverblikHeroCard.tsx";
import {
  DoneAndMenusBar,
  NoiseToastBanner,
  SuppressedNoiseSection,
} from "./OverblikSuppressedAndMenus.tsx";
import {
  groupHighlightsByWeek,
  OverblikAllWeeksSection,
  OverblikWeekGroups,
} from "./OverblikWeekGroups.tsx";
import { SchoolPioneerCard } from "./SchoolPioneerCard.tsx";
import {
  groupActionsByWeek,
  isPassedTodayOnlyAction,
  mergeHighlightWeekGroups,
} from "./week-grouping.ts";

interface OverblikTabProps {
  todayIso: string;
  actions: ExtractedAction[];
  checkedIds: string[];
  presence: ChildPresence[];
  childrenList?: AulaChild[];
  lessons?: TimetableLesson[];
  ugeplaner?: UgeplanDocument[];
  now?: Date | string | number;
  defaultShowAll?: boolean;
  lunchMenus: LunchMenuNote[];
  selectedChild: string;
  showTomorrow: boolean;
  showTomorrowOverride?: boolean | null;
  eveningWindowEnabled?: boolean;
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
  onReportAction?: (action: ExtractedAction) => void;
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
}

export function OverblikTab(props: OverblikTabProps) {
  const { todayIso, checkedIds, presence, selectedChild, showTomorrow } = props;
  const [showSharedOnChild, setShowSharedOnChild] = useState(false);
  const [streamFilter, setStreamFilter] = useState<
    "all" | ActionCompletionKind
  >("all");
  const [collapsedWeeks, setCollapsedWeeks] = useState<Record<string, boolean>>(
    {},
  );
  const [showPassedToday, setShowPassedToday] = useState(false);
  const checkedSet = new Set(checkedIds);
  const childMatch = (c?: string | null) =>
    doesChildFilterMatch(c, selectedChild, showSharedOnChild);
  const [showHomework, setShowHomework] = useShowHomeworkPreference();
  const hwActions = extractExplicitHomeworkActions({
    ugeplaner: props.ugeplaner ?? [],
    todayIso,
  });
  const matchingHomeworkCount = filterActionsWithNoiseProfile(
    hwActions,
    props.noiseProfile,
  ).visible.filter((h) => childMatch(h.child) && !checkedSet.has(h.id)).length;
  const existingIds = new Set(props.actions.map((a) => a.id));
  const sourceActions = showHomework
    ? [...props.actions, ...hwActions.filter((h) => !existingIds.has(h.id))]
    : props.actions;
  const undo = useCompletionUndo(
    sourceActions,
    checkedIds,
    props.onToggleChecked,
  );
  const { visible: noiseFilteredAll, suppressed: allSuppressed } =
    filterActionsWithNoiseProfile(sourceActions, props.noiseProfile);
  const childFiltered = noiseFilteredAll.filter((a) => childMatch(a.child));
  const suppressedForChild = allSuppressed.filter((s) =>
    childMatch(s.action.child),
  );
  const unassignedCount =
    selectedChild === "ALL"
      ? 0
      : noiseFilteredAll.filter(
          (a) => !checkedSet.has(a.id) && !a.child?.trim(),
        ).length;

  const circadian = resolveCircadianPhase({
    now: props.now,
    todayIso,
    presence,
    lessons: props.lessons,
    actions: childFiltered,
    doneIds: checkedIds,
    showTomorrowOverride:
      props.showTomorrowOverride === null
        ? undefined
        : (props.showTomorrowOverride ?? showTomorrow),
    eveningWindowEnabled: props.eveningWindowEnabled,
  });

  const pending = childFiltered
    .filter((a) => !checkedSet.has(a.id))
    .sort((a, b) =>
      (a.date ?? a.deadline ?? "9").localeCompare(b.date ?? b.deadline ?? "9"),
    );
  const doneActions = childFiltered.filter((a) => checkedSet.has(a.id));
  const isFocusingFuture = circadian.focusIso > todayIso;
  const passedToday = isFocusingFuture
    ? pending.filter((a) => isPassedTodayOnlyAction(a, todayIso))
    : [];
  const activePending = isFocusingFuture
    ? pending.filter((a) => !isPassedTodayOnlyAction(a, todayIso))
    : pending;
  const kindCounts = { pakket: 0, udfoert: 0, set: 0 };
  for (const a of activePending)
    kindCounts[resolveActionCompletionKind(a)] += 1;
  const streamPending =
    streamFilter === "all"
      ? activePending
      : activePending.filter(
          (a) => resolveActionCompletionKind(a) === streamFilter,
        );
  const visibleHighlights = extractSchoolDayHighlights({
    ugeplaner: props.ugeplaner ?? [],
    lessons: props.lessons ?? [],
    todayIso,
  }).filter((h) => childMatch(h.child));
  const focusHighlights = visibleHighlights.filter(
    (h) => h.date === circadian.focusIso,
  );
  const highlightsByWeek = groupHighlightsByWeek(visibleHighlights);
  const baseWeekGroups = groupActionsByWeek(streamPending, todayIso);
  const weekGroups =
    streamFilter === "all"
      ? mergeHighlightWeekGroups(
          baseWeekGroups,
          highlightsByWeek.keys(),
          todayIso,
        )
      : baseWeekGroups;
  const toggleWeek = (key: string, nextCollapsed: boolean) =>
    setCollapsedWeeks((p) => ({ ...p, [key]: nextCollapsed }));

  const childColorOrder = presence.map((p) => p.childName);
  const openSrc = props.onOpenActionSource;
  const canSrc = props.canOpenActionSource;
  const renderCard = (action: ExtractedAction) => (
    <ActionCard
      key={action.id}
      action={action}
      copiedBox={props.copiedBox}
      quickFlagged={Boolean(props.quickFlaggedIds?.includes(action.id))}
      childColorOrder={childColorOrder}
      onCheck={undo.toggleWithUndo}
      onCopyMobilePay={props.onCopyMobilePay}
      onOpenUrl={props.onOpenUrl}
      onOpenSource={
        openSrc && (!canSrc || canSrc(action)) ? openSrc : undefined
      }
      onReport={props.onReportAction}
      onQuickFlag={props.onQuickFlagAction}
    />
  );

  const hiddenInPhaseCount =
    circadian.hiddenUpcomingTasks.length + circadian.hiddenParentTasks.length;
  const isDaycareOnly = resolveOverblikDaycareOnly({
    selectedChild,
    childrenList: props.childrenList,
    lessons: props.lessons,
    ugeplaner: props.ugeplaner,
    presence,
    childFiltered,
    showSharedOnChild,
  });

  return (
    <div class="space-y-4 pb-20">
      {props.schoolPioneer && props.onSendWeeklyPioneerFeedback && (
        <SchoolPioneerCard
          pioneer={props.schoolPioneer}
          mode={props.mode ?? "demo"}
          variant="banner"
          onSendWeeklyFeedback={props.onSendWeeklyPioneerFeedback}
        />
      )}
      {props.mode === "demo" && props.isEntitled && (
        <DemoConnectBanner onConnectMitId={props.onConnectMitId} />
      )}
      <OverblikHeroCard
        todayIso={todayIso}
        showTomorrow={isFocusingFuture}
        pendingActions={circadian.activePending}
        doneCount={doneActions.length}
        doneActions={doneActions}
        presence={presence}
        childColorOrder={childColorOrder}
        onOpenIntake={props.onOpenIntake}
        onOpenMissedReport={props.onOpenMissedReport}
        onOpenSfo={props.onOpenSfo}
        onOpenActionSource={openSrc}
        canOpenActionSource={canSrc}
        onOpenHighlight={props.onOpenHighlight}
        focusIsoOverride={circadian.focusIso}
        startIsoOverride={circadian.startIso}
        phaseLabel={circadian.label}
        schoolHighlights={focusHighlights}
        isDaycareOnly={isDaycareOnly}
      />
      {props.noiseToast && (
        <NoiseToastBanner
          toast={props.noiseToast}
          onUndo={props.onUndoNoiseToast}
          onShare={props.onShareNoiseToast}
          canShare={props.canShareNoiseToast}
          onDismiss={props.onDismissNoiseToast}
        />
      )}
      <OverblikCircadianHeader
        circadian={circadian}
        selectedChild={selectedChild}
        upcomingWeekActions={childFiltered}
        checkedIds={checkedIds}
        childColorOrder={childColorOrder}
        onToggleChecked={undo.toggleWithUndo}
        onOpenSource={openSrc}
        canOpenSource={canSrc}
      />

      <DoneAndMenusBar
        done={doneActions}
        lunchMenus={props.lunchMenus}
        selectedChild={selectedChild}
        showMenusAllowed={
          circadian.phase !== "night_calm" || Boolean(props.defaultShowAll)
        }
        showHomework={showHomework}
        matchingHomeworkCount={matchingHomeworkCount}
        unassignedCount={unassignedCount}
        showSharedOnChild={showSharedOnChild}
        onToggleSharedOnChild={() => setShowSharedOnChild((v) => !v)}
        onToggleHomework={() => setShowHomework(!showHomework)}
        onToggleChecked={undo.toggleWithUndo}
        onOpenMenu={props.onOpenMenu}
      />

      {activePending.length > 0 || passedToday.length > 0 ? (
        <OverblikAllWeeksSection
          activePendingCount={activePending.length}
          kindCounts={kindCounts}
          streamFilter={streamFilter}
          onSelectStreamFilter={setStreamFilter}
          weekGroups={weekGroups}
          highlightsByWeek={highlightsByWeek}
          collapsedWeeks={collapsedWeeks}
          onToggleWeek={toggleWeek}
          passedToday={passedToday}
          showPassedToday={showPassedToday}
          onTogglePassedToday={() => setShowPassedToday((v) => !v)}
          renderCard={renderCard}
          onOpenHighlight={props.onOpenHighlight}
          isDaycareOnly={isDaycareOnly}
        />
      ) : (
        <>
          <OverblikEmptyCard
            showAll={false}
            phase={circadian.phase}
            hiddenInPhaseCount={hiddenInPhaseCount}
            unassignedCount={unassignedCount}
            doneActions={circadian.activeDoneActions}
            todayIso={todayIso}
            focusIso={circadian.focusIso}
            isDaycareOnly={isDaycareOnly}
          />
          {weekGroups.length > 0 && (
            <div class="space-y-3">
              <OverblikWeekGroups
                groups={weekGroups}
                highlightsByWeek={highlightsByWeek}
                collapsedWeeks={collapsedWeeks}
                onToggleWeek={toggleWeek}
                renderCard={renderCard}
                onOpenHighlight={props.onOpenHighlight}
                isDaycareOnly={isDaycareOnly}
              />
            </div>
          )}
        </>
      )}

      <SuppressedNoiseSection
        suppressed={suppressedForChild}
        onRestore={props.onRestoreSuppressed}
        onOpenSource={props.onOpenActionSource}
        canOpenSource={props.canOpenActionSource}
      />

      <CompletionUndoToast toast={undo.toast} onUndo={undo.undo} />
      <OverblikFloatingActions
        onOpenIntake={props.onOpenIntake}
        onOpenMissedReport={props.onOpenMissedReport}
        compact={undo.toast ? true : undefined}
      />
    </div>
  );
}
