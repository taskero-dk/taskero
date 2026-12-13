import { useEffect, useState } from "preact/hooks";
import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../auth/taskero-account-api.ts";
import { isNativeBridge, type TaskeroBridge } from "../bridge/native-bridge.ts";
import type { HoldsportController } from "../holdsport/useHoldsport.ts";
import type {
  AulaChild,
  AulaSessionStatus,
  DeviceInfo,
  StartLoginMode,
  SyncDiagnostics,
  TaskeroAccountState,
  UserNoiseProfile,
} from "../types.ts";
import type { AppUpdateController } from "../useAppUpdate.ts";
import { AppUpdateCard } from "./AppUpdateCard.tsx";
import { AulaConnectionCard } from "./AulaConnectionCard.tsx";
import {
  BetaFounderPromptCard,
  shouldShowBetaFounderCard,
} from "./BetaFounderPromptCard.tsx";
import {
  CalendarAndPushTab,
  type CalendarAndPushTabProps,
} from "./CalendarAndPushTab.tsx";
import { ClearCacheButtonAndModal } from "./ClearCacheButtonAndModal.tsx";
import {
  FamilyDisplaySettingsCard,
  type FamilyDisplaySettingsCardProps,
} from "./FamilyDisplaySettingsCard.tsx";
import { HoldsportSettingsCard } from "./HoldsportSettingsCard.tsx";
import {
  CalendarIcon,
  CheckCircleIcon,
  ChevronDownIcon,
  TrashIcon,
} from "./Icons.tsx";
import { LocalBackupCard } from "./LocalBackupCard.tsx";
import { NoiseLearningCard } from "./NoiseLearningCard.tsx";
import { PrivacyAdvancedFoldout } from "./PrivacyAdvancedFoldout.tsx";
import { PrivacyAgplFooter } from "./PrivacyAgplFooter.tsx";
import {
  TaskeroAccountCard,
  type TaskeroAccountCardProps,
} from "./TaskeroAccountCard.tsx";

interface PrivacyAndEngineTabProps {
  bridge: TaskeroBridge;
  account: TaskeroAccountState | null;
  isEntitled?: boolean;
  mode: "demo" | "live";
  session: AulaSessionStatus;
  needsReauth: boolean;
  childrenCount: number;
  syncing: boolean;
  diagnostics: SyncDiagnostics;
  noiseProfile?: UserNoiseProfile;
  appUpdate?: AppUpdateController;
  accountBusy?: boolean;
  accountError?: string | null;
  onLoginAccount?: TaskeroAccountCardProps["onLoginAccount"];
  onRefreshAccount: () => Promise<void>;
  onLogoutAccount: () => Promise<void>;
  onDeleteAccount?: () => Promise<boolean>;
  onRequestMobileSignup?: TaskeroAccountCardProps["onRequestMobileSignup"];
  onConfirmMobileSignup?: TaskeroAccountCardProps["onConfirmMobileSignup"];
  onRequestPasswordReset?: TaskeroAccountCardProps["onRequestPasswordReset"];
  onConfirmPasswordReset?: TaskeroAccountCardProps["onConfirmPasswordReset"];
  onRequestLoginCode?: TaskeroAccountCardProps["onRequestLoginCode"];
  onConfirmLoginCode?: TaskeroAccountCardProps["onConfirmLoginCode"];
  onChangePassword?: TaskeroAccountCardProps["onChangePassword"];
  onClearAccountError?: TaskeroAccountCardProps["onClearAccountError"];
  onLoginMitId: (authMode: StartLoginMode) => Promise<void>;
  onSyncNow: () => void;
  onLogout: () => Promise<void>;
  onSwitchToDemo: () => void;
  onWipeLocalData: () => Promise<void>;
  manualSlipsCount?: number;
  onClearCacheAndReload?: (clearManualSlips: boolean) => Promise<unknown>;
  autoShareNoise?: boolean;
  onToggleAutoShareNoise?: (next: boolean) => void;
  onRemoveNoiseRule: (ruleId: string) => void;
  onResetNoiseFilter: () => void;
  onOpenBetaGuide?: () => void;
  onLocalModelCleared?: () => void;
  onOpenSyncReport?: () => void;
  onOpenBetaSnapshotPrompt?: () => void;
  onSendBenchmarkBundle?: (
    anonymize: boolean,
    excludePrivate?: boolean,
    note?: string,
  ) => Promise<{ ok: boolean; reportId?: string; error?: string }>;
  calendarPush?: CalendarAndPushTabProps;
  familyDisplay?: FamilyDisplaySettingsCardProps;
  holdsport?: HoldsportController;
  aulaChildren?: AulaChild[];
}

