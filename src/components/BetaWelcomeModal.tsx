import type { TaskeroAccountState } from "../types.ts";
import { FilterIcon, FlagIcon, FlaskIcon, PlusIcon, XIcon } from "./Icons.tsx";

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
  onOpenMissedReport,
}: BetaWelcomeModalProps) {
  if (!open || !account) return null;

  const badgeLabel = account.schoolPioneer
    ? `Skole-pioner · ${account.schoolPioneer.schoolName}`
    : "Beta Founder · Tak for din hjælp";

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="beta-welcome-title"
        class="paper-card max-h-[90dvh] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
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
              0 bytes Aula-data i skyen ved almindelig brug — alt fra Aula
              analyseres lokalt på telefonen, og kun valgfri anonymiseret
              fejlrapportering deles, hvis du selv vælger det:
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

        <div class="space-y-2.5 text-xs leading-relaxed text-ink-muted">
          <div class="rounded-2xl border border-ochre-border bg-ochre-tint p-3">
            <p class="inline-flex items-center gap-1.5 font-semibold text-ochre-ink">
              <FlagIcon class="h-3.5 w-3.5 shrink-0" />
              <span>1. Rapportér direkte på kort &amp; ugeplaner</span>
            </p>
            <p class="mt-1">
              Står et punkt på det forkerte barn, forkert dato eller mangler en
              detalje? Tryk <strong class="text-ink">Rapportér</strong> på
              kortet i <strong class="text-ink">Overblik</strong> eller{" "}
              <strong class="text-ink">Aula</strong>. Under{" "}
              <strong class="text-ink">Indstillinger</strong> kan du også sende
              en anonymiseret uge-feedback med ét tryk.
            </p>
          </div>

          <div class="rounded-2xl border border-pine-border bg-pine-soft p-3">
            <p class="inline-flex items-center gap-1.5 font-semibold text-pine-soft-ink">
              <PlusIcon class="h-3.5 w-3.5 shrink-0" />
              <span>2. Overså Taskero noget vigtigt?</span>
            </p>
            <p class="mt-1">
              Tryk <strong class="text-ink">+ Mangler noget?</strong> øverst i{" "}
              <strong class="text-ink">Overblik</strong>. Så tilføjes tingen
              direkte til din egen huskeliste, og vi får et anonymiseret hint,
              så parseren lærer typen fremover.
            </p>
          </div>

          <div class="rounded-2xl border border-brand-border bg-brand-tint p-3">
            <p class="inline-flex items-center gap-1.5 font-semibold text-brand-tint-ink">
              <FilterIcon class="h-3.5 w-3.5 shrink-0" />
              <span>3. Sådan virker dit personlige Støj-filter</span>
            </p>
            <p class="mt-1">
              Tryk <strong class="text-ink">Støj</strong> på et kort i Overblik
              for at skjule det straks (med{" "}
              <strong class="text-ink">Fortryd</strong>). Markerer du lignende
              beskeder <strong class="text-ink">2+ gange</strong>, lærer Taskero
              mønstret lokalt på enheden og sorterer fremtidige matches fra
              automatisk. Alt kan ses og nulstilles under{" "}
              <strong class="text-ink">Indstillinger</strong>.
            </p>
          </div>
        </div>

        <div class="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            class="min-h-[42px] flex-1 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink"
          >
            Forstået — gå til Taskero ✓
          </button>
          {onOpenMissedReport && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMissedReport();
              }}
              class="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-[13px] border border-hairline bg-tinted px-3.5 py-2.5 text-xs font-semibold text-ink"
            >
              <PlusIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Mangler noget?</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
