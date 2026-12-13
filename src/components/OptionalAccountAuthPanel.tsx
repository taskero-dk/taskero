import { useState } from "preact/hooks";
import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../auth/taskero-account-api.ts";
import { ArrowRightIcon, ExternalLinkIcon } from "./Icons.tsx";
import { MobileLoginCodeCard } from "./MobileLoginCodeCard.tsx";
import { MobileOpenSignupCard } from "./MobileOpenSignupCard.tsx";
import { MobilePasswordResetCard } from "./MobilePasswordResetCard.tsx";

export interface OptionalAccountAuthPanelProps {
  initialEmail?: string;
  initialAuthView?: "signup" | "password";
  isIos?: boolean;
  isPlayChannel?: boolean;
  busy?: boolean;
  error?: string | null;
  onLogin?: (email: string, password: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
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
  onClearError?: () => void;
}

const INPUT_CLS =
  "mt-1 w-full rounded-[13px] border border-hairline bg-tinted px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-pine dark:focus:border-ok";

/** Inline optional Taskero account sign-in/sign-up panel inside Settings (never blocks startup). */
export function OptionalAccountAuthPanel({
  initialEmail = "",
  initialAuthView = "signup",
  isIos = false,
  isPlayChannel = false,
  busy = false,
  error = null,
  onLogin = async () => undefined,
  onOpenExternalUrl,
  onRequestMobileSignup,
  onConfirmMobileSignup,
  onRequestPasswordReset = async () => null,
  onConfirmPasswordReset = async () => false,
  onRequestLoginCode = async () => null,
  onConfirmLoginCode = async () => false,
  onClearError,
}: OptionalAccountAuthPanelProps) {
  const [email, setEmail] = useState(initialEmail);
  const [password, setPassword] = useState("");
  const [authView, setAuthView] = useState<"signup" | "password">(
    initialAuthView,
  );
  const [showForgotPassword, setShowForgotPassword] = useState(false);
  const [showLoginCode, setShowLoginCode] = useState(false);
  const suppressExternalLinks = isIos || isPlayChannel;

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

  if (showLoginCode) {
    return (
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
    );
  }

  if (showForgotPassword) {
    return (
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
    );
  }

  return (
    <div class="space-y-4">
      <div class="grid grid-cols-2 gap-1.5 rounded-2xl bg-tinted p-1">
        {(
          [
            ["signup", "Opret gratis konto"],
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
        <div class="space-y-3">
          <div class="space-y-1">
            <h3 class="font-display text-[15px] font-semibold tracking-[-0.012em] text-ink">
              Log ind med eksisterende Taskero-konto
            </h3>
            <p class="text-xs leading-relaxed text-ink-muted">
              Log ind med e-mail og adgangskode - eller brug 6-cifret
              engangskode på mail.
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
                onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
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
              <span>{busy ? "Logger ind…" : "Log ind"}</span>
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
            </div>
          )}
        </div>
      )}

      {!suppressExternalLinks && (
        <div class="border-t border-hairline pt-3">
          <button
            type="button"
            onClick={() =>
              onOpenExternalUrl("https://taskero.dk/beta-velkommen")
            }
            class="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-brand-border bg-brand-tint px-4 py-2.5 text-xs font-semibold text-brand-tint-ink transition active:scale-[0.99]"
          >
            <span>Åbn konto på taskero.dk</span>
            <ExternalLinkIcon class="h-4 w-4 shrink-0" />
          </button>
        </div>
      )}

      <div class="space-y-1 text-center text-[11px] leading-relaxed text-ink-subtle">
        <p>
          0 bytes Aula-data i skyen ved almindelig brug - kun valgfri
          anonymiseret fejlrapportering, hvis du selv sender den.
        </p>
        <p class="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onOpenExternalUrl(TASKERO_PRIVACY_URL)}
            class="font-semibold text-ink-muted underline underline-offset-2"
          >
            Privatlivspolitik
          </button>
          <button
            type="button"
            onClick={() => onOpenExternalUrl(TASKERO_TERMS_URL)}
            class="font-semibold text-ink-muted underline underline-offset-2"
          >
            Vilkår
          </button>
        </p>
      </div>
    </div>
  );
}
