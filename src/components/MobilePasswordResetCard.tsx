import { useState } from "preact/hooks";
import { ArrowRightIcon, CheckCircleIcon } from "./Icons.tsx";

export interface MobilePasswordResetCardProps {
  mode: "forgot" | "must_change";
  initialEmail?: string;
  initialStep?: "request" | "confirm";
  email?: string;
  busy: boolean;
  error: string | null;
  onClearError?: () => void;
  onRequestReset?: (email: string) => Promise<string | null>;
  onConfirmReset?: (e: string, c: string, pwd: string) => Promise<boolean>;
  onChangePassword?: (curPwd: string, newPwd: string) => Promise<boolean>;
  onBackToLogin?: () => void;
  onLogout?: () => Promise<void>;
}

type FieldKey = "email" | "current" | "code" | "new" | "confirm";
const INPUT_CLS =
  "mt-1 w-full rounded-[13px] border border-hairline bg-tinted px-3 py-2.5 text-sm text-ink outline-none placeholder:text-ink-subtle focus:border-pine dark:focus:border-ok";
const PRIMARY_BTN =
  "flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-3 text-xs font-semibold text-pine-ink transition active:scale-[0.99] disabled:opacity-50";

const FIELD_META: Record<FieldKey, string> = {
  email: "mobile-reset-email|E-mail|email|navn@eksempel.dk",
  current:
    "mobile-pwd-current|Midlertidig adgangskode|current-password|Din midlertidige adgangskode",
  code: "mobile-reset-code|6-cifret engangskode|one-time-code|123456",
  new: "mobile-reset-new-pwd|Ny adgangskode|new-password|Mindst 8 tegn",
  confirm:
    "mobile-reset-confirm-pwd|Gentag ny adgangskode|new-password|Gentag ny adgangskode",
};

function renderField(
  key: FieldKey,
  value: string,
  onValue: (v: string) => void,
) {
  const [id = "", label = "", autocomplete = "", placeholder = ""] =
    FIELD_META[key].split("|");
  const isCode = key === "code";
  const isNew = key === "new" || key === "confirm";
  return (
    <div key={id}>
      <label for={id} class="block text-xs font-semibold text-ink">
        {label}
      </label>
      <input
        id={id}
        type={key === "email" ? "email" : isCode ? "text" : "password"}
        required
        value={value}
        autocomplete={autocomplete}
        placeholder={placeholder}
        minLength={isNew ? 8 : undefined}
        maxLength={isCode ? 6 : isNew ? 128 : undefined}
        inputMode={isCode ? "numeric" : undefined}
        pattern={isCode ? "[0-9]{6}" : undefined}
        onInput={(e) => onValue((e.target as HTMLInputElement).value)}
        class={
          isCode
            ? `${INPUT_CLS} tnum text-center text-base font-semibold tracking-[0.24em]`
            : INPUT_CLS
        }
      />
    </div>
  );
}

function toInAppResetNotice(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || /\blink\b/i.test(trimmed)) {
    return "Tjek din indbakke efter den 6-cifrede engangskode og indtast den nedenfor her i appen.";
  }
  return trimmed;
}

