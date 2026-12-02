import type { TaskeroAccountState } from "../types.ts";
import { FlaskIcon } from "./Icons.tsx";

/** Returns true for Beta Founder accounts that are not already Skole-pioner accounts. */
export function shouldShowBetaFounderCard(
  account: TaskeroAccountState | null | undefined,
): boolean {
  if (!account) return false;
  const legacy = account as TaskeroAccountState & {
    betaFounder?: boolean;
    schoolPioneer?: { id?: string; schoolCode?: string } | null;
  };
  const isBeta = Boolean(account.isBetaFounder ?? legacy.betaFounder);
  const hasPioneer = Boolean(
    account.schoolPioneer?.schoolCode ||
      legacy.schoolPioneer?.id ||
      account.schoolPioneer,
  );
  return isBeta && !hasPioneer;
}

/** Top-level non-collapsed Indstillinger card opening the 1-tap Beta-snapshot modal. */
export function BetaFounderPromptCard({ onOpen }: { onOpen: () => void }) {
  return (
    <section class="paper-card space-y-2.5 rounded-[20px] border border-ochre-border bg-ochre-tint p-4 text-ink">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] uppercase text-ochre-ink">
            Beta-feedback · 1 tryk
          </p>
          <h2 class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink">
            Send ugens Aula-snapshot
          </h2>
          <p class="mt-0.5 text-xs leading-relaxed text-ink-muted">
            Del anonymiseret teknisk diagnose af synk og komme/gå-status direkte
            med ét tryk.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpen}
        class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink transition"
      >
        <FlaskIcon class="h-4 w-4 shrink-0" />
        <span>Åbn beta-snapshot (1 tryk)</span>
      </button>
    </section>
  );
}
