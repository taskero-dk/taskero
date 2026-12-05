import { setBetaWelcomeActive } from "../beta-welcome-gate.ts";
import type { TaskeroAccountState } from "../types.ts";
import { FilterIcon, FlagIcon, FlaskIcon, PlusIcon, XIcon } from "./Icons.tsx";

const trackBetaWelcomeMount = (el: HTMLDivElement | null) => {
  setBetaWelcomeActive(Boolean(el));
};

export const BETA_WELCOME_STORAGE_PREFIX = "taskero_beta_welcome_v1:";

export function isBetaOrPioneerAccount(
  account: TaskeroAccountState | null,
): boolean {
  return Boolean(
    account?.active && (account.isBetaFounder || account.schoolPioneer),
  );
}

export function shouldOpenBetaWelcomeAfterSync(params: {
  account: TaskeroAccountState | null;
  demoPreview: boolean;
  automatic?: boolean;
  storage?: Pick<Storage, "getItem"> | null;
}): boolean {
  return Boolean(
    !params.automatic &&
      shouldAutoShowBetaWelcome(
        params.account,
        params.demoPreview,
        params.storage,
      ),
  );
}

function getSafeStorage(
  custom?: Pick<Storage, "getItem" | "setItem"> | null,
): Pick<Storage, "getItem" | "setItem"> | null {
  if (custom) return custom;
  if (typeof localStorage === "undefined") return null;
  return localStorage;
}

export function shouldAutoShowBetaWelcome(
  account: TaskeroAccountState | null,
  demoPreview: boolean,
  storage?: Pick<Storage, "getItem"> | null,
): boolean {
  if (demoPreview || !isBetaOrPioneerAccount(account) || !account?.email) {
    return false;
  }
  const s = storage ?? getSafeStorage();
  if (!s) return true;
  try {
    return (
      s.getItem(
        `${BETA_WELCOME_STORAGE_PREFIX}${account.email.trim().toLowerCase()}`,
      ) !== "1"
    );
  } catch {
    return true;
  }
}

export function markBetaWelcomeSeen(
  email: string,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const clean = email.trim().toLowerCase();
  if (!clean) return;
  const s = storage ?? getSafeStorage();
  if (!s) return;
  try {
    s.setItem(`${BETA_WELCOME_STORAGE_PREFIX}${clean}`, "1");
  } catch {
    // Ignore storage quota errors
  }
}

interface BetaWelcomeModalProps {
  open: boolean;
  account: TaskeroAccountState | null;
  onClose: () => void;
  onOpenMissedReport?: () => void;
}

export function BetaWelcomeModal({
  open,
  account,
  onClose,
}: BetaWelcomeModalProps) {
  if (!open || !account) return null;

  const badgeLabel = account.schoolPioneer
    ? `Skole-pioner · ${account.schoolPioneer.schoolName}`
    : "Beta Founder · Tak for din hjælp";

  return (
    <div
      ref={trackBetaWelcomeMount}
      class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="beta-welcome-title"
        class="paper-card max-h-[90dvh] w-full max-w-lg space-y-3 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="tnum inline-flex items-center gap-1.5 rounded-full bg-ok-tint px-2.5 py-0.5 text-[11px] font-semibold uppercase text-ok-ink">
              <FlaskIcon class="h-3.5 w-3.5 shrink-0" />
              <span>{badgeLabel}</span>
            </p>
            <h2
              id="beta-welcome-title"
              class="mt-1.5 font-display text-base font-semibold tracking-[-0.012em] text-ink"
            >
              Tusind tak fordi du tester Taskero!
            </h2>
            <p class="mt-0.5 text-xs text-ink-muted">
              0 bytes Aula-data i skyen ved almindelig brug - alt analyseres
              lokalt på telefonen.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Luk"
            class="flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-xl border border-hairline bg-tinted text-ink-muted"
          >
            <XIcon class="h-4 w-4" />
          </button>
        </div>

        <p class="rounded-2xl border border-hairline bg-tinted px-3 py-2 text-xs font-medium leading-relaxed text-ink">
          Husk: Taskero er ikke en erstatning for lærernes ugeplaner og beskeder
          i Aula, men en daglig hjælper til at huske det meste i hverdagen.
        </p>

        <ul class="space-y-2 text-xs leading-relaxed text-ink-muted">
          <li class="flex items-start gap-2 rounded-2xl border border-ochre-border bg-ochre-tint px-3 py-2">
            <FlagIcon class="mt-0.5 h-3.5 w-3.5 shrink-0 text-ochre-ink" />
            <span>
              <strong class="text-ink">Rapportér fejl:</strong> Tryk{" "}
              <strong class="text-ink">•••</strong> -&gt;{" "}
              <strong class="text-ink">Rapportér</strong> på et kort ved forkert
              barn eller dato.
            </span>
          </li>
          <li class="flex items-start gap-2 rounded-2xl border border-pine-border bg-pine-soft px-3 py-2">
            <PlusIcon class="mt-0.5 h-3.5 w-3.5 shrink-0 text-pine-soft-ink" />
            <span>
              <strong class="text-ink">Overset noget?</strong> Brug{" "}
              <strong class="text-ink">+ Mangler noget?</strong> for at tilføje
              det selv og evt. give Taskero et anonymiseret hint.
            </span>
          </li>
          <li class="flex items-start gap-2 rounded-2xl border border-brand-border bg-brand-tint px-3 py-2">
            <FilterIcon class="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-tint-ink" />
            <span>
              <strong class="text-ink">Støj-filter:</strong> Skjul irrelevante
              kort (læres lokalt efter{" "}
              <strong class="text-ink">2+ gange</strong>) - kan altid ses og
              nulstilles under <strong class="text-ink">Indstillinger</strong>.
            </span>
          </li>
        </ul>

        <button
          type="button"
          onClick={onClose}
          class="min-h-[42px] w-full rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink"
        >
          Forstået - gå til Taskero ✓
        </button>
      </div>
    </div>
  );
}
