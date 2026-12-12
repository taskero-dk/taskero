import { useState } from "preact/hooks";
import type { SchoolPioneerAccountStatus } from "../types.ts";
import { BetaSnapshotPromptModal } from "./BetaSnapshotPromptModal.tsx";
import { FlaskIcon } from "./Icons.tsx";

export interface SchoolPioneerCardProps {
  pioneer: SchoolPioneerAccountStatus;
  mode: "demo" | "live";
  variant: "banner" | "full";
  onSendWeeklyFeedback: (
    anonymize: boolean,
    note?: string,
  ) => Promise<{ ok: boolean; reportId?: string; error?: string }>;
}

function statusBadge(pioneer: SchoolPioneerAccountStatus): {
  label: string;
  cls: string;
} {
  switch (pioneer.compliance) {
    case "verified":
      return {
        label: "Verificeret ✓",
        cls: "bg-pine text-pine-ink",
      };
    case "on_track":
      return {
        label: `I mål (${pioneer.daysUntilDue}d tilbage)`,
        cls: "bg-ok-tint text-ok-ink",
      };
    case "due":
      return {
        label: "Ugens feedback mangler",
        cls: "border border-ochre-border bg-ochre-tint text-ochre-ink",
      };
    case "overdue":
      return {
        label: `Forsinket ${pioneer.daysOverdue} d.`,
        cls: "bg-clay text-pine-ink",
      };
    case "revoked":
      return {
        label: "Ophørt",
        cls: "border border-hairline bg-tinted text-ink-muted",
      };
  }
}

export function SchoolPioneerCard({
  pioneer,
  mode,
  variant,
  onSendWeeklyFeedback,
}: SchoolPioneerCardProps) {
  const [note, setNote] = useState("");
  const [previewOpen, setPreviewOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (
    variant === "banner" &&
    (mode !== "live" ||
      (pioneer.compliance !== "due" && pioneer.compliance !== "overdue"))
  ) {
    return null;
  }

  const badge = statusBadge(pioneer);
  const isWarning =
    pioneer.compliance === "due" || pioneer.compliance === "overdue";

  async function handleConfirmSend(
    _anonymize: boolean,
    _excludePrivate: boolean,
    submittedNote?: string,
  ) {
    if (mode !== "live") {
      return { ok: false, error: "Log ind på Aula først." };
    }
    setErrMsg(null);
    setStatusMsg(null);
    const res = await onSendWeeklyFeedback(true, submittedNote ?? note);
    if (res.ok) {
      setNote("");
      setStatusMsg(
        `✓ Ugentligt beta-feedback sendt (#${(res.reportId ?? "").slice(0, 8)})`,
      );
    } else {
      setErrMsg(res.error ?? "Kunne ikke sende ugentligt feedback.");
    }
    return res;
  }

  return (
    <section
      class={`paper-card space-y-2.5 rounded-[20px] border p-4 text-ink ${
        isWarning
          ? "border-ochre-border bg-ochre-tint"
          : "border-pine-border bg-pine-soft"
      }`}
    >
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <p
            class={`tnum text-[11px] font-semibold tracking-[0.03em] ${
              isWarning ? "text-ochre-ink" : "text-pine-soft-ink"
            }`}
          >
            Skole-pioner · {pioneer.schoolName}
          </p>
          {variant === "full" ? (
            <p class="mt-0.5 text-xs text-ink-muted">
              Gratis adgang for hele husstanden t.o.m.{" "}
              <strong class="tnum font-semibold text-ink">
                {pioneer.expiresAt.slice(0, 10)}
              </strong>{" "}
              · {pioneer.fullFeedbackCount} anonymiserede ugerapporter · Næste
              frist{" "}
              <strong class="tnum font-semibold text-ink">
                {pioneer.nextFeedbackDueAt.slice(0, 10)}
              </strong>
            </p>
          ) : (
            <p class="mt-0.5 text-xs font-semibold text-ochre-ink">
              {pioneer.compliance === "overdue"
                ? `Din ugentlige anonymiserede ugerapport er ${pioneer.daysOverdue} d. forsinket`
                : `Tid til ugens anonymiserede ugerapport (frist ${pioneer.nextFeedbackDueAt.slice(0, 10)})`}
            </p>
          )}
        </div>
        <span
          class={`tnum shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${badge.cls}`}
        >
          {badge.label}
        </span>
      </div>

      {variant === "full" && (
        <input
          type="text"
          value={note}
          onInput={(e) => setNote((e.target as HTMLInputElement).value)}
          placeholder="Noget der drillede i ugens overblik denne uge? (valgfri)"
          class="w-full rounded-xl border border-hairline bg-card px-3 py-2 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-pine dark:focus:border-ok"
        />
      )}

      <p class="rounded-xl border border-pine-border bg-card/70 px-3 py-2 text-[11px] font-medium leading-snug text-pine-soft-ink">
        Fast tryghedsgaranti: Børne-/forældrenavne, telefonnumre &amp; private
        1:1-beskeder udelades altid automatisk før afsendelse.
      </p>

      <button
        type="button"
        disabled={mode !== "live"}
        onClick={() => {
          setErrMsg(null);
          setPreviewOpen(true);
        }}
        class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3.5 py-2 text-xs font-semibold text-pine-ink transition disabled:opacity-50"
      >
        <FlaskIcon class="h-4 w-4 shrink-0" />
        <span>Gennemse &amp; send anonymiseret ugerapport</span>
      </button>

      <BetaSnapshotPromptModal
        open={previewOpen}
        reasonCode="weekly_pioneer_feedback"
        initialNote={note}
        badgeLabel="Skole-pioner · Forhåndsvisning"
        heading="Gennemse ugens anonymiserede ugerapport"
        confirmLabel="Bekræft & send ugerapport nu"
        onClose={() => setPreviewOpen(false)}
        onSendSnapshot={handleConfirmSend}
      />

      {mode !== "live" && (
        <p class="text-[11px] font-medium text-ochre-ink">
          Log ind på Aula først, så din rigtige skole-synk kan sendes med.
        </p>
      )}
      {statusMsg && (
        <p class="tnum text-[11px] font-semibold text-ok-ink">{statusMsg}</p>
      )}
      {errMsg && (
        <p class="text-[11px] font-semibold text-clay-ink">{errMsg}</p>
      )}
    </section>
  );
}
