import { useEffect, useState } from "preact/hooks";
import type { TaskeroAppState } from "../types.ts";
import {
  BetaJsonPreviewPanel,
  buildSnapshotPreviewJson,
} from "./BetaJsonPreviewPanel.tsx";
import { CheckIcon, FlaskIcon, RefreshIcon, XIcon } from "./Icons.tsx";

export interface BetaSnapshotPromptModalProps {
  open: boolean;
  state?: TaskeroAppState | null;
  todayIso?: string;
  reasonCode?: "benchmark_capture" | "weekly_pioneer_feedback";
  initialNote?: string;
  badgeLabel?: string;
  heading?: string;
  confirmLabel?: string;
  onClose: () => void;
  onSendSnapshot: (
    anonymize: boolean,
    excludePrivate: boolean,
    note?: string,
  ) => Promise<{ ok: boolean; reportId?: string; error?: string }>;
}

/** Confirmation & JSON-preview modal for sending an anonymized Aula-snapshot bundle. */
export function BetaSnapshotPromptModal({
  open,
  state,
  todayIso,
  reasonCode = "benchmark_capture",
  initialNote = "",
  badgeLabel = "Beta-feedback · 1 tryk",
  heading = "Send ugens Aula-snapshot",
  confirmLabel = "Send beta-snapshot nu",
  onClose,
  onSendSnapshot,
}: BetaSnapshotPromptModalProps) {
  const [note, setNote] = useState(initialNote);
  const [busy, setBusy] = useState(false);
  const [sentId, setSentId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setNote(initialNote);
    setBusy(false);
    setSentId(null);
    setErrorMsg(null);
  }, [open, initialNote]);

  if (!open) return null;
  const locked = busy || Boolean(sentId);
  const Icon = busy ? RefreshIcon : sentId ? CheckIcon : FlaskIcon;
  const iconCls = busy ? "h-4 w-4 shrink-0 animate-spin" : "h-4 w-4 shrink-0";

  async function handleSend() {
    setBusy(true);
    setErrorMsg(null);
    try {
      const clean = note.trim().slice(0, 240) || undefined;
      const res = await onSendSnapshot(true, true, clean);
      if (res.ok) setSentId(res.reportId || "gemt");
      else setErrorMsg(res.error ?? "Kunne ikke sende beta-snapshot.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Afsendelse fejlede.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="beta-snapshot-prompt-title"
        class="paper-card max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="tnum inline-flex items-center gap-1.5 rounded-full border border-ochre-border bg-ochre-tint px-2.5 py-0.5 text-[11px] font-semibold uppercase text-ochre-ink">
              <FlaskIcon class="h-3.5 w-3.5 shrink-0" />
              <span>{badgeLabel}</span>
            </p>
            <h2
              id="beta-snapshot-prompt-title"
              class="mt-1.5 font-display text-base font-semibold tracking-[-0.012em] text-ink"
            >
              {heading}
            </h2>
            <p class="mt-0.5 text-xs text-ink-muted">
              Del et anonymiseret udtræk af synk og komme/gå-status (skrubbede
              ugeplaner, opslag, tråde, bilagsudsnit og støjfilter). Gemmes i
              maks. 60 dage og kan slettes fra din konto.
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

        <input
          type="text"
          maxLength={240}
          value={note}
          disabled={locked}
          onInput={(e) => setNote((e.currentTarget as HTMLInputElement).value)}
          placeholder="Valgfri kort kommentar (f.eks. manglende komme/gå-sted)"
          class="w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
        />

        <p class="rounded-xl border border-hairline bg-tinted px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
          <strong>Anonymisering er altid slået til:</strong> Kendte børne-,
          lærer- og afsendernavne, CPR, adresser, telefonnumre og e-mails
          fjernes lokalt før afsendelse, og private 1:1-beskeder / kontaktbøger
          samt private notater udelades altid.
        </p>

        <BetaJsonPreviewPanel
          getPreviewJson={() =>
            buildSnapshotPreviewJson({ state, todayIso, note, reasonCode })
          }
        />

        {sentId && (
          <p class="flex items-center gap-1.5 rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-semibold text-ok-ink">
            <CheckIcon class="h-4 w-4 shrink-0" />
            <span>Sendt (#{sentId.slice(0, 8)}). Tak for din melding!</span>
          </p>
        )}
        {errorMsg && (
          <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
            {errorMsg}
          </p>
        )}
        <div class="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={locked}
            onClick={() => void handleSend()}
            class="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink transition disabled:opacity-60"
          >
            <Icon class={iconCls} />
            <span>{busy ? "Sender…" : sentId ? "Sendt ✓" : confirmLabel}</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            class="min-h-[44px] rounded-[13px] border border-hairline bg-tinted px-3.5 py-2.5 text-xs font-semibold text-ink disabled:opacity-50"
          >
            {sentId ? "Luk" : "Ikke nu"}
          </button>
        </div>
      </div>
    </div>
  );
}
