import { useEffect, useState } from "preact/hooks";
import {
  isPlayChannelDeviceInfo,
  nativeBridge,
} from "../bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../types.ts";
import { DeleteAccountButtonAndModal } from "./DeleteAccountButtonAndModal.tsx";
import {
  ArrowRightIcon,
  ExternalLinkIcon,
  FlaskIcon,
  RefreshIcon,
  TaskeroMarkIcon,
} from "./Icons.tsx";
import { MobileLoginCodeCard } from "./MobileLoginCodeCard.tsx";
import { MobilePasswordResetCard } from "./MobilePasswordResetCard.tsx";

interface AccountGateScreenProps {
  account: TaskeroAccountState | null;
  isEntitled: boolean;
  isIos?: boolean;
  isPlayChannel?: boolean;
  busy: boolean;
  error: string | null;
  onLogin: (email: string, password: string) => Promise<void>;
  onRefresh: () => Promise<TaskeroAccountState | null>;
  onLogout: () => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onOpenDemoPreview: () => void;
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
  onDeleteAccount?: () => Promise<boolean>;
  onClearError?: () => void;
}

export function AccountGateScreen({
  account,
  isEntitled,
  isIos = false,
  isPlayChannel: isPlayChannelProp,
  busy,
  error,
  onLogin,
  onRefresh,
  onLogout,
  onOpenExternalUrl,
  onOpenDemoPreview,
  onRequestPasswordReset = async () => null,
  onConfirmPasswordReset = async () => false,
  onRequestLoginCode = async () => null,
  onConfirmLoginCode = async () => false,
  onChangePassword = async () => false,
  onDeleteAccount,
  onClearError,
}: AccountGateScreenProps) {
  const [email, setEmail] = useState(account?.email ?? "");
  const [password, setPassword] = useState("");
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [showLoginCode, setShowLoginCode] = useState(false);
  const [detectedPlayChannel, setDetectedPlayChannel] = useState(false);
  useEffect(() => {
    if (isPlayChannelProp !== undefined || isIos) return;
    let active = true;
    void nativeBridge
      .getDeviceInfo()
      .then((info) => {
        if (active && isPlayChannelDeviceInfo(info))
          setDetectedPlayChannel(true);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isPlayChannelProp, isIos]);
  const isPlayChannel = isPlayChannelProp ?? detectedPlayChannel;
  const suppressExternalLinks = isIos || isPlayChannel;
  const mustChangePassword = Boolean(account?.mustChangePassword);
  const isExpired = Boolean(account && !isEntitled && !mustChangePassword);

  function handleSubmit(e: Event) {
    e.preventDefault();
    void onLogin(email, password);
  }

  return (
    <div class="flex min-h-dvh flex-col justify-center bg-canvas px-4 py-6 text-ink">
      <div class="mx-auto w-full max-w-md space-y-5">
        <div class="flex items-center gap-3">
          <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-brand text-brand-ink shadow-xs">
            <TaskeroMarkIcon class="h-7 w-7" />
          </span>
          <div>
            <h1 class="font-display text-[22px] font-semibold tracking-[-0.012em] text-ink">
              Taskero
            </h1>
            <p class="text-xs text-ink-muted">
              Skoletaske + Ro · Lokal MitID &amp; on-device AI
            </p>
          </div>
        </div>

        {mustChangePassword && account ? (
          <MobilePasswordResetCard
            mode="must_change"
            email={account.email}
            busy={busy}
            error={error}
            onClearError={onClearError}
            onChangePassword={onChangePassword}
            onLogout={onLogout}
          />
        ) : isExpired && account ? (
          <section class="paper-card space-y-4 rounded-[22px] border border-clay-border bg-card p-5">
            <div class="flex items-center justify-between gap-2">
              <span class="rounded-full bg-clay-tint px-3 py-1 text-[11px] font-semibold text-clay-ink">
                {account.isBetaFounder
                  ? "Beta-adgang udløbet"
                  : "Adgang udløbet"}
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
        ) : showLoginCode ? (
          <MobileLoginCodeCard
            initialEmail={email}
            busy={busy}
            error={error}
            onClearError={onClearError}
            onRequestCode={onRequestLoginCode}
            onConfirmCode={onConfirmLoginCode}
            onBackToPassword={() => {
              onClearError?.();
              setShowLoginCode(false);
            }}
          />
        ) : showForgotPassword ? (
          <MobilePasswordResetCard
            mode="forgot"
            initialEmail={email}
            busy={busy}
            error={error}
            onClearError={onClearError}
            onRequestReset={onRequestPasswordReset}
            onConfirmReset={onConfirmPasswordReset}
            onBackToLogin={() => {
              onClearError?.();
              setShowForgotPassword(false);
            }}
          />
        ) : (
          <section class="paper-card space-y-4 rounded-[22px] border border-hairline bg-card p-5">
            <div class="space-y-1.5">
              <span class="inline-flex rounded-full bg-ochre-tint px-2.5 py-0.5 text-[11px] font-semibold text-ochre-ink">
                Lukket beta · Invitation påkrævet
              </span>
              <h2 class="font-display text-[17px] font-semibold tracking-[-0.012em] text-ink">
                Log ind med din Taskero-konto
              </h2>
              <p class="text-xs leading-relaxed text-ink-muted">
                {suppressExternalLinks
                  ? "Taskero er i lukket beta for inviterede familier og partnere. Log ind med din inviterede e-mail og den adgangskode, du valgte ved aktivering — eller udforsk hele appen i Demo-tilstand uden MitID."
                  : "Taskero er i lukket beta. Log ind med den e-mail og adgangskode, du aktiverede via din beta- eller partner-invitation på taskero.dk."}
              </p>
            </div>

            <form onSubmit={handleSubmit} class="space-y-3">
              <div>
                <label
                  for="mobile-acct-email"
                  class="block text-xs font-semibold text-ink"
                >
                  E-mail
                </label>
                <input
                  id="mobile-acct-email"
                  type="email"
                  required
                  autocomplete="email"
                  value={email}
                  onInput={(e) =>
                    setEmail((e.target as HTMLInputElement).value)
                  }
                  placeholder="navn@eksempel.dk"
                  class="mt-1 w-full rounded-[13px] border border-hairline bg-tinted px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-pine dark:focus:border-ok"
                />
              </div>

              <div>
                <div class="flex items-center justify-between gap-2">
                  <label
                    for="mobile-acct-pass"
                    class="block text-xs font-semibold text-ink"
                  >
                    Adgangskode
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      onClearError?.();
                      setShowForgotPassword(true);
                    }}
                    class="text-xs font-semibold text-pine underline-offset-2 hover:underline dark:text-ok"
                  >
                    Glemt adgangskode?
                  </button>
                </div>
                <input
                  id="mobile-acct-pass"
                  type="password"
                  required
                  autocomplete="current-password"
                  value={password}
                  onInput={(e) =>
                    setPassword((e.target as HTMLInputElement).value)
                  }
                  placeholder="Din adgangskode"
                  class="mt-1 w-full rounded-[13px] border border-hairline bg-tinted px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-pine dark:focus:border-ok"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                class="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-3 text-xs font-semibold text-pine-ink transition active:scale-[0.99] disabled:opacity-50"
              >
                <span>{busy ? "Logger ind…" : "Log ind i Taskero"}</span>
                {!busy && <ArrowRightIcon class="h-4 w-4 shrink-0" />}
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onClearError?.();
                  setShowForgotPassword(false);
                  setShowLoginCode(true);
                }}
                class="flex min-h-[40px] w-full items-center justify-center rounded-[13px] border border-hairline bg-tinted px-4 py-2 text-xs font-semibold text-ink transition active:scale-[0.99] disabled:opacity-50"
              >
                Log ind med 6-cifret kode på mail
              </button>
            </form>

            {error && (
              <div class="space-y-2 rounded-xl border border-clay-border bg-clay-tint px-3 py-2.5 text-xs text-clay-ink">
                <p class="font-medium">{error}</p>
                {suppressExternalLinks ? (
                  <p class="text-[11px] leading-relaxed text-ink-muted">
                    {isIos
                      ? 'Første gang med invitation? Aktivér adgangskode via invitations-e-mailen i Safari - eller brug "Log ind med 6-cifret kode på mail" nedenfor.'
                      : 'Første gang med invitation? Aktivér adgangskode via invitations-e-mailen i din browser - eller brug "Log ind med 6-cifret kode på mail" nedenfor.'}
                  </p>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenExternalUrl("https://taskero.dk/beta-velkommen")
                    }
                    class="inline-flex items-center gap-1 font-semibold text-brand-tint-ink underline underline-offset-2"
                  >
                    <span>
                      Har du en invitation? Aktivér adgangskode på taskero.dk
                    </span>
                    <ExternalLinkIcon class="h-3.5 w-3.5 shrink-0" />
                  </button>
                )}
              </div>
            )}

            <div class="space-y-2.5 border-t border-hairline pt-3">
              <div class="rounded-2xl border border-hairline bg-tinted px-3.5 py-2.5 text-[11px] leading-relaxed text-ink-muted">
                <p class="font-semibold text-ink">
                  Har du ikke en invitation endnu?
                </p>
                <p class="mt-0.5">
                  {suppressExternalLinks
                    ? "Du kan trygt udforske hele Taskero i Demo-tilstand nedenfor uden Aula-login eller MitID. Inviterede testere og husstandspartnere logger ind med deres aktiverede konto ovenfor."
                    : "Du kan trygt udforske appen i Demo-tilstand nedenfor uden Aula-login eller MitID — eller aktivere en invitation / ansøge via taskero.dk."}
                </p>
              </div>

              {!isIos && !isPlayChannel && (
                <button
                  type="button"
                  onClick={() =>
                    onOpenExternalUrl("https://taskero.dk/beta-velkommen")
                  }
                  class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-brand-border bg-brand-tint px-4 py-2.5 text-xs font-semibold text-brand-tint-ink transition active:scale-[0.99]"
                >
                  <span>
                    Har du invitation eller vil ansøge? Opret på taskero.dk
                  </span>
                  <ExternalLinkIcon class="h-4 w-4 shrink-0" />
                </button>
              )}

              <button
                type="button"
                onClick={onOpenDemoPreview}
                class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-card px-4 py-2.5 text-xs font-semibold text-ink-muted transition active:scale-[0.99]"
              >
                <FlaskIcon class="h-[18px] w-[18px] shrink-0" />
                <span>Se interaktiv demo uden konto</span>
              </button>
            </div>
          </section>
        )}

        <p class="text-center text-[11px] leading-relaxed text-ink-subtle">
          Taskero-kontoen styrer kun din beta- og husstandsadgang. 0 bytes
          Aula-data i skyen ved almindelig brug — kun valgfri anonymiseret
          fejlrapportering, hvis du selv sender den.
        </p>
      </div>
    </div>
  );
}