export function PrivacyAndEngineTab({
  bridge,
  account,
  mode,
  session,
  needsReauth,
  childrenCount,
  syncing,
  diagnostics,
  noiseProfile,
  appUpdate,
  accountBusy,
  accountError,
  onLoginAccount,
  onRefreshAccount,
  onLogoutAccount,
  onDeleteAccount,
  onRequestMobileSignup,
  onConfirmMobileSignup,
  onRequestPasswordReset,
  onConfirmPasswordReset,
  onRequestLoginCode,
  onConfirmLoginCode,
  onChangePassword,
  onClearAccountError,
  onLoginMitId,
  onSyncNow,
  onLogout,
  onSwitchToDemo,
  onWipeLocalData,
  manualSlipsCount = 0,
  onClearCacheAndReload,
  autoShareNoise,
  onToggleAutoShareNoise,
  onRemoveNoiseRule,
  onResetNoiseFilter,
  onOpenBetaGuide,
  onLocalModelCleared,
  onOpenSyncReport,
  onOpenBetaSnapshotPrompt,
  onSendBenchmarkBundle,
  calendarPush,
  familyDisplay,
  holdsport,
  aulaChildren = [],
}: PrivacyAndEngineTabProps) {
  const [devInfo, setDevInfo] = useState<DeviceInfo | null>(null);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wiping, setWiping] = useState(false);
  const isAulaConnected = mode === "live" && session.connected && !needsReauth;
  const [showConnectionDetails, setShowConnectionDetails] = useState(false);

  useEffect(() => {
    void bridge.getDeviceInfo().then(setDevInfo);
  }, [session.connected]);

  useEffect(() => {
    if (!isAulaConnected) setShowConnectionDetails(false);
  }, [isAulaConnected]);

  useEffect(() => {
    const cleared = devInfo && !devInfo.modelPath;
    if (cleared && diagnostics.aiEngine.startsWith("Lokal")) {
      onLocalModelCleared?.();
    }
  }, [devInfo, diagnostics.aiEngine, onLocalModelCleared]);

  const showAulaCard = !isAulaConnected || showConnectionDetails;

  return (
    <div class="space-y-4">
      {isAulaConnected && (
        <div class="flex items-center justify-between gap-2 rounded-[20px] border border-pine-border bg-pine-soft px-4 py-3 text-pine-soft-ink">
          <div class="flex min-w-0 items-center gap-2">
            <CheckCircleIcon class="h-4 w-4 shrink-0 text-pine dark:text-ok" />
            <div class="min-w-0">
              <p class="truncate text-xs font-semibold text-ink">
                Aula forbundet ✓
              </p>
              <p class="tnum truncate text-[11px] text-pine-soft-ink">
                {childrenCount} {childrenCount === 1 ? "barn" : "børn"}
                {account?.email ? ` · ${account.email}` : " · 100 % lokalt"}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-expanded={showConnectionDetails}
            onClick={() => setShowConnectionDetails((v) => !v)}
            class="min-h-[44px] shrink-0 rounded-xl border border-pine-border bg-card px-3 py-2 text-[11px] font-semibold text-ink transition active:scale-95"
          >
            {showConnectionDetails ? "Skjul detaljer ▴" : "Vis detaljer ▾"}
          </button>
        </div>
      )}

      {showAulaCard && (
        <AulaConnectionCard
          mode={mode}
          session={session}
          needsReauth={needsReauth}
          childrenCount={childrenCount}
          lastSyncAt={diagnostics.lastSyncAt}
          syncing={syncing}
          onLoginMitId={onLoginMitId}
          onSyncNow={onSyncNow}
          onLogout={onLogout}
          onSwitchToDemo={onSwitchToDemo}
        />
      )}

      {shouldShowBetaFounderCard(account) && (
        <BetaFounderPromptCard onOpen={() => onOpenBetaSnapshotPrompt?.()} />
      )}

      {familyDisplay && <FamilyDisplaySettingsCard {...familyDisplay} />}

      {holdsport && (
        <HoldsportSettingsCard
          holdsport={holdsport}
          aulaChildren={aulaChildren}
          isNative={isNativeBridge(bridge)}
        />
      )}

      {calendarPush && (
        <details
          id="taskero-calendar-settings"
          class="paper-card group rounded-[20px] border border-hairline bg-card px-4 py-2 text-ink"
        >
          <summary class="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 font-display text-sm font-semibold tracking-[-0.012em] text-ink">
            <span class="flex min-w-0 items-center gap-2">
              <CalendarIcon class="h-4 w-4 shrink-0 text-pine dark:text-ok" />
              <span class="truncate">
                Kalender-synk, Push &amp; Hjemmeskærm-widget
              </span>
            </span>
            <span class="flex shrink-0 items-center gap-2">
              {(calendarPush.selectedCalendarId ||
                calendarPush.backgroundSyncEnabled) && (
                <span class="tnum rounded-full bg-ok-tint px-2 py-0.5 text-[11px] font-semibold text-ok-ink">
                  Aktiv
                </span>
              )}
              <ChevronDownIcon class="h-4 w-4 shrink-0 text-ink-subtle transition group-open:rotate-180" />
            </span>
          </summary>
          <div class="mt-3">
            <CalendarAndPushTab {...calendarPush} />
          </div>
        </details>
      )}

      <NoiseLearningCard
        noiseProfile={noiseProfile}
        autoShareNoise={autoShareNoise}
        onToggleAutoShareNoise={onToggleAutoShareNoise}
        onRemoveRule={onRemoveNoiseRule}
        onResetFilter={onResetNoiseFilter}
        onOpenBetaGuide={onOpenBetaGuide}
      />

      <LocalBackupCard
        bridge={bridge}
        noiseProfile={noiseProfile}
        manualSlipsCount={manualSlipsCount}
        onToggleAutoShareNoise={onToggleAutoShareNoise}
      />

      <AppUpdateCard appUpdate={appUpdate} />

      <TaskeroAccountCard
        account={account}
        accountBusy={accountBusy}
        accountError={accountError}
        onLoginAccount={onLoginAccount}
        onRefreshAccount={onRefreshAccount}
        onLogoutAccount={onLogoutAccount}
        onDeleteAccount={onDeleteAccount}
        onRequestMobileSignup={onRequestMobileSignup}
        onConfirmMobileSignup={onConfirmMobileSignup}
        onRequestPasswordReset={onRequestPasswordReset}
        onConfirmPasswordReset={onConfirmPasswordReset}
        onRequestLoginCode={onRequestLoginCode}
        onConfirmLoginCode={onConfirmLoginCode}
        onChangePassword={onChangePassword}
        onClearAccountError={onClearAccountError}
        onOpenExternalUrl={(url) => void bridge.openExternalUrl(url)}
      />

      <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
        <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
          Diagnose, Beta &amp; Data
        </p>

        <div class="flex flex-wrap items-center gap-2">
          {onClearCacheAndReload && (
            <ClearCacheButtonAndModal
              manualSlipsCount={manualSlipsCount}
              busy={syncing}
              onClearCacheAndReload={onClearCacheAndReload}
            />
          )}
          {!confirmWipe && (
            <button
              type="button"
              onClick={() => setConfirmWipe(true)}
              class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-semibold text-clay-ink"
            >
              <TrashIcon class="h-4 w-4 shrink-0" />
              <span>Slet alle lokale data</span>
            </button>
          )}
        </div>

        {confirmWipe && (
          <div class="space-y-2.5 rounded-2xl border border-clay-border bg-clay-tint p-3 text-xs text-ink">
            <p class="font-semibold text-clay-ink">
              Er du sikker? Alle lokale Aula-data, huskelister og din session på
              enheden slettes.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={wiping}
                onClick={async () => {
                  setWiping(true);
                  try {
                    await onWipeLocalData();
                    setConfirmWipe(false);
                  } finally {
                    setWiping(false);
                  }
                }}
                class="min-h-[44px] rounded-[13px] bg-clay px-3.5 py-2 font-semibold text-pine-ink disabled:opacity-50"
              >
                {wiping ? "Sletter…" : "Ja, slet alt lokalt"}
              </button>
              <button
                type="button"
                disabled={wiping}
                onClick={() => setConfirmWipe(false)}
                class="min-h-[44px] rounded-[13px] border border-hairline bg-card px-3.5 py-2 font-semibold text-ink"
              >
                Annuller
              </button>
            </div>
          </div>
        )}

        <PrivacyAdvancedFoldout
          bridge={bridge}
          devInfo={devInfo}
          diagnostics={diagnostics}
          onDeviceInfoChange={setDevInfo}
          onOpenSyncReport={onOpenSyncReport}
          onSendBenchmarkBundle={onSendBenchmarkBundle}
        />

        <p class="rounded-xl border border-hairline bg-tinted px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
          0 bytes Aula-data i skyen ved almindelig brug - kun valgfri
          anonymiseret fejlrapportering (inkl. evt. auto-deling af støj). Åben
          app-kode (AGPLv3) + MIT-parser; web-backend og modelvægte distribueres
          separat. Se{" "}
          <button
            type="button"
            onClick={() => void bridge.openExternalUrl(TASKERO_PRIVACY_URL)}
            class="font-semibold text-ink underline underline-offset-2"
          >
            Privatlivspolitik
          </button>{" "}
          og{" "}
          <button
            type="button"
            onClick={() => void bridge.openExternalUrl(TASKERO_TERMS_URL)}
            class="font-semibold text-ink underline underline-offset-2"
          >
            Vilkår
          </button>
          .
        </p>

        <PrivacyAgplFooter bridge={bridge} />
      </section>
    </div>
  );
}
