import { useEffect, useState } from "preact/hooks";
import {
  type AulaBindOverlapStatus,
  readStoredAulaOverlapStatus,
} from "../auth/aula-bind-client.ts";
import type { HouseholdTaskeroAccountState } from "../auth/taskero-account-api.ts";
import {
  isIosBridge,
  isPlayChannelDeviceInfo,
  nativeBridge,
} from "../bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../types.ts";
import { DeleteAccountButtonAndModal } from "./DeleteAccountButtonAndModal.tsx";
import { ArrowRightIcon, ExternalLinkIcon } from "./Icons.tsx";

export type TaskeroCardAccount = TaskeroAccountState &
  Partial<
    Pick<
      HouseholdTaskeroAccountState,
      "householdRole" | "householdOwnerEmail" | "canInvitePartner"
    >
  >;

export function TaskeroAccountCard({
  account,
  isEntitled,
  accountError,
  onRefreshAccount,
  onLogoutAccount,
  onDeleteAccount,
  onOpenAccountGate,
  isIos,
  isPlayChannel: isPlayChannelProp,
  onOpenExternalUrl,
  overlapStatus,
}: {
  account: TaskeroCardAccount | null;
  isEntitled: boolean;
  accountError?: string | null;
  onRefreshAccount: () => Promise<void>;
  onLogoutAccount: () => Promise<void>;
  onDeleteAccount?: () => Promise<boolean>;
  onOpenAccountGate: () => void;
  isIos?: boolean;
  isPlayChannel?: boolean;
  onOpenExternalUrl?: (url: string) => void;
  overlapStatus?: AulaBindOverlapStatus | null;
}) {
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
  const suppressExternalLinks =
    resolvedIsIos || (isPlayChannelProp ?? detectedPlayChannel);
  const openExternal =
    onOpenExternalUrl ??
    ((url: string) => void nativeBridge.openExternalUrl(url));
  const resolvedOverlap =
    overlapStatus !== undefined ? overlapStatus : readStoredAulaOverlapStatus();
  const hasHouseholdInfo = Boolean(
    account?.householdRole || account?.canInvitePartner,
  );

  return (
    <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
            Taskero-konto &amp; Adgang
          </p>
          <h2 class="break-all font-display text-base font-semibold tracking-[-0.012em] text-ink">
            {account ? account.email : "Demo uden Taskero-konto"}
          </h2>
        </div>
        <span
          class={`tnum shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            isEntitled
              ? "bg-ok-tint text-ok-ink"
              : account
                ? "border border-clay-border bg-clay-tint text-clay-ink"
                : "border border-ochre-border bg-ochre-tint text-ochre-ink"
          }`}
        >
          {isEntitled
            ? account?.planLabel || "Aktiv"
            : account
              ? "Udløbet"
              : "Demo"}
        </span>
      </div>

      {account ? (
        <div class="space-y-2.5 text-xs text-ink-muted">
          <p>
            {account.isBetaFounder
              ? account.isLifetime
                ? "Fuld gratis adgang som Beta Founder"
                : "Fuld gratis adgang t.o.m. "
              : "Adgang gyldig t.o.m. "}
            {!(account.isBetaFounder && account.isLifetime) && (
              <strong class="tnum font-semibold text-ink">
                {account.expiresAt.slice(0, 10)}
              </strong>
            )}{" "}
            · Aula og børnedata deles aldrig med serveren.
          </p>
          {hasHouseholdInfo && (
            <div class="space-y-1.5 rounded-2xl border border-hairline bg-tinted px-3 py-2.5 text-[11px] leading-relaxed text-ink-muted">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <span class="font-semibold text-ink">
                  {account?.householdRole === "partner"
                    ? "Husstand: Partner"
                    : "Husstand: Ejer"}
                </span>
                {account?.householdRole === "partner" &&
                  account.householdOwnerEmail && (
                    <span class="break-all text-ink-subtle">
                      Delt med {account.householdOwnerEmail}
                    </span>
                  )}
              </div>
              <p>
                Delt abonnement - Pakket ✓ og sedler er lokale pr. telefon (brug
                fælles kalender til delte aftaler).
              </p>
              {account?.canInvitePartner &&
                account.householdRole !== "partner" &&
                (suppressExternalLinks ? (
                  <p class="text-ink-subtle">
                    Du kan invitere en husstandspartner via din konto i
                    webbrowseren.
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() => openExternal("https://taskero.dk/#konto")}
                    class="inline-flex items-center gap-1 font-semibold text-brand-tint-ink underline underline-offset-2"
                  >
                    <span>Invitér partner</span>
                    <ExternalLinkIcon class="h-3.5 w-3.5 shrink-0" />
                  </button>
                ))}
            </div>
          )}
          {(resolvedOverlap === "none" ||
            resolvedOverlap === "pending_owner") && (
            <p class="rounded-xl border border-hairline bg-tinted px-3 py-2 text-[11px] leading-relaxed text-ink-subtle">
              {resolvedOverlap === "none"
                ? "Aula-kobling: denne konto ejer husstandens Aula-forbindelse."
                : "Aula-kobling afventer bekræftelse fra husstandsejerens konto."}
            </p>
          )}
          <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
            <button
              type="button"
              disabled={acctBusy}
              onClick={async () => {
                setAcctBusy(true);
                try {
                  await onRefreshAccount();
                } finally {
                  setAcctBusy(false);
                }
              }}
              class="min-h-[42px] rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
            >
              Tjek status
            </button>
            <button
              type="button"
              disabled={acctBusy}
              onClick={() => void onLogoutAccount()}
              class="min-h-[42px] rounded-[13px] border border-clay-border bg-clay-tint px-3 py-2 text-xs font-semibold text-clay-ink"
            >
              Log ud af konto
            </button>
          </div>
          {onDeleteAccount && (
            <div class="pt-0.5">
              <DeleteAccountButtonAndModal
                email={account.email}
                busy={acctBusy}
                error={accountError}
                onDeleteAccount={onDeleteAccount}
              />
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpenAccountGate}
          class="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[13px] bg-brand px-4 py-2.5 text-xs font-semibold text-brand-ink"
        >
          <span>Log ind med Taskero-konto</span>
          <ArrowRightIcon class="h-4 w-4 shrink-0" />
        </button>
      )}
    </section>
  );
}
