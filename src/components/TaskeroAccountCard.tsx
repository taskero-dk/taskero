import { useEffect, useState } from "preact/hooks";
import {
  isIosBridge,
  isPlayChannelDeviceInfo,
  nativeBridge,
} from "../bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../types.ts";
import { DeleteAccountButtonAndModal } from "./DeleteAccountButtonAndModal.tsx";
import { ChevronDownIcon } from "./Icons.tsx";
import { MobilePasswordResetCard } from "./MobilePasswordResetCard.tsx";
import { OptionalAccountAuthPanel } from "./OptionalAccountAuthPanel.tsx";

export type TaskeroCardAccount = TaskeroAccountState;

export interface TaskeroAccountCardProps {
  account: TaskeroCardAccount | null;
  accountBusy?: boolean;
  accountError?: string | null;
  defaultOpen?: boolean;
  initialAuthView?: "signup" | "password";
  onLoginAccount?: (email: string, password: string) => Promise<void>;
  onRefreshAccount: () => Promise<void>;
  onLogoutAccount: () => Promise<void>;
  onDeleteAccount?: () => Promise<boolean>;
  onRequestMobileSignup?: (email: string) => Promise<string | null>;
  onConfirmMobileSignup?: (email: string, code: string) => Promise<boolean>;
  onRequestPasswordReset?: (email: string) => Promise<string | null>;
  onConfirmPasswordReset?: (
    email: string,
    code: string,
    newPassword: string,
  ) => Promise<boolean>;
  onRequestLoginCode?: (email: string) => Promise<string | null>;
  onConfirmLoginCode?: (email: string, code: string) => Promise<boolean>;
  onChangePassword?: (
    currentPassword: string,
    newPassword: string,
  ) => Promise<boolean>;
  onClearAccountError?: () => void;
  isIos?: boolean;
  isPlayChannel?: boolean;
  onOpenExternalUrl?: (url: string) => void;
}

/** Discreet, collapsed optional Taskero account foldout inside Indstillinger (2C). */
export function TaskeroAccountCard({
  account,
  accountBusy = false,
  accountError,
  defaultOpen = false,
  initialAuthView = "signup",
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
  isIos,
  isPlayChannel: isPlayChannelProp,
  onOpenExternalUrl,
}: TaskeroAccountCardProps) {
  const [acctBusy, setAcctBusy] = useState(false);
  const [detectedPlayChannel, setDetectedPlayChannel] = useState(false);
  const resolvedIsIos = isIos ?? isIosBridge(nativeBridge);

  useEffect(() => {
    if (isPlayChannelProp !== undefined || resolvedIsIos) return;
    let active = true;
    void nativeBridge
      .getDeviceInfo()
      .then((info) => {
        if (active && isPlayChannelDeviceInfo(info)) {
          setDetectedPlayChannel(true);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isPlayChannelProp, resolvedIsIos]);

  const isPlayChannel = isPlayChannelProp ?? detectedPlayChannel;
  const hideBetaApkCopy = resolvedIsIos || isPlayChannel;
  const openExternal =
    onOpenExternalUrl ??
    ((url: string) => void nativeBridge.openExternalUrl(url));
  const busy = acctBusy || accountBusy;

  return (
    <details
      id="taskero-optional-account"
      open={defaultOpen || Boolean(account?.mustChangePassword)}
      class="paper-card group rounded-[20px] border border-hairline bg-card px-4 py-2 text-ink"
    >
      <summary class="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 font-display text-sm font-semibold tracking-[-0.012em] text-ink">
        <span class="min-w-0 truncate">
          Valgfri Taskero-konto (ikke påkrævet)
        </span>
        <span class="flex shrink-0 items-center gap-2">
          <span
            class={`tnum rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              account
                ? "bg-ok-tint text-ok-ink"
                : "border border-hairline bg-tinted text-ink-muted"
            }`}
          >
            {account ? "Logget ind" : "Valgfri"}
          </span>
          <ChevronDownIcon class="h-4 w-4 shrink-0 text-ink-subtle transition group-open:rotate-180" />
        </span>
      </summary>

      <div class="mt-3 space-y-3 pb-2">
        <p class="rounded-xl border border-hairline bg-tinted px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
          {hideBetaApkCopy
            ? "Taskero er 100 % gratis og kræver ingen konto. En valgfri konto bruges kun til frivillige e-mailopdateringer eller eksisterende sessioner."
            : "Taskero er 100 % gratis og kræver ingen konto. En valgfri konto bruges kun til Android beta-opdateringer før Google Play eller frivillige e-mailopdateringer."}
        </p>

        {account ? (
          account.mustChangePassword && onChangePassword ? (
            <MobilePasswordResetCard
              mode="must_change"
              email={account.email}
              busy={busy}
              error={accountError ?? null}
              onClearError={onClearAccountError}
              onChangePassword={onChangePassword}
              onLogout={onLogoutAccount}
            />
          ) : (
            <div class="space-y-2.5 text-xs text-ink-muted">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <p class="break-all font-display text-sm font-semibold tracking-[-0.012em] text-ink">
                  {account.email}
                </p>
                <span class="tnum shrink-0 rounded-full bg-ok-tint px-2.5 py-0.5 text-[11px] font-semibold text-ok-ink">
                  Gratis konto
                </span>
              </div>
              <p>
                Almindelig brug af Taskero kræver ingen konto - Aula og
                børnedata deles aldrig med serveren.
              </p>
              <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setAcctBusy(true);
                    try {
                      await onRefreshAccount();
                    } finally {
                      setAcctBusy(false);
                    }
                  }}
                  class="min-h-[42px] rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink disabled:opacity-50"
                >
                  Tjek status
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onLogoutAccount()}
                  class="min-h-[42px] rounded-[13px] border border-clay-border bg-clay-tint px-3 py-2 text-xs font-semibold text-clay-ink disabled:opacity-50"
                >
                  Log ud af konto
                </button>
              </div>
              {onDeleteAccount && (
                <div class="pt-0.5">
                  <DeleteAccountButtonAndModal
                    email={account.email}
                    busy={busy}
                    error={accountError}
                    onDeleteAccount={onDeleteAccount}
                  />
                </div>
              )}
            </div>
          )
        ) : (
          <OptionalAccountAuthPanel
            initialAuthView={initialAuthView}
            isIos={resolvedIsIos}
            isPlayChannel={isPlayChannel}
            busy={busy}
            error={accountError ?? null}
            onLogin={onLoginAccount}
            onOpenExternalUrl={openExternal}
            onRequestMobileSignup={onRequestMobileSignup}
            onConfirmMobileSignup={onConfirmMobileSignup}
            onRequestPasswordReset={onRequestPasswordReset}
            onConfirmPasswordReset={onConfirmPasswordReset}
            onRequestLoginCode={onRequestLoginCode}
            onConfirmLoginCode={onConfirmLoginCode}
            onClearError={onClearAccountError}
          />
        )}
      </div>
    </details>
  );
}
