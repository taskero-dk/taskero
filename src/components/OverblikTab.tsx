import type {
  ActionCompletionKind,
  ExtractedAction,
} from "skole-parser";
import { useState } from "preact/hooks";
import {
  expandDualDateMilestones,
  unwrapActionCallback,
  unwrapBaseAction,
} from "../aula/action-milestones.ts";
import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import { resolveOverblikDaycareOnly } from "../aula/daycare-mode.ts";
import {
  extractExplicitHomeworkActions,
  useShowHomeworkPreference,
} from "../aula/homework-extractor.ts";
import { filterActionsWithNoiseProfile } from "../aula/noise-learning.ts";
import { isItemActiveUnderSamvaer } from "../aula/samvaer-schedule.ts";
import { extractSchoolDayHighlights } from "../aula/school-highlights.ts";
import { ActionCard } from "./ActionCard.tsx";
import type { ActionCardRenderOptions } from "./action-card-meta.ts";
import { BetaFeedbackNudgeBanner } from "./BetaFounderPromptCard.tsx";
import {
  CompletionUndoToast,
  useCompletionUndo,
} from "./CompletionUndoToast.tsx";
import { ManualRemindersBar } from "./ManualRemindersBar.tsx";
import {
  DemoConnectBanner,
  OverblikCircadianHeader,
  OverblikEmptyCard,
} from "./OverblikCircadianHeader.tsx";
import { OverblikFloatingActions } from "./OverblikFloatingActions.tsx";
import { OverblikHeroCard } from "./OverblikHeroCard.tsx";
import { OverblikHoldsportStrip } from "./OverblikHoldsportStrip.tsx";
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
import {
  buildOverblikSourceActions,
  filterHeroPresence,
  type OverblikTabProps,
  resolveOverblikCircadianAndSamvaer,
} from "./overblik-tab-helpers.ts";
import { SamvaerPauseBanner } from "./SamvaerPauseBanner.tsx";
import { SchoolPioneerCard } from "./SchoolPioneerCard.tsx";
import { buildOverblikActionLists } from "./week-grouping.ts";