export function MobilePasswordResetCard(props: MobilePasswordResetCardProps) {
  const isMust = props.mode === "must_change";
  const [step, setStep] = useState<"request" | "confirm">(
    isMust ? "request" : (props.initialStep ?? "request"),
  );
  const [email, setEmail] = useState(
    isMust ? (props.email ?? "") : (props.initialEmail ?? ""),
  );
  const [code, setCode] = useState("");
  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [sentNotice, setSentNotice] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  const resetErr = () => {
    setLocalError(null);
    props.onClearError?.();
  };
  const bind = (setter: (v: string) => void) => (v: string) => {
    resetErr();
    setter(v);
  };

  async function onSubmit(e: Event) {
    e.preventDefault();
    resetErr();
    const pairErr =
      newPwd.length < 8 || newPwd.length > 128
        ? "Den nye adgangskode skal være på 8–128 tegn."
        : newPwd !== confirmPwd
          ? "De to nye adgangskoder er ikke ens."
          : null;
    if (isMust) {
      if (!currentPwd)
        return setLocalError("Indtast din midlertidige adgangskode.");
      if (pairErr) return setLocalError(pairErr);
      await props.onChangePassword?.(currentPwd, newPwd);
      return;
    }
    const cleanEmail = email.trim();
    if (!cleanEmail) return setLocalError("Indtast din e-mailadresse.");
    if (step === "request") {
      const msg = await props.onRequestReset?.(cleanEmail);
      if (msg) {
        setSentNotice(toInAppResetNotice(msg));
        setStep("confirm");
      }
      return;
    }
    if (!/^\d{6}$/.test(code.trim()))
      return setLocalError("Indtast den 6-cifrede engangskode fra din e-mail.");
    if (pairErr) return setLocalError(pairErr);
    await props.onConfirmReset?.(cleanEmail, code.trim(), newPwd);
  }

  const showNewPwd = isMust || step === "confirm";
  const visibleError = localError ?? props.error;
  const heading = isMust
    ? "Vælg din egen adgangskode"
    : step === "request"
      ? "Få en 6-cifret kode på mail"
      : "Vælg ny adgangskode";
  const intro = isMust
    ? "Du er logget ind med en midlertidig adgangskode. Vælg din egen adgangskode på mindst 8 tegn, før du fortsætter."
    : step === "request"
      ? "Indtast din konto-e-mail for at få en 6-cifret engangskode (gyldig i 15 min.). Du vælger din nye adgangskode direkte her i appen, og andre enheder logges ud."
      : "Indtast den 6-cifrede kode fra din e-mail og vælg en ny adgangskode her i appen (nulstilling logger andre enheder ud).";
  const submitLabel = props.busy
    ? showNewPwd
      ? "Gemmer…"
      : "Sender kode…"
    : isMust
      ? "Gem adgangskode og fortsæt"
      : step === "request"
        ? "Send 6-cifret kode på mail"
        : "Gem ny adgangskode og log ind";
  const onCode = (v: string) => bind(setCode)(v.replace(/\D/g, "").slice(0, 6));
  const toggleStep = () => {
    resetErr();
    if (step === "confirm") setSentNotice(null);
    setStep(step === "request" ? "confirm" : "request");
  };
  const onFooter = () => {
    resetErr();
    if (isMust) void props.onLogout?.();
    else props.onBackToLogin?.();
  };

  return (
    <section class="paper-card space-y-4 rounded-[22px] border border-hairline bg-card p-5">
      <div class="space-y-1.5">
        <span class="inline-flex rounded-full bg-ochre-tint px-2.5 py-0.5 text-[11px] font-semibold text-ochre-ink">
          {isMust ? "Midlertidig adgangskode" : "Glemt adgangskode"}
        </span>
        <h2 class="font-display text-[17px] font-semibold tracking-[-0.012em] text-ink">
          {heading}
        </h2>
        {isMust && (
          <p class="break-all text-xs font-medium text-ink-muted">
            {props.email}
          </p>
        )}
        <p class="text-xs leading-relaxed text-ink-muted">{intro}</p>
      </div>

      <form onSubmit={onSubmit} class="space-y-3">
        {!isMust && step === "confirm" && sentNotice && (
          <div class="flex items-start gap-2 rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-medium text-ok-ink">
            <CheckCircleIcon class="mt-0.5 h-4 w-4 shrink-0 text-ok" />
            <span>{sentNotice}</span>
          </div>
        )}
        {isMust
          ? renderField("current", currentPwd, bind(setCurrentPwd))
          : renderField("email", email, bind(setEmail))}
        {!isMust && step === "confirm" && renderField("code", code, onCode)}
        {showNewPwd && renderField("new", newPwd, bind(setNewPwd))}
        {showNewPwd && renderField("confirm", confirmPwd, bind(setConfirmPwd))}
        {visibleError && (
          <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
            {visibleError}
          </p>
        )}
        <button type="submit" disabled={props.busy} class={PRIMARY_BTN}>
          <span>{submitLabel}</span>
          {isMust && !props.busy && <ArrowRightIcon class="h-4 w-4 shrink-0" />}
        </button>
        {!isMust && (
          <button
            type="button"
            disabled={props.busy}
            onClick={toggleStep}
            class="flex min-h-[42px] w-full items-center justify-center rounded-[13px] border border-hairline bg-tinted px-4 py-2.5 text-xs font-semibold text-ink transition active:scale-[0.99] disabled:opacity-50"
          >
            {step === "request" ? "Jeg har allerede en kode" : "Send ny kode"}
          </button>
        )}
      </form>

      <button
        type="button"
        disabled={props.busy}
        onClick={onFooter}
        class="w-full rounded-xl px-3 py-2 text-xs font-semibold text-ink-muted underline-offset-2 hover:underline"
      >
        {isMust ? "Log ud" : "← Tilbage til login"}
      </button>
    </section>
  );
}
