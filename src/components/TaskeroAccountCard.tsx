import { useState } from "preact/hooks";
import type { TaskeroAccountState } from "../types.ts";
import { ArrowRightIcon } from "./Icons.tsx";

export function TaskeroAccountCard({
  account,
  isEntitled,
  onRefreshAccount,
  onLogoutAccount,
  onOpenAccountGate,
}: {
  account: TaskeroAccountState | null;
  isEntitled: boolean;
  onRefreshAccount: () => Promise<void>;
  onLogoutAccount: () => Promise<void>;
  onOpenAccountGate: () => void;
}) {
  const [acctBusy, setAcctBusy] = useState(false);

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
