import { useEffect } from "preact/hooks";
import { buildDemoState } from "./aula/demo-fixtures.ts";
import { isIosBridge, nativeBridge } from "./bridge/native-bridge.ts";
import { AccountGateScreen } from "./components/AccountGateScreen.tsx";
import { AppModalsHost } from "./components/AppModalsHost.tsx";
import { AppUpdateBanner } from "./components/AppUpdateCard.tsx";
import { AppUpdateModal } from "./components/AppUpdateModal.tsx";
import { AulaChannelsTab } from "./components/AulaChannelsTab.tsx";
import { shouldShowBetaFounderCard } from "./components/BetaFounderPromptCard.tsx";
import { BottomDockNav } from "./components/BottomDockNav.tsx";
import { buildCalendarPushProps } from "./components/CalendarAndPushTab.tsx";
import { CalendarEventsTab } from "./components/CalendarEventsTab.tsx";
import {
  buildFamilyDisplayProps,
  openCalendarSettingsTab,
} from "./components/FamilyDisplaySettingsCard.tsx";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  XIcon,
} from "./components/Icons.tsx";
import { OverblikTab } from "./components/OverblikTab.tsx";
import { PrivacyAndEngineTab } from "./components/PrivacyAndEngineTab.tsx";
import { PullToRefreshBanner } from "./components/PullToRefreshBanner.tsx";
import { SyncProgressBanner } from "./components/SyncProgressBanner.tsx";
import { TopHeader } from "./components/TopHeader.tsx";
import { WebBundleUpdateBanner } from "./components/WebBundleUpdateBanner.tsx";
import { sendTestPackNotification } from "./controller-action-helpers.ts";
import { useAppUpdate } from "./useAppUpdate.ts";
import { useBetaFeedbackPrompt } from "./useBetaFeedbackPrompt.ts";
import { useTaskeroController } from "./useTaskeroController.ts";

