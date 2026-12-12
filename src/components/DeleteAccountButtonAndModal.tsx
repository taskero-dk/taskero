import { useEffect, useState } from "preact/hooks";
import { nativeBridge } from "../bridge/native-bridge.ts";
import { ExternalLinkIcon, TrashIcon, XIcon } from "./Icons.tsx";

export interface DeleteAccountButtonAndModalProps {
  email: string;
  busy?: boolean;
  error?: string | null;
  customerPortalUrl?: string | null;
  defaultOpen?: boolean;
  onOpenExternalUrl?: (url: string) => void;
  onDeleteAccount: () => Promise<boolean>;
}

const DEFAULT_PORTAL_URL = "https://app.lemonsqueezy.com/my-orders";

function resolveCustomerPortalUrl(
  explicitUrl: string | null | undefined,
  errorText: string | null | undefined,
): string | null {
  const candidates = [
    explicitUrl?.trim() ?? "",
    errorText?.match(/https:\/\/[^\s)]+/i)?.[0] ?? "",
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === "https:") return parsed.toString();
    } catch {
      // Ignore invalid URL
    }
  }
  if (
    errorText &&
    /(?:kundeportal|aktivt.*abonnement|opsig.*abonnement|lemon\s*squeezy)/i.test(
      errorText,
    )
  ) {
    return DEFAULT_PORTAL_URL;
  }
  return null;
}

/** Button + two-step confirmation modal to permanently delete the user's Taskero account and local device data. */
export function DeleteAccountButtonAndModal({
  email,
  busy = false,
  error = null,
  customerPortalUrl = null,
  defaultOpen = false,
  onOpenExternalUrl,
  onDeleteAccount,
}: DeleteAccountButtonAndModalProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [confirmed, setConfirmed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const isDisabled = busy || submitting;
  const displayError = error ?? localError;
  const portalHref = resolveCustomerPortalUrl(customerPortalUrl, displayError);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !submitting) setOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, submitting]);
  const openPortal = (url: string) => {
    if (onOpenExternalUrl) onOpenExternalUrl(url);
    else void nativeBridge.openExternalUrl(url);
  };

  const openModal = () => {
    setConfirmed(false);
    setLocalError(null);
    setOpen(true);
  };

  const handleConfirm = async () => {
    if (!confirmed || submitting) return;
    setSubmitting(true);
    setLocalError(null);
    try {
      const ok = await onDeleteAccount();
      if (ok) {
        setOpen(false);
      } else {
        setLocalError(
          error ??
            "Kunne ikke slette kontoen lige nu. Tjek netværk og prøv igen.",
        );
      }
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : "Kunne ikke slette kontoen lige nu.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={isDisabled}
        onClick={openModal}
        class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-clay-border bg-card px-3 py-1.5 text-xs font-semibold text-clay-ink transition active:scale-95 disabled:opacity-50"
      >
        <TrashIcon class="h-4 w-4 shrink-0" />
        <span>Slet min konto</span>
      </button>

      {open && (
        <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-account-modal-title"
            class="paper-card max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
          >
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0 space-y-1">
                <h2
                  id="delete-account-modal-title"
                  class="font-display text-base font-semibold tracking-[-0.012em] text-clay-ink"
                >
                  Slet din Taskero-konto permanent?
                </h2>
                <p class="break-all text-xs text-ink-muted">
                  Konto: <strong class="font-semibold text-ink">{email}</strong>
                </p>
              </div>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setOpen(false)}
                aria-label="Luk"
                class="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-hairline bg-tinted text-ink-muted disabled:opacity-50"
              >
                <XIcon class="h-4 w-4" />
              </button>
            </div>

            <ul class="space-y-1.5 rounded-2xl border border-clay-border bg-clay-tint p-3 text-xs leading-relaxed text-ink">
              <li>
                • Kontoen, aktive sessioner, indsendte beta-rapporter og
                eventuelle ventelistespor på taskero.dk slettes permanent
              </li>
              <li>
                • Eventuel aktiv betaling opsiges ved sletning; hvis du ejer en
                husstand, mister inviteret partner adgang (partnerens lokale
                enhedsdata berøres ikke)
              </li>
              <li>
                • Alle lokale Aula-data, MitID-session og huskelister på denne
                telefon slettes samtidig
              </li>
            </ul>

            <label class="flex items-start gap-2 rounded-xl border border-hairline bg-tinted px-3 py-2.5 text-xs font-medium text-ink">
              <input
                type="checkbox"
                checked={confirmed}
                disabled={submitting}
                onChange={(e) =>
                  setConfirmed((e.currentTarget as HTMLInputElement).checked)
                }
                class="mt-0.5 h-4 w-4 shrink-0 rounded accent-clay"
              />
              <span>
                Jeg forstår, at kontoen og alle data slettes permanent
              </span>
            </label>

            {displayError && (
              <div class="space-y-2 rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
                <p>{displayError}</p>
                {portalHref && (
                  <a
                    href={portalHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      e.preventDefault();
                      openPortal(portalHref);
                    }}
                    class="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-clay-border bg-card px-3 py-2 text-xs font-semibold text-ink underline-offset-2 hover:underline"
                  >
                    <ExternalLinkIcon class="h-3.5 w-3.5 shrink-0" />
                    <span>Åbn kundeportal for at opsige abonnement</span>
                  </a>
                )}
              </div>
            )}

            <div class="flex flex-col gap-2 pt-0.5">
              <button
                type="button"
                disabled={!confirmed || submitting || busy}
                onClick={() => void handleConfirm()}
                class="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[13px] bg-clay px-4 py-2.5 text-xs font-semibold text-pine-ink disabled:opacity-50"
              >
                <TrashIcon class="h-4 w-4 shrink-0" />
                <span>
                  {submitting ? "Sletter konto…" : "Slet min konto permanent"}
                </span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setOpen(false)}
                class="flex min-h-[44px] w-full items-center justify-center rounded-[13px] border border-hairline bg-tinted px-4 py-2 text-xs font-semibold text-ink disabled:opacity-50"
              >
                Annuller
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
