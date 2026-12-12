import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { BetaFeedbackPromptController } from "../useBetaFeedbackPrompt.ts";
import type { useTaskeroController } from "../useTaskeroController.ts";
import { BetaReportModal } from "./BetaReportModal.tsx";
import { BetaSnapshotPromptModal } from "./BetaSnapshotPromptModal.tsx";
import { BetaWelcomeModal } from "./BetaWelcomeModal.tsx";
import { IntakeModal } from "./IntakeModal.tsx";
import { ManualReminderModal } from "./ManualReminderModal.tsx";
import { ManualRemindersSheet } from "./ManualRemindersSheet.tsx";
import { MissedActionModal } from "./MissedActionModal.tsx";
import { SourceMessageModal } from "./SourceMessageModal.tsx";

export interface AppModalsHostProps {
  controller: ReturnType<typeof useTaskeroController>;
  bridge: TaskeroBridge;
  betaPrompt?: BetaFeedbackPromptController;
}

export function AppModalsHost({
  controller: c,
  bridge,
  betaPrompt,
}: AppModalsHostProps) {
  const { state, acct } = c;
  return (
    <>
      <IntakeModal
        open={c.intakeOpen}
        childrenList={state.children}
        bridge={bridge}
        initialText={c.intakeInitialText}
        sourceLabel={c.intakeSourceLabel}
        defaultChild={c.intakeDefaultChild}
        autoExtract={c.intakeAutoExtract}
        requestNonce={c.intakeRequestNonce}
        onClose={c.closeIntake}
        onExtractDrafts={c.handleExtractSlipDrafts}
        onConfirmDrafts={c.handleConfirmSlipDrafts}
      />

      <BetaReportModal
        target={c.reportTarget}
        childrenList={state.children}
        accountToken={acct.account?.token ?? null}
        bridge={bridge}
        onNoiseReported={c.applyNoiseFromModal}
        onClose={() => c.setReportTarget(null)}
      />

      <MissedActionModal
        open={c.missedModalOpen}
        state={state}
        defaultDateIso={c.todayIso}
        accountToken={acct.account?.token ?? null}
        onClose={() => c.setMissedModalOpen(false)}
        onSubmit={c.handleSubmitMissedAction}
      />

      <BetaWelcomeModal
        open={c.betaWelcomeOpen}
        account={acct.account}
        onClose={c.dismissBetaWelcome}
        onOpenMissedReport={() => c.setMissedModalOpen(true)}
      />

      {betaPrompt && (
        <BetaSnapshotPromptModal
          open={betaPrompt.open}
          onClose={betaPrompt.closePrompt}
          onSendSnapshot={c.handleSendBenchmarkBundle}
        />
      )}

      <SourceMessageModal
        source={c.sourceView}
        bridge={bridge}
        mode={state.mode}
        sessionConnected={state.session.connected}
        apiVersion={state.session.lastApiVersion}
        onClose={c.closeSourceView}
        onJumpToAula={c.jumpToAula}
        onOpenUrl={(url) => void bridge.openExternalUrl(url)}
        onScanAttachment={c.handleScanAttachment}
        onThreadDetailLoaded={c.handleThreadDetailLoaded}
      />

      <ManualReminderModal
        open={c.manual.modalOpen}
        todayIso={c.todayIso}
        childrenList={state.children}
        childWeekSchedules={state.childWeekSchedules}
        editingRule={c.manual.editingRule}
        defaultChild={c.manual.defaultChild}
        onClose={c.manual.closeModal}
        onSave={c.manual.saveDraft}
        onDelete={c.manual.removeRule}
      />

      <ManualRemindersSheet
        open={c.manual.sheetOpen}
        todayIso={c.todayIso}
        rules={c.manual.rules}
        onClose={c.manual.closeManagerSheet}
        onCreateNew={() => {
          c.manual.closeManagerSheet();
          c.manual.openCreateModal(c.selectedChild);
        }}
        onQuickAddPreset={c.manual.saveDraft}
        onEdit={c.manual.openEditModal}
        onTogglePause={c.manual.togglePause}
        onDelete={c.manual.removeRule}
      />
    </>
  );
}