export function App() {
  const c = useTaskeroController();
  const { state, acct } = c;
  const appUpdate = useAppUpdate(
    nativeBridge,
    acct.isEntitled,
    Boolean(acct.account?.token),
  );
  const betaPrompt = useBetaFeedbackPrompt({
    bridge: nativeBridge,
    enabled: !acct.loading && (acct.isEntitled || acct.demoPreview),
  });

  useEffect(() => {
    if (typeof document === "undefined") return;
    const bg = c.isDark ? "#141210" : "#F8F5EE";
    document.documentElement.style.backgroundColor = bg;
    document.getElementById("taskero-theme-color")?.setAttribute("content", bg);
  }, [c.isDark]);

  if (acct.loading) {
    return (
      <div class="flex min-h-dvh items-center justify-center bg-canvas text-xs font-semibold text-ink-muted">
        Indlæser Taskero…
      </div>
    );
  }

  if (!acct.isEntitled && !acct.demoPreview) {
    return (
      <AccountGateScreen
        account={acct.account}
        isEntitled={acct.isEntitled}
        isIos={isIosBridge(nativeBridge)}
        busy={acct.busy}
        error={acct.error}
        onLogin={acct.login}
        onRefresh={acct.refresh}
        onLogout={acct.logout}
        onOpenExternalUrl={(url) => void nativeBridge.openExternalUrl(url)}
        onOpenDemoPreview={() => acct.setDemoPreview(true)}
        onRequestPasswordReset={acct.requestPasswordReset}
        onConfirmPasswordReset={acct.confirmPasswordReset}
        onRequestLoginCode={acct.requestLoginCode}
        onConfirmLoginCode={acct.confirmLoginCode}
        onRequestMobileSignup={acct.requestMobileSignup}
        onConfirmMobileSignup={acct.confirmMobileSignup}
        onChangePassword={acct.changePassword}
        onDeleteAccount={async () => {
          const deleted = await acct.deleteAccount();
          if (deleted) await c.handleWipeAll();
          return deleted;
        }}
        onClearError={acct.clearError}
      />
    );
  }

  const st = appUpdate.status?.state;
  const hasSettingsAlert =
    c.needsReauth ||
    st === "available" ||
    st === "browser_opened" ||
    st === "ready_to_install" ||
    st === "needs_install_permission";
  return (
    <div class="min-h-dvh overflow-x-clip bg-canvas pb-32 text-ink">
      <TopHeader
        mode={state.mode}
        session={state.session}
        needsReauth={c.needsReauth}
        lastSyncAt={state.diagnostics.lastSyncAt}
        syncing={c.syncing}
        childrenList={state.children}
        presence={state.presence}
        selectedChild={c.selectedChild}
        showTomorrow={c.showTomorrow}
        flipReason={c.flipReason}
        isDark={c.isDark}
        activeTab={c.tab}
        todayIso={c.todayIso}
        onSelectChild={c.setSelectedChild}
        onToggleTomorrow={c.toggleTomorrow}
        onSyncNow={() => void c.handleSyncNow()}
        onReauthClick={() => void c.handleLoginMitId("oauth")}
        onToggleTheme={c.handleToggleTheme}
      />

      {acct.demoPreview && !acct.isEntitled && (
        <div class="border-b border-ochre-border bg-ochre-tint px-3 py-2 min-[380px]:px-4">
          <div class="mx-auto flex w-full max-w-xl items-center justify-between gap-2 text-xs text-ochre-ink sm:max-w-2xl sm:px-2">
            <span class="min-w-0 leading-snug">
              Demo-tilstand — Log ind med Taskero-konto for rigtig Aula &amp;
              kalender
            </span>
            <button
              type="button"
              onClick={() => acct.setDemoPreview(false)}
              class="min-h-[44px] shrink-0 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink"
            >
              Log ind
            </button>
          </div>
        </div>
      )}

      <main class="mx-auto w-full max-w-xl px-3 pt-3.5 min-[380px]:px-4 sm:max-w-2xl sm:px-6">
        <PullToRefreshBanner
          enabled={
            state.mode === "live" && state.session.connected && !c.needsReauth
          }
          syncing={c.syncing}
          onRefresh={() => void c.handleSyncNow()}
        />
        <AppUpdateBanner appUpdate={appUpdate} />
        <WebBundleUpdateBanner appUpdate={appUpdate} />
        {c.loginSuccessNotice && (
          <div class="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-pine-border bg-ok-tint px-3.5 py-2.5 text-xs font-semibold text-ok-ink">
            <span class="inline-flex min-w-0 items-center gap-2">
              <CheckCircleIcon class="h-4 w-4 shrink-0 text-ok" />
              <span class="min-w-0">{c.loginSuccessNotice}</span>
            </span>
            <button
              type="button"
              onClick={c.dismissLoginSuccess}
              aria-label="Luk"
              class="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg"
            >
              <XIcon class="h-4 w-4" />
            </button>
          </div>
        )}
        {c.needsReauth && (
          <div class="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-clay-border bg-clay-tint px-3.5 py-2.5 text-xs text-clay-ink">
            <span class="inline-flex min-w-0 items-center gap-2">
              <AlertTriangleIcon class="h-4 w-4 shrink-0 text-clay" />
              <span class="min-w-0 leading-snug">
                Aula-session udløbet — bekræft med MitID for at hente nyt.
              </span>
            </span>
            <button
              type="button"
              onClick={() => void c.handleLoginMitId("oauth")}
              class="min-h-[44px] shrink-0 rounded-xl bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink"
            >
              Log ind med MitID
            </button>
          </div>
        )}
        <SyncProgressBanner
          syncing={c.syncing}
          isFirstSync={state.mode === "demo"}
          syncStep={c.syncStep}
          syncStatusText={c.syncStatusText}
        />
        {c.bannerError && !c.needsReauth && (
          <div class="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-clay-border bg-clay-tint px-3.5 py-2.5 text-xs font-medium text-clay-ink">
            <span class="min-w-0">{c.bannerError}</span>
            <button
              type="button"
              onClick={() => c.setBannerError(null)}
              aria-label="Luk"
              class="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg"
            >
              <XIcon class="h-4 w-4" />
            </button>
          </div>
        )}

        {c.tab === "overblik" && (
          <OverblikTab
            todayIso={c.todayIso}
            actions={state.actions}
            checkedIds={state.checkedActionIds}
            presence={state.presence}
            childrenList={state.children}
            lessons={state.lessons}
            ugeplaner={state.ugeplaner}
            posts={state.posts}
            lunchMenus={state.lunchMenus}
            selectedChild={c.selectedChild}
            showTomorrow={c.showTomorrow}
            showTomorrowOverride={
              c.showTomorrow !== (c.flipReason !== "today")
                ? c.showTomorrow
                : null
            }
            eveningWindowEnabled={state.eveningWindowEnabled}
            childWeekSchedules={state.childWeekSchedules}
            copiedBox={c.copiedBox}
            quickFlaggedIds={c.quickFlaggedIds}
            noiseProfile={state.noiseProfile}
            noiseToast={c.noiseToast}
            onToggleChecked={c.handleToggleChecked}
            onCopyMobilePay={c.handleCopyMobilePay}
            onOpenUrl={(url) => void nativeBridge.openExternalUrl(url)}
            onOpenIntake={c.openBlankIntake}
            onOpenMissedReport={() => c.setMissedModalOpen(true)}
            onOpenSfo={c.openSfoForChild}
            onOpenMenu={c.openMenuSource}
            onOpenActionSource={c.openActionSource}
            canOpenActionSource={c.canOpenActionSource}
            onOpenHighlight={c.openHighlightSource}
            onReportAction={c.openActionReport}
            onQuickFlagAction={c.handleQuickFlagAction}
            onUndoNoiseToast={c.handleUndoLastNoise}
            onShareNoiseToast={() => void c.handleShareLastNoise()}
            canShareNoiseToast={Boolean(acct.account?.token)}
            onDismissNoiseToast={c.dismissNoiseToast}
            onRestoreSuppressed={c.handleRestoreSuppressed}
            mode={state.mode}
            isEntitled={acct.isEntitled && !c.syncing}
            onConnectMitId={() => c.setTab("privatliv")}
            schoolPioneer={acct.account?.schoolPioneer ?? null}
            onSendWeeklyPioneerFeedback={c.handleSendWeeklyPioneerFeedback}
            onOpenBetaSnapshotPrompt={
              shouldShowBetaFounderCard(acct.account)
                ? betaPrompt.openPrompt
                : undefined
            }
            holdsport={c.holdsport}
            manual={c.manual}
          />
        )}

        {c.tab === "aula" && (
          <AulaChannelsTab
            todayIso={c.todayIso}
            childrenList={state.children}
            presence={state.presence}
            sfoHistory={state.sfoHistory}
            activeSubTab={c.aulaSubTab}
            focusRequest={c.aulaFocusRequest}
            onChangeSubTab={c.handleChangeAulaSubTab}
            ugeplaner={state.ugeplaner}
            threads={state.threads}
            posts={state.posts}
            lessons={state.lessons}
            meetings={state.meetings}
            birthdays={state.birthdays}
            seenKeys={state.seenItemKeys}
            selectedChild={c.selectedChild}
            forceShowSfoTab={Boolean(state.forceShowSfoTab)}
            onMarkSeen={(keys) =>
              c.updateState((prev) => ({
                ...prev,
                seenItemKeys: [...new Set([...prev.seenItemKeys, ...keys])],
              }))
            }
            onClearSeen={() =>
              c.updateState((prev) => ({ ...prev, seenItemKeys: [] }))
            }
            onScanAttachment={c.handleScanAttachment}
            onOpenUrl={(url) => void nativeBridge.openExternalUrl(url)}
            onReportUgeplan={c.openUgeplanReport}
            onReportThread={c.openThreadReport}
            onReportPost={c.openPostReport}
            actions={state.actions}
            attachmentTextCache={state.attachmentTextCache}
            actionSourceMap={state.actionSourceMap}
            onOpenSource={c.openChannelSource}
          />
        )}

        {c.tab === "kalender" && (
          <CalendarEventsTab
            todayIso={c.todayIso}
            actions={state.actions}
            manualReminders={c.manual.rules}
            childWeekSchedules={state.childWeekSchedules}
            checkedActionIds={state.checkedActionIds}
            meetings={state.meetings}
            birthdays={state.birthdays}
            holdsportState={c.holdsport.state}
            noiseProfile={state.noiseProfile}
            selectedChild={c.selectedChild}
            autoCalendarSync={state.autoCalendarSync}
            selectedCalendarId={state.selectedCalendarId}
            lastCalendarSyncResult={state.lastCalendarSyncResult}
            onOpenActionSource={c.openActionSource}
            canOpenActionSource={c.canOpenActionSource}
            onOpenCalendarSettings={() => openCalendarSettingsTab(c.setTab)}
          />
        )}

        {c.tab === "privatliv" && (
          <PrivacyAndEngineTab
            bridge={nativeBridge}
            account={acct.account}
            isEntitled={acct.isEntitled}
            mode={state.mode}
            session={state.session}
            needsReauth={c.needsReauth}
            childrenCount={state.children.length}
            syncing={c.syncing}
            diagnostics={state.diagnostics}
            noiseProfile={state.noiseProfile}
            appUpdate={appUpdate}
            accountError={acct.error}
            onRefreshAccount={async () => {
              await acct.refresh();
            }}
            onLogoutAccount={acct.logout}
            onDeleteAccount={async () => {
              const deleted = await acct.deleteAccount();
              if (deleted) await c.handleWipeAll();
              return deleted;
            }}
            onOpenAccountGate={() => acct.setDemoPreview(false)}
            onLoginMitId={c.handleLoginMitId}
            onSyncNow={() => void c.handleSyncNow()}
            onLogout={c.handleLogout}
            onSwitchToDemo={() =>
              c.setState((prev) => ({
                ...buildDemoState(c.todayIso),
                noiseProfile: prev.noiseProfile,
              }))
            }
            onWipeLocalData={c.handleWipeAll}
            manualSlipsCount={state.manualActions.length}
            onClearCacheAndReload={c.handleClearCacheAndReload}
            autoShareNoise={c.autoShareNoise}
            onToggleAutoShareNoise={c.setAutoShareNoise}
            onRemoveNoiseRule={c.handleRemoveNoiseRule}
            onResetNoiseFilter={c.handleResetNoiseFilter}
            onOpenBetaGuide={c.openBetaWelcome}
            onLocalModelCleared={() =>
              state.diagnostics.aiEngine.startsWith("Lokal") &&
              c.updateState((prev) => ({
                ...prev,
                diagnostics: {
                  ...prev.diagnostics,
                  aiEngine: "Dansk Hybrid-motor",
                },
              }))
            }
            onOpenSyncReport={c.openSyncReport}
            onOpenBetaSnapshotPrompt={betaPrompt.openPrompt}
            onSendBenchmarkBundle={c.handleSendBenchmarkBundle}
            onSendWeeklyPioneerFeedback={c.handleSendWeeklyPioneerFeedback}
            familyDisplay={buildFamilyDisplayProps(c)}
            holdsport={c.holdsport}
            aulaChildren={state.children}
            calendarPush={{
              ...buildCalendarPushProps(c, nativeBridge),
              onSendTestPush: () =>
                sendTestPackNotification(nativeBridge, state),
            }}
          />
        )}
      </main>
      <AppModalsHost
        controller={c}
        bridge={nativeBridge}
        betaPrompt={betaPrompt}
      />
      <AppUpdateModal appUpdate={appUpdate} />
      <BottomDockNav
        activeTab={c.tab}
        hasSettingsAlert={hasSettingsAlert}
        onSelectTab={c.setTab}
        onClearAulaFocus={c.clearAulaFocus}
      />
    </div>
  );
}