export function OverblikTab(props: OverblikTabProps) {
  const { todayIso, checkedIds, presence, selectedChild } = props;
  const [showSharedOnChild, setShowSharedOnChild] = useState(true);
  const [streamFilter, setStreamFilter] = useState<
    "all" | ActionCompletionKind
  >("all");
  const [collapsedWeeks, setCollapsedWeeks] = useState<Record<string, boolean>>(
    {},
  );
  const [showPassedToday, setShowPassedToday] = useState(false);
  const [showPausedAnyway, setShowPausedAnyway] = useState(false);
  const checkedSet = new Set(checkedIds);
  const childMatch = (c?: string | null) =>
    doesChildFilterMatch(c, selectedChild, showSharedOnChild);
  const [showHomework, setShowHomework] = useShowHomeworkPreference();
  const hwActions = extractExplicitHomeworkActions({
    ugeplaner: props.ugeplaner ?? [],
    posts: props.posts,
    todayIso,
  });
  const matchingHomeworkCount = filterActionsWithNoiseProfile(
    hwActions,
    props.noiseProfile,
  ).visible.filter((h) => childMatch(h.child) && !checkedSet.has(h.id)).length;
  const { manualRules, sourceActions } = buildOverblikSourceActions({
    props,
    hwActions,
    showHomework,
    showPausedAnyway,
  });
  const { visible: noiseFilteredAll, suppressed: allSuppressed } =
    filterActionsWithNoiseProfile(sourceActions, props.noiseProfile);
  const childFiltered = expandDualDateMilestones(
    noiseFilteredAll.filter((a) => childMatch(a.child)),
    todayIso,
    checkedSet,
  );
  const undo = useCompletionUndo(
    childFiltered,
    checkedIds,
    props.onToggleChecked,
  );
  const suppressedForChild = allSuppressed.filter((s) =>
    childMatch(s.action.child),
  );
  const unassignedCount =
    selectedChild === "ALL"
      ? 0
      : noiseFilteredAll.filter(
          (a) => !checkedSet.has(a.id) && !a.child?.trim(),
        ).length;

  const { circadian, samvaer } = resolveOverblikCircadianAndSamvaer({
    props,
    childFiltered,
    showPausedAnyway,
  });
  const effectiveChildActions = samvaer.visibleActions;

  const visibleHighlights = extractSchoolDayHighlights({
    ugeplaner: props.ugeplaner ?? [],
    lessons: props.lessons ?? [],
    todayIso,
  }).filter(
    (h) =>
      childMatch(h.child) &&
      isItemActiveUnderSamvaer(
        props.childWeekSchedules,
        h.child,
        h.date,
        showPausedAnyway,
      ),
  );
  const highlightsByWeek = groupHighlightsByWeek(visibleHighlights);
  const focusHighlights = visibleHighlights.filter(
    (h) => h.date === circadian.focusIso,
  );
  const {
    doneActions,
    isFocusingFuture,
    passedToday,
    activePending,
    kindCounts,
    weekGroups,
  } = buildOverblikActionLists({
    childFiltered: effectiveChildActions,
    checkedSet,
    focusIso: circadian.focusIso,
    todayIso,
    streamFilter,
    highlightWeeks: highlightsByWeek.keys(),
  });
  const toggleWeek = (key: string, nextCollapsed: boolean) =>
    setCollapsedWeeks((p) => ({ ...p, [key]: nextCollapsed }));

  const childColorOrder = presence.map((p) => p.childName);
  const openSrc = unwrapActionCallback(props.onOpenActionSource);
  const canSrc = unwrapActionCallback(props.canOpenActionSource);
  const onReport = unwrapActionCallback(props.onReportAction);
  const onQuickFlag = unwrapActionCallback(props.onQuickFlagAction);
  const renderCard = (
    action: ExtractedAction,
    opts?: ActionCardRenderOptions,
  ) => (
    <ActionCard
      key={action.id}
      action={action}
      copiedBox={props.copiedBox}
      quickFlagged={Boolean(
        props.quickFlaggedIds?.includes(unwrapBaseAction(action).id),
      )}
      childColorOrder={childColorOrder}
      onCheck={undo.toggleWithUndo}
      onCopyMobilePay={props.onCopyMobilePay}
      onOpenUrl={props.onOpenUrl}
      onOpenSource={
        openSrc && (!canSrc || canSrc(action)) ? openSrc : undefined
      }
      onReport={onReport}
      onQuickFlag={onQuickFlag}
      onEditManualReminder={props.manual?.openEditByRuleId}
      embedded={opts?.embedded}
      hideDateInPill={opts?.hideDateInPill}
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

  const heroPresence = filterHeroPresence({
    presence,
    selectedChild,
    focusIso: circadian.focusIso,
    childWeekSchedules: props.childWeekSchedules,
    showPausedAnyway,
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
      <SamvaerPauseBanner
        focusIso={circadian.focusIso}
        pausedChildren={samvaer.pausedChildren}
        hiddenActionCount={samvaer.pausedActions.length}
        showAnyway={showPausedAnyway}
        onToggleShowAnyway={() => setShowPausedAnyway((v) => !v)}
      />
      <OverblikHeroCard
        todayIso={todayIso}
        showTomorrow={isFocusingFuture}
        pendingActions={circadian.activePending}
        doneCount={circadian.activeDoneActions.length}
        doneActions={circadian.activeDoneActions}
        presence={heroPresence}
        childColorOrder={childColorOrder}
        onOpenIntake={props.onOpenIntake}
        onOpenMissedReport={props.onOpenMissedReport}
        onOpenSfo={props.onOpenSfo}
        onToggleChecked={undo.toggleWithUndo}
        onOpenActionSource={openSrc}
        canOpenActionSource={canSrc}
        onOpenHighlight={props.onOpenHighlight}
        focusIsoOverride={circadian.focusIso}
        startIsoOverride={circadian.startIso}
        phaseLabel={circadian.label}
        schoolHighlights={focusHighlights}
        isDaycareOnly={isDaycareOnly}
      />
      {props.onOpenBetaSnapshotPrompt && !props.schoolPioneer && (
        <BetaFeedbackNudgeBanner
          mode={props.mode ?? "demo"}
          onOpen={props.onOpenBetaSnapshotPrompt}
        />
      )}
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
        upcomingWeekActions={effectiveChildActions}
        checkedIds={checkedIds}
        childColorOrder={childColorOrder}
        onToggleChecked={undo.toggleWithUndo}
        onOpenSource={openSrc}
        canOpenSource={canSrc}
      />

      {props.holdsport && (
        <OverblikHoldsportStrip
          holdsportState={props.holdsport.state}
          todayIso={todayIso}
          selectedChild={selectedChild}
          onRespond={(act, btn) =>
            void props.holdsport?.respondToActivity(act, btn)
          }
        />
      )}
      {props.manual && (
        <ManualRemindersBar
          rulesCount={manualRules.length}
          pausedCount={manualRules.filter((r) => r.paused).length}
          onOpenCreate={() => props.manual?.openCreateModal(selectedChild)}
          onOpenManage={() => props.manual?.openManagerSheet()}
        />
      )}

      <DoneAndMenusBar
        done={doneActions}
        lunchMenus={props.lunchMenus}
        selectedChild={selectedChild}
        showMenusAllowed={true}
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
          todayIso={todayIso}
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
                todayIso={todayIso}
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
