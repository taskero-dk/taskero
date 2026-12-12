import { useEffect, useState } from "preact/hooks";
import {
  isPlayChannelDeviceInfo,
  nativeBridge,
} from "../bridge/native-bridge.ts";
import type { TaskeroAccountState } from "../types.ts";
import { AccountExpiredCard } from "./AccountExpiredCard.tsx";
import { AccountGateFooter } from "./AccountGateSections.tsx";
import {
  ArrowRightIcon,
  ExternalLinkIcon,
  FlaskIcon,
  TaskeroMarkIcon,
} from "./Icons.tsx";
import { MobileLoginCodeCard } from "./MobileLoginCodeCard.tsx";
import { MobileOpenSignupCard } from "./MobileOpenSignupCard.tsx";
import { MobilePasswordResetCard } from "./MobilePasswordResetCard.tsx";

interface AccountGateScreenProps {
  account: TaskeroAccountState | null;
  isEntitled: boolean;
  isIos?: boolean;
  isPlayChannel?: boolean;
  initialAuthView?: "signup" | "password";
  busy: boolean;
  error: string | null;
  onLogin: (email: string, password: string) => Promise<void>;
  onRefresh: () => Promise<TaskeroAccountState | null>;
  onLogout: () => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onOpenDemoPreview: () => void;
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
  onDeleteAccount?: () => Promise<boolean>;
  onClearError?: () => void;
}

const INPUT_CLS =
  "mt-1 w-full rounded-[13px] border border-hairline bg-tinted px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-pine dark:focus:border-ok";

export function AccountGateScreen({
  account,
  isEntitled,
  isIos = false,
  isPlayChannel: isPlayChannelProp,
  initialAuthView = "signup",
  busy,
  error,
  onLogin,
  onRefresh,
  onLogout,
  onOpenExternalUrl,
  onOpenDemoPreview,
  onRequestMobileSignup,
  onConfirmMobileSignup,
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
  const [authView, setAuthView] = useState<"signup" | "password">(
    initialAuthView,
  );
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

  function switchAuthView(next: "signup" | "password") {
    onClearError?.();
    setShowForgotPassword(false);
    setShowLoginCode(false);
    setAuthView(next);
  }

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

        {!mustChangePassword && !isExpired && (
          <button
            type="button"
            onClick={onOpenDemoPreview}
            class="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-[18px] border border-pine-border bg-pine-soft px-4 py-3 text-left text-pine-soft-ink transition active:scale-[0.99]"
          >
            <span class="flex min-w-0 items-center gap-2.5">
              <FlaskIcon class="h-5 w-5 shrink-0 text-pine dark:text-ok" />
              <span class="min-w-0">
                <span class="block text-xs font-semibold text-ink">
                  Se interaktiv demo uden konto
                </span>
                <span class="block text-[11px] leading-snug text-pine-soft-ink">
                  Prøv appen med eksempeldata før du opretter konto eller bruger
                  MitID
                </span>
              </span>
            </span>
            <ArrowRightIcon class="h-4 w-4 shrink-0 text-pine dark:text-ok" />
          </button>
        )}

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
          <AccountExpiredCard
            account={account}
            isIos={isIos}
            isPlayChannel={isPlayChannel}
            busy={busy}
            error={error}
            onRefresh={onRefresh}
            onLogout={onLogout}
            onOpenExternalUrl={onOpenExternalUrl}
            onOpenDemoPreview={onOpenDemoPreview}
            onDeleteAccount={onDeleteAccount}
          />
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
            <div class="grid grid-cols-2 gap-1.5 rounded-2xl bg-tinted p-1">
              {(
                [
                  ["signup", "Kom i gang (gratis)"],
                  ["password", "Log ind med kodeord"],
                ] as const
              ).map(([viewId, label]) => (
                <button
                  key={viewId}
                  type="button"
                  onClick={() => switchAuthView(viewId)}
                  class={`rounded-xl px-2.5 py-2 text-xs font-semibold transition ${
                    authView === viewId
                      ? "bg-card text-ink shadow-xs"
                      : "text-ink-muted hover:text-ink"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {authView === "signup" ? (
              <MobileOpenSignupCard
                initialEmail={email}
                busy={busy}
                error={error}
                onClearError={onClearError}
                onRequestCode={onRequestMobileSignup}
                onConfirmCode={onConfirmMobileSignup}
                onOpenExternalUrl={onOpenExternalUrl}
                onSwitchToPassword={() => switchAuthView("password")}
              />
            ) : (
              <>
                <div class="space-y-1.5">
                  <span class="inline-flex rounded-full bg-ochre-tint px-2.5 py-0.5 text-[11px] font-semibold text-ochre-ink">
                    Åben beta · Gratis adgang
                  </span>
                  <h2 class="font-display text-[17px] font-semibold tracking-[-0.012em] text-ink">
                    Log ind med din Taskero-konto
                  </h2>
                  <p class="text-xs leading-relaxed text-ink-muted">
                    {suppressExternalLinks
                      ? "Log ind med din Taskero e-mail og adgangskode — eller opret en gratis beta-konto via e-mail under fanen ovenfor."
                      : "Log ind med den e-mail og adgangskode, du har oprettet - eller brug 6-cifret engangskode."}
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
                      class={INPUT_CLS}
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
                      class={INPUT_CLS}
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
                          Har du en invitation? Aktivér adgangskode på
                          taskero.dk
                        </span>
                        <ExternalLinkIcon class="h-3.5 w-3.5 shrink-0" />
                      </button>
                    )}
                  </div>
                )}
              </>
            )}

            {!isIos && !isPlayChannel && (
              <div class="border-t border-hairline pt-3">
                <button
                  type="button"
                  onClick={() =>
                    onOpenExternalUrl("https://taskero.dk/beta-velkommen")
                  }
                  class="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-brand-border bg-brand-tint px-4 py-2.5 text-xs font-semibold text-brand-tint-ink transition active:scale-[0.99]"
                >
                  <span>Opret på taskero.dk</span>
                  <ExternalLinkIcon class="h-4 w-4 shrink-0" />
                </button>
              </div>
            )}
          </section>
        )}

        <AccountGateFooter onOpenExternalUrl={onOpenExternalUrl} />
      </div>
    </div>
  );
}
