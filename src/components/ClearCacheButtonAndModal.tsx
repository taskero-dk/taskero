import { useState } from "preact/hooks";
import { getAulaClearCacheContext } from "./clear-cache-context.ts";
import { RefreshIcon } from "./Icons.tsx";

export interface ClearCacheButtonAndModalProps {
  manualSlipsCount: number;
  busy?: boolean;
  defaultOpen?: boolean;
  sessionConnected?: boolean;
  onReconnectMitId?: () => void;
  onClearCacheAndReload: (clearManualSlips: boolean) => Promise<unknown>;
}

/** Button + confirmation modal under Diagnose & Data for a full zero-cache reload. */
export function ClearCacheButtonAndModal({
  manualSlipsCount,
  busy = false,
  defaultOpen = false,
  sessionConnected,
  onReconnectMitId,
  onClearCacheAndReload,
}: ClearCacheButtonAndModalProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [clearSlips, setClearSlips] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const ctx = getAulaClearCacheContext();
  const isAulaConnected = sessionConnected ?? ctx?.sessionConnected ?? true;
  const handleReconnect = onReconnectMitId ?? ctx?.reconnectMitId;
  const isDisabled = busy || submitting || !isAulaConnected;

  const openModal = () => {
    setClearSlips(false);
    setOpen(true);
  };

  const handleConfirm = async () => {
    setSubmitting(true);
    try {
      await onClearCacheAndReload(clearSlips);
      setOpen(false);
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
        class="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-pine-border bg-pine-soft px-3 py-1.5 text-xs font-semibold text-pine-soft-ink transition active:scale-95 disabled:opacity-50"
      >
        <RefreshIcon
          class={`h-4 w-4 shrink-0 ${submitting ? "animate-spin" : ""}`}
        />
        <span>Ryd cache &amp; genindlæs</span>
      </button>

      {!isAulaConnected && (
        <p class="mt-2 text-xs leading-relaxed text-ink-muted">
          Log ind med MitID igen for at rydde cache og hente på ny.{" "}
          {handleReconnect && (
            <button
              type="button"
              onClick={handleReconnect}
              class="font-semibold text-brand-tint-ink underline underline-offset-2"
            >
              Log ind med MitID
            </button>
          )}
        </p>
      )}

      {open && (
        <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="clear-cache-modal-title"
            class="paper-card max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
          >
            <div class="space-y-1">
              <h2
                id="clear-cache-modal-title"
                class="font-display text-base font-semibold tracking-[-0.012em] text-ink"
              >
                Ryd cache og genindlæs alt?
              </h2>
              <p class="text-xs text-ink-muted">
                Henter og analyserer hele din lokale oversigt helt forfra:
              </p>
            </div>

            <ul class="space-y-1.5 rounded-2xl border border-hairline bg-tinted p-3 text-xs leading-relaxed text-ink">
              <li>
                • Komplet genindlæsning af ugeplaner, beskeder og bilag på den
                nyeste motor (nul cache-genbrug)
              </li>
              <li>• Dine markeringer (Pakket, Set og Udført) nulstilles</li>
              <li>
                • Dit MitID/Aula-login, din Taskero-konto og hentede AI-modeller
                bevares
              </li>
            </ul>

            {manualSlipsCount > 0 && (
              <label class="flex items-start gap-2 rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-xs font-medium text-ochre-ink">
                <input
                  type="checkbox"
                  checked={clearSlips}
                  onChange={(e) =>
                    setClearSlips((e.currentTarget as HTMLInputElement).checked)
                  }
                  class="mt-0.5 h-4 w-4 rounded accent-pine dark:accent-ok"
                />
                <span>
                  Ryd også manuelt indscannede sedler/fotos ({manualSlipsCount})
                </span>
              </label>
            )}

            <div class="flex flex-col gap-2 pt-0.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleConfirm()}
                class="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink disabled:opacity-50"
              >
                <RefreshIcon
                  class={`h-4 w-4 shrink-0 ${submitting ? "animate-spin" : ""}`}
                />
                <span>
                  {submitting
                    ? "Rydder og genindlæser…"
                    : "Ryd cache & genindlæs nu"}
                </span>
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setOpen(false)}
                class="flex min-h-[40px] w-full items-center justify-center rounded-[13px] border border-hairline bg-tinted px-4 py-2 text-xs font-semibold text-ink disabled:opacity-50"
              >
                Annullér
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
