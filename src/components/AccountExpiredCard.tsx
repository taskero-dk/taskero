import type { TaskeroAccountState } from "../types.ts";
import { DeleteAccountButtonAndModal } from "./DeleteAccountButtonAndModal.tsx";
import { ExternalLinkIcon, FlaskIcon, RefreshIcon } from "./Icons.tsx";

export interface AccountExpiredCardProps {
  account: TaskeroAccountState;
  isIos: boolean;
  isPlayChannel: boolean;
  busy: boolean;
  error: string | null;
  onRefresh: () => Promise<TaskeroAccountState | null>;
  onLogout: () => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onOpenDemoPreview: () => void;
  onDeleteAccount?: () => Promise<boolean>;
}

/** Expired account screen for mobile AccountGateScreen (Apple 3.1.1 & Play safe). */
export function AccountExpiredCard({
  account,
  isIos,
  isPlayChannel,
  busy,
  error,
  onRefresh,
  onLogout,
  onOpenExternalUrl,
  onOpenDemoPreview,
  onDeleteAccount,
}: AccountExpiredCardProps) {
  const suppressExternalLinks = isIos || isPlayChannel;
  return (
    <section class="paper-card space-y-4 rounded-[22px] border border-clay-border bg-card p-5">
      <div class="flex items-center justify-between gap-2">
        <span class="rounded-full bg-clay-tint px-3 py-1 text-[11px] font-semibold text-clay-ink">
          {account.isBetaFounder ? "Beta-adgang udløbet" : "Adgang udløbet"}
        </span>
        <span class="tnum text-[11px] font-medium text-ink-muted">
          {account.expiresAt.slice(0, 10)}
        </span>
      </div>

      <div>
        <h2 class="font-display break-all text-base font-semibold tracking-[-0.012em] text-ink">
          {account.email}
        </h2>
        <p class="mt-1 text-xs leading-relaxed text-ink-muted">
          {suppressExternalLinks
            ? `Din adgang udløb den ${account.expiresAt.slice(0, 10)}. Aula-synkronisering er sat på pause, indtil kontoen er aktiv igen. Tryk 'Tjek adgang igen' bagefter, eller udforsk Demo-tilstand nedenfor.`
            : `Din adgang udløb den ${account.expiresAt.slice(0, 10)}. Forny adgangen på taskero.dk for at fortsætte Aula-synkronisering, eller prøv Demo-tilstand.`}
        </p>
      </div>

      <div class="space-y-2">
        {!isIos && !isPlayChannel && (
          <button
            type="button"
            onClick={() => onOpenExternalUrl("https://taskero.dk/#pris")}
            class="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-brand px-4 py-3 text-xs font-semibold text-brand-ink transition active:scale-[0.99]"
          >
            <span>Forny / vælg abonnement på taskero.dk</span>
            <ExternalLinkIcon class="h-4 w-4 shrink-0" />
          </button>
        )}

        <button
          type="button"
          disabled={busy}
          onClick={() => void onRefresh()}
          class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-4 py-2.5 text-xs font-semibold text-ink transition active:scale-[0.99] disabled:opacity-50"
        >
          <RefreshIcon
            class={`h-4 w-4 shrink-0 ${busy ? "animate-spin" : ""}`}
          />
          <span>{busy ? "Tjekker…" : "Tjek adgang igen"}</span>
        </button>

        <button
          type="button"
          onClick={onOpenDemoPreview}
          class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-card px-4 py-2.5 text-xs font-semibold text-ink-muted transition active:scale-[0.99]"
        >
          <FlaskIcon class="h-[18px] w-[18px] shrink-0" />
          <span>Se interaktiv demo uden konto</span>
        </button>

        <button
          type="button"
          disabled={busy}
          onClick={() => void onLogout()}
          class="w-full rounded-xl px-3 py-2 text-xs font-semibold text-ink-muted underline-offset-2 hover:underline"
        >
          Log ud / skift konto
        </button>

        <div class="flex justify-center pt-1">
          <DeleteAccountButtonAndModal
            email={account.email}
            busy={busy}
            error={error}
            onDeleteAccount={onDeleteAccount ?? (async () => false)}
          />
        </div>
      </div>
    </section>
  );
}
