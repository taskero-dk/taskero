import { useEffect, useState } from "preact/hooks";
import { APP_VERSION, submitBetaFeedback } from "../auth/beta-feedback-api.ts";
import {
  type BetaReportTargetWithMeta,
  buildBetaReportSubmissionFields,
  buildModalBasePayload,
} from "../auth/beta-report-telemetry.ts";
import {
  getBridgePlatform,
  recordBetaFeedbackSubmittedSafe,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { AulaChild, BetaReportTarget } from "../types.ts";
import { CheckIcon, FlagIcon, XIcon } from "./Icons.tsx";

export { buildModalBasePayload };

const REASONS = [
  ["wrong_child", "Forkert barn / vises på alle"],
  ["missing_action", "Overset opgave / mangler detalje"],
  ["wrong_date", "Forkert dato / frist"],
  ["noise", "Støj / irrelevant"],
  ["other", "Andet"],
] as const;

export function resolveDefaultReportReason(
  itemKind: BetaReportTarget["itemKind"],
): string {
  if (itemKind === "sync_snapshot") return "other";
  if (itemKind === "ugeplan" || itemKind === "thread" || itemKind === "post") {
    return "missing_action";
  }
  return "wrong_child";
}

function resolveInitialReportReason(
  target: BetaReportTarget | null,
  override?: string,
): string {
  if (override) return override;
  const preset = (target as BetaReportTargetWithMeta | null)?.initialReasonCode;
  if (preset) return preset;
  return target ? resolveDefaultReportReason(target.itemKind) : "wrong_child";
}

interface BetaReportModalProps {
  target: BetaReportTarget | null;
  childrenList: AulaChild[];
  accountToken: string | null;
  bridge: TaskeroBridge;
  initialReasonCode?: string;
  onNoiseReported?: (target: BetaReportTarget) => void;
  onClose: () => void;
}

export function BetaReportModal({
  target,
  childrenList,
  accountToken,
  bridge,
  initialReasonCode,
  onNoiseReported,
  onClose,
}: BetaReportModalProps) {
  const [reasonCode, setReasonCode] = useState<string>(() =>
    resolveInitialReportReason(target, initialReasonCode),
  );
  const [expectedChild, setExpectedChild] = useState<string>("");
  const [note, setNote] = useState("");
  const [includeRawDetails, setIncludeRawDetails] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reportId, setReportId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!target) return;
    setReasonCode(resolveInitialReportReason(target, initialReasonCode));
    setExpectedChild("");
    setNote("");
    setIncludeRawDetails(false);
    setShowJson(false);
    setBusy(false);
    setCopied(false);
    setReportId(null);
    setErrorMsg(null);
  }, [target, initialReasonCode]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const submission = buildBetaReportSubmissionFields({
    target,
    childrenList,
    excludePrivateThreads: true,
    includeRawDetails,
    anonymize: true,
    expectedChild: expectedChild || null,
    note: note.trim() || null,
    platform: getBridgePlatform(bridge),
  });
  const previewJson = JSON.stringify(
    {
      appVersion: APP_VERSION,
      itemKind: target.itemKind,
      reasonCode,
      assignedChild: submission.assignedChild,
      expectedChild: submission.expectedChild,
      note: submission.note,
      payload: submission.payload,
    },
    null,
    2,
  );

  async function handleSubmit() {
    if (!target) return;
    if (!accountToken) {
      setErrorMsg(
        "Log ind med din Taskero-konto først, eller brug Kopiér JSON.",
      );
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await submitBetaFeedback(bridge, accountToken, {
        appVersion: APP_VERSION,
        itemKind: target.itemKind,
        reasonCode,
        expectedChild: submission.expectedChild,
        assignedChild: submission.assignedChild,
        note: submission.note,
        payload: submission.payload,
      });
      if (res.ok) {
        await recordBetaFeedbackSubmittedSafe(bridge);
        if (reasonCode === "noise" && target.itemKind === "action") {
          onNoiseReported?.(target);
        }
        setReportId(res.reportId ?? "gemt");
      } else {
        setErrorMsg(res.error ?? "Kunne ikke sende feedback.");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleCopy() {
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== "function"
    ) {
      setCopied(false);
      setErrorMsg(
        "Kunne ikke kopiere automatisk - tryk Se JSON-data og markér manuelt.",
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(previewJson);
      setErrorMsg(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setErrorMsg(
        "Kunne ikke kopiere automatisk - tryk Se JSON-data og markér manuelt.",
      );
    }
  }

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div class="paper-card max-h-[90dvh] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl">
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="tnum inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase text-clay-ink">
              <FlagIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Beta-fejlrapportering ({target.itemKind})</span>
            </p>
            <h2 class="mt-0.5 break-words font-display text-sm font-semibold tracking-[-0.012em] text-ink">
              {target.title}
            </h2>
            <p class="tnum mt-0.5 text-[11px] text-ink-muted">
              Aktuelt barn: {target.assignedChild ?? "Fælles / ikke matchet"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Luk"
            class="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl border border-hairline bg-tinted text-ink-muted"
          >
            <XIcon class="h-4 w-4" />
          </button>
        </div>

        <div class="space-y-1.5">
          <p class="text-xs font-semibold text-ink">Hvad er forkert?</p>
          <div class="flex flex-wrap gap-1.5">
            {REASONS.map(([code, label]) => (
              <button
                key={code}
                type="button"
                onClick={() => setReasonCode(code)}
                class={`rounded-xl px-2.5 py-1.5 text-xs font-semibold ${
                  reasonCode === code
                    ? "bg-pine text-pine-ink"
                    : "border border-hairline bg-tinted text-ink-muted"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {reasonCode === "wrong_child" && (
          <div class="space-y-1.5">
            <p class="text-xs font-semibold text-ink">
              Hvilket barn gælder den?
            </p>
            <div class="flex flex-wrap gap-1.5">
              {[
                ...childrenList.map((c) => c.firstName),
                "Fælles (alle børn)",
                "Ingen / irrelevant",
              ].map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setExpectedChild(opt)}
                  class={`rounded-xl px-2.5 py-1.5 text-xs font-semibold ${
                    expectedChild === opt
                      ? "bg-brand text-brand-ink"
                      : "border border-hairline bg-tinted text-ink-muted"
                  }`}
                >
                  {opt}
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <label
            for="beta-report-note"
            class="block text-xs font-semibold text-ink"
          >
            {reasonCode === "missing_action"
              ? "Hvad overså Taskero?"
              : reasonCode === "wrong_date"
                ? "Hvad er den rigtige dato / frist?"
                : "Kommentar (valgfri)"}
          </label>
          <textarea
            id="beta-report-note"
            rows={2}
            value={note}
            onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)}
            placeholder={
              reasonCode === "missing_action"
                ? "F.eks. 'Husk gummistøvler fredag' eller 'Betal 30 kr. senest onsdag'…"
                : reasonCode === "wrong_date"
                  ? "F.eks. 'Skulle være torsdag 4/12, ikke fredag'…"
                  : "F.eks. hvor beskeden kom fra eller hvad der burde stå…"
            }
            class="mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
          />
        </div>

        <label class="flex items-start gap-2 text-xs text-ink-muted">
          <input
            type="checkbox"
            checked={includeRawDetails}
            onChange={(e) =>
              setIncludeRawDetails((e.target as HTMLInputElement).checked)
            }
            class="mt-0.5 h-4 w-4 rounded accent-pine dark:accent-ok"
          />
          <span>
            Medsend rå Aula-metadata &amp; tekstudsnit til parser-forbedring
          </span>
        </label>

        <div class="rounded-xl border border-pine-border bg-pine-soft px-3 py-2 text-[11px] leading-snug text-pine-soft-ink">
          <p class="flex items-start gap-1.5 font-semibold text-ink">
            <CheckIcon class="mt-0.5 h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
            <span>
              Lokal anonymisering: Kendte navne, e-mails &amp; telefonnumre
              renses lokalt, og private 1:1-beskeder / kontaktbøger udelades
              altid (tjek JSON-data før afsendelse).
            </span>
          </p>
        </div>

        <div>
          <button
            type="button"
            onClick={() => setShowJson((v) => !v)}
            class="text-[11px] font-semibold text-ink-muted underline underline-offset-2"
          >
            {showJson ? "Skjul JSON-data" : "Se JSON-data"}
          </button>
          {showJson && (
            <pre class="tnum mt-1.5 max-h-40 overflow-auto rounded-xl border border-hairline bg-tinted p-2.5 text-[11px] text-ink">
              {previewJson}
            </pre>
          )}
        </div>

        {reportId && (
          <p class="flex items-center gap-1.5 rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-semibold text-ok-ink">
            <CheckIcon class="h-4 w-4 shrink-0" />
            <span>Rapport sendt (ID: {reportId}). Tak!</span>
          </p>
        )}

        {errorMsg && (
          <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
            {errorMsg}
          </p>
        )}

        <p class="text-[11px] leading-snug text-ink-subtle">
          Frivillige rapporter anonymiseres altid lokalt før afsendelse, gemmes
          i maks. 60 dage og kan slettes fra din konto (Indstillinger -&gt; Slet
          min konto).
        </p>

        <div class="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={busy || Boolean(reportId)}
            onClick={() => void handleSubmit()}
            class="flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink disabled:opacity-50"
          >
            <FlagIcon class="h-4 w-4 shrink-0" />
            <span>{busy ? "Sender…" : "Send til Beta-log"}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy()}
            class="min-h-[42px] rounded-[13px] border border-hairline bg-tinted px-3.5 py-2.5 text-xs font-semibold text-ink"
          >
            {copied ? "Kopieret ✓" : "Kopiér JSON"}
          </button>
        </div>
      </div>
    </div>
  );
}
