import { useState } from "preact/hooks";
import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../auth/taskero-account-api.ts";
import { nativeBridge } from "../bridge/native-bridge.ts";
import { ArrowRightIcon, CheckCircleIcon } from "./Icons.tsx";

export interface MobileOpenSignupCardProps {
  initialEmail?: string;
  initialStep?: "request" | "confirm";
  busy: boolean;
  error: string | null;
  onClearError?: () => void;
  onRequestCode?: (email: string) => Promise<string | null>;
  onConfirmCode?: (email: string, code: string) => Promise<boolean>;
  onOpenExternalUrl?: (url: string) => void;
  onSwitchToPassword: () => void;
}

const INPUT_CLS =
  "mt-1 w-full rounded-[13px] border border-hairline bg-tinted px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-pine dark:focus:border-ok";
const PRIMARY_BTN =
  "flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-3 text-xs font-semibold text-pine-ink transition active:scale-[0.99] disabled:opacity-50";

/** Passwordless 6-digit email open-beta signup/login card (Apple 3.1.1 & Play safe, pure Papir & Ler). */
export function MobileOpenSignupCard(props: MobileOpenSignupCardProps) {
  const [step, setStep] = useState<"request" | "confirm">(
    props.initialStep ?? "request",
  );
  const [email, setEmail] = useState(props.initialEmail ?? "");
  const [code, setCode] = useState("");
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const resetErr = () => {
    setLocalError(null);
    props.onClearError?.();
  };

  async function onSubmit(e: Event) {
    e.preventDefault();
    resetErr();
    const cleanEmail = email.trim();
    if (!cleanEmail) return setLocalError("Indtast din e-mailadresse.");
    if (step === "request") {
      const msg = await props.onRequestCode?.(cleanEmail);
      if (msg) {
        setSentNotice(msg);
        setStep("confirm");
      }
      return;
    }
    const digits = code.replace(/\D/g, "");
    if (!/^\d{6}$/.test(digits)) {
      return setLocalError("Indtast den 6-cifrede kode fra din e-mail.");
    }
    await props.onConfirmCode?.(cleanEmail, digits);
  }

  const visibleError = localError ?? props.error;
  const heading =
    step === "request"
      ? "Kom i gang med din e-mail"
      : "Indtast din 6-cifrede kode";
  const intro =
    step === "request"
      ? "Indtast din e-mail, så sender vi en 6-cifret kode. Har du ikke en konto endnu, oprettes en gratis beta-konto automatisk - ingen adgangskode nødvendig."
      : "Indtast koden fra din e-mail for at oprette eller åbne din gratis beta-konto med det samme.";
  const submitLabel = props.busy
    ? step === "request"
      ? "Sender kode…"
      : "Bekræfter…"
    : step === "request"
      ? "Send 6-cifret kode på mail"
      : "Bekræft kode og åbn Taskero";

  return (
    <div class="space-y-4">
      <div class="space-y-1.5">
        <span class="inline-flex rounded-full bg-ok-tint px-2.5 py-0.5 text-[11px] font-semibold text-ok-ink">
          Åben beta · Gratis (0 kr.)
        </span>
        <h2 class="font-display text-[17px] font-semibold tracking-[-0.012em] text-ink">
          {heading}
        </h2>
        <p class="text-xs leading-relaxed text-ink-muted">{intro}</p>
      </div>

      <form onSubmit={onSubmit} class="space-y-3">
        {step === "confirm" && sentNotice && (
          <div class="flex items-start gap-2 rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-medium text-ok-ink">
            <CheckCircleIcon class="mt-0.5 h-4 w-4 shrink-0 text-ok" />
            <span>{sentNotice}</span>
          </div>
        )}

        <div>
          <label
            for="mobile-signup-email"
            class="block text-xs font-semibold text-ink"
          >
            E-mail
          </label>
          <input
            id="mobile-signup-email"
            type="email"
            required
            autocomplete="email"
            value={email}
            onInput={(e) => {
              resetErr();
              setEmail((e.target as HTMLInputElement).value);
            }}
            placeholder="navn@eksempel.dk"
            class={INPUT_CLS}
          />
        </div>

        {step === "confirm" && (
          <div>
            <label
              for="mobile-signup-code"
              class="block text-xs font-semibold text-ink"
            >
              6-cifret kode
            </label>
            <input
              id="mobile-signup-code"
              type="text"
              required
              autocomplete="one-time-code"
              inputMode="numeric"
              maxLength={6}
              pattern="[0-9]{6}"
              value={code}
              onInput={(e) => {
                resetErr();
                setCode(
                  (e.target as HTMLInputElement).value
                    .replace(/\D/g, "")
                    .slice(0, 6),
                );
              }}
              placeholder="123456"
              class={`${INPUT_CLS} tnum text-center text-base font-semibold tracking-[0.24em]`}
            />
          </div>
        )}

        {visibleError && (
          <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
            {visibleError}
          </p>
        )}

        <button type="submit" disabled={props.busy} class={PRIMARY_BTN}>
          <span>{submitLabel}</span>
          {!props.busy && <ArrowRightIcon class="h-4 w-4 shrink-0" />}
        </button>

        <button
          type="button"
          disabled={props.busy}
          onClick={() => {
            resetErr();
            if (step === "confirm") setSentNotice(null);
            setStep(step === "request" ? "confirm" : "request");
          }}
          class="flex min-h-[42px] w-full items-center justify-center rounded-[13px] border border-hairline bg-tinted px-4 py-2.5 text-xs font-semibold text-ink transition active:scale-[0.99] disabled:opacity-50"
        >
          {step === "request" ? "Jeg har allerede en kode" : "Send ny kode"}
        </button>
      </form>

      <p class="text-center text-[11px] leading-relaxed text-ink-subtle">
        Ved oprettelse gælder{" "}
        <button
          type="button"
          onClick={() =>
            props.onOpenExternalUrl
              ? props.onOpenExternalUrl(TASKERO_PRIVACY_URL)
              : void nativeBridge.openExternalUrl(TASKERO_PRIVACY_URL)
          }
          class="font-semibold text-ink-muted underline underline-offset-2"
        >
          Privatlivspolitik
        </button>{" "}
        og{" "}
        <button
          type="button"
          onClick={() =>
            props.onOpenExternalUrl
              ? props.onOpenExternalUrl(TASKERO_TERMS_URL)
              : void nativeBridge.openExternalUrl(TASKERO_TERMS_URL)
          }
          class="font-semibold text-ink-muted underline underline-offset-2"
        >
          Vilkår
        </button>
        .
      </p>

      <button
        type="button"
        disabled={props.busy}
        onClick={() => {
          resetErr();
          props.onSwitchToPassword();
        }}
        class="w-full rounded-xl px-3 py-2 text-xs font-semibold text-ink-muted underline-offset-2 hover:underline"
      >
        Log ind med adgangskode i stedet
      </button>
    </div>
  );
}
