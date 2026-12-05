import { useEffect, useRef, useState } from "preact/hooks";
import {
  capturePhotoOcr,
  type OcrOutcome,
  pickFileOcr,
  resolveIntakeInitialBanner,
} from "../aula/share-intake.ts";
import {
  createBlankSlipDraft,
  type ExtractSlipDraftsResult,
  type SlipDraftItem,
} from "../aula/slip-draft.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild } from "../types.ts";
import { CameraIcon, FileTextIcon, SparklesIcon, XIcon } from "./Icons.tsx";
import { SlipDraftReviewPanel } from "./SlipDraftReviewPanel.tsx";

export interface IntakeModalProps {
  open: boolean;
  childrenList: AulaChild[];
  bridge: TaskeroBridge;
  initialText: string;
  initialError?: string;
  sourceLabel?: string;
  defaultChild?: string;
  autoExtract?: boolean;
  requestNonce?: number;
  onClose: () => void;
  onExtractDrafts: (
    text: string,
    childName?: string,
  ) => Promise<ExtractSlipDraftsResult>;
  onConfirmDrafts: (drafts: SlipDraftItem[]) => Promise<number>;
}

export function IntakeModal({
  open,
  childrenList,
  bridge,
  initialText,
  initialError,
  sourceLabel,
  defaultChild,
  autoExtract,
  requestNonce = 0,
  onClose,
  onExtractDrafts,
  onConfirmDrafts,
}: IntakeModalProps) {
  const [step, setStep] = useState<"capture" | "review">("capture");
  const [text, setText] = useState(initialText);
  const [selectedChild, setSelectedChild] = useState(defaultChild ?? "");
  const [drafts, setDrafts] = useState<SlipDraftItem[]>([]);
  const [meta, setMeta] = useState({ ocr: "", engine: "", blank: false });
  const [hasEditedDrafts, setHasEditedDrafts] = useState(false);
  const [confirmReextract, setConfirmReextract] = useState(false);
  const [busy, setBusy] = useState<"ocr" | "extract" | "save" | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const seqRef = useRef(0);
  const extractFnRef = useRef(onExtractDrafts);
  extractFnRef.current = onExtractDrafts;

  async function runExtractAndReview(inputText: string, childName: string) {
    const trimmed = inputText.trim();
    if (!trimmed) {
      setError("Indsæt tekst eller tag et foto først.");
      return;
    }
    const seq = ++seqRef.current;
    setBusy("extract");
    setError(null);
    try {
      const res = await extractFnRef.current(trimmed, childName || undefined);
      if (seq !== seqRef.current) return;
      if (res.drafts.length === 0) {
        setError("Kunne ikke forberede forslag fra teksten.");
        return;
      }
      setDrafts(res.drafts);
      setMeta({
        ocr: res.normalizedOcrText || trimmed,
        engine: res.engineLabel,
        blank: res.fallbackBlankUsed,
      });
      setHasEditedDrafts(false);
      setConfirmReextract(false);
      setStep("review");
    } catch (err) {
      if (seq === seqRef.current)
        setError(err instanceof Error ? err.message : "Analyse fejlede");
    } finally {
      if (seq === seqRef.current) setBusy((b) => (b === "extract" ? null : b));
    }
  }

  useEffect(() => {
    if (!open) {
      seqRef.current += 1;
      return;
    }
    const childInit = defaultChild ?? "";
    const banner = resolveIntakeInitialBanner(
      initialText,
      sourceLabel,
      initialError,
    );
    setStep("capture");
    setText(initialText);
    setSelectedChild(childInit);
    setDrafts([]);
    setMeta({ ocr: "", engine: "", blank: false });
    setHasEditedDrafts(false);
    setConfirmReextract(false);
    setBusy(null);
    setError(banner.error);
    setStatusMsg(banner.statusMsg);
    if (autoExtract && initialText.trim())
      void runExtractAndReview(initialText, childInit);
  }, [
    open,
    requestNonce,
    initialText,
    initialError,
    sourceLabel,
    defaultChild,
    autoExtract,
  ]);

  if (!open) return null;
  const canTakePhoto = typeof bridge.capturePhotoFromCamera === "function";
  const [busyOcr, busyExtract, busySave] = [
    busy === "ocr",
    busy === "extract",
    busy === "save",
  ];

  async function runOcrOutcome(fn: () => Promise<OcrOutcome>) {
    setBusy("ocr");
    setError(null);
    setStatusMsg(null);
    try {
      const res = await fn();
      if (!res.ok) {
        if (!res.cancelled) setError(res.error);
        return;
      }
      setText(res.text);
      setStatusMsg(res.statusMsg);
      await runExtractAndReview(res.text, selectedChild);
    } finally {
      setBusy((b) => (b === "ocr" ? null : b));
    }
  }

  const handleCapturePhoto = () =>
    canTakePhoto && runOcrOutcome(() => capturePhotoOcr(bridge));
  const handleFilePick = (file: File | undefined) =>
    file && runOcrOutcome(() => pickFileOcr(bridge, file));

  async function handleConfirm() {
    setBusy("save");
    setError(null);
    try {
      const added = await onConfirmDrafts(drafts);
      if (added > 0) onClose();
      else
        setError("Tilføj en overskrift på mindst én opgave før bekræftelse.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunne ikke gemme opgaver");
    } finally {
      setBusy(null);
    }
  }

  const editDrafts = (fn: (prev: SlipDraftItem[]) => SlipDraftItem[]) => {
    setHasEditedDrafts(true);
    setDrafts(fn);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan seddel eller bekræft udtræk"
      class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-0 backdrop-blur-xs sm:items-center sm:p-4"
    >
      <div class="paper-card flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-[24px] border border-hairline bg-card text-ink shadow-xl sm:rounded-[22px]">
        <div class="flex shrink-0 items-center justify-between border-b border-hairline px-5 pt-4 pb-3">
          <div>
            <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
              {step === "review"
                ? "Bekræft oplysninger fra seddel"
                : "Indscan seddel eller del tekst"}
            </h2>
            <p class="tnum text-[11px] font-medium text-ink-muted">
              {step === "review"
                ? "Trin 2 af 2 · Intet gemmes før du bekræfter"
                : "Trin 1 af 2 · Foto, PDF eller tekst"}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Luk"
            class="inline-flex h-10 w-10 items-center justify-center rounded-full text-ink-muted hover:bg-tinted"
          >
            <XIcon class="h-5 w-5" />
          </button>
        </div>

        <div class="flex-1 space-y-3 overflow-y-auto px-5 py-4">
          {step === "capture" ? (
            <>
              <div
                class={`grid gap-2 ${canTakePhoto ? "grid-cols-2" : "grid-cols-1"}`}
              >
                {canTakePhoto && (
                  <button
                    type="button"
                    disabled={busyOcr || busyExtract}
                    onClick={handleCapturePhoto}
                    class="flex min-h-[44px] items-center justify-center gap-2 rounded-[13px] border border-pine-border bg-pine-soft px-3 text-xs font-semibold text-pine-soft-ink disabled:opacity-50"
                  >
                    <CameraIcon class="h-4 w-4 shrink-0" />
                    <span>{busyOcr ? "Scanner..." : "Tag foto"}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyOcr || busyExtract}
                  onClick={() => fileRef.current?.click()}
                  class="flex min-h-[44px] items-center justify-center gap-2 rounded-[13px] border border-hairline bg-tinted px-3 text-xs font-semibold text-ink disabled:opacity-50"
                >
                  <FileTextIcon class="h-4 w-4 shrink-0" />
                  <span>{busyOcr ? "Scanner..." : "Vælg billede/PDF"}</span>
                </button>
              </div>
              <input
                ref={fileRef}
                type="file"
                accept="image/*,application/pdf"
                class="hidden"
                onChange={(e) =>
                  void handleFilePick((e.target as HTMLInputElement).files?.[0])
                }
              />
              {childrenList.length > 0 && (
                <select
                  aria-label="Barn"
                  value={selectedChild}
                  onChange={(e) =>
                    setSelectedChild((e.target as HTMLSelectElement).value)
                  }
                  class="w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs font-medium text-ink outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
                >
                  <option value="">Fælles / alle børn</option>
                  {childrenList.map((ch) => (
                    <option key={ch.id} value={ch.firstName}>
                      {ch.firstName} ({ch.className || ch.institutionName})
                    </option>
                  ))}
                </select>
              )}
              <textarea
                rows={5}
                value={text}
                onInput={(e) =>
                  setText((e.target as HTMLTextAreaElement).value)
                }
                placeholder="Indsæt sms, seddeltekst eller scan billede/PDF..."
                class="w-full rounded-2xl border border-hairline bg-tinted p-3 text-sm leading-relaxed text-ink placeholder:text-ink-subtle outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
              />
              {statusMsg && (
                <p class="text-xs font-medium text-ok-ink">{statusMsg}</p>
              )}
              {error && (
                <p class="text-xs font-medium text-clay-ink">{error}</p>
              )}
              {hasEditedDrafts && drafts.length > 0 && (
                <div class="space-y-1.5 rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-xs text-ochre-ink">
                  <p class="font-medium">
                    {confirmReextract
                      ? "Tryk igen for at nulstille dine manuelle rettelser og udtrække på ny."
                      : "Du har rettet i felterne. Ny udtrækning overskriver dine ændringer."}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmReextract(false);
                      setStep("review");
                    }}
                    class="font-semibold underline"
                  >
                    Tilbage til dine rettelser
                  </button>
                </div>
              )}
              <button
                type="button"
                disabled={busyOcr || busyExtract || !text.trim()}
                onClick={() => {
                  if (
                    hasEditedDrafts &&
                    drafts.length > 0 &&
                    !confirmReextract
                  ) {
                    setConfirmReextract(true);
                    return;
                  }
                  void runExtractAndReview(text, selectedChild);
                }}
                class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[13px] bg-pine px-4 text-sm font-semibold text-pine-ink disabled:opacity-40"
              >
                <SparklesIcon class="h-4 w-4 shrink-0" />
                <span>
                  {busyExtract
                    ? "Analyserer seddel…"
                    : confirmReextract
                      ? "Overskriv rettelser & gennemgå igen"
                      : "Gennemgå udtrukne felter"}
                </span>
              </button>
            </>
          ) : (
            <>
              {error && (
                <p class="text-xs font-medium text-clay-ink">{error}</p>
              )}
              <SlipDraftReviewPanel
                drafts={drafts}
                ocrText={meta.ocr}
                engineLabel={meta.engine}
                fallbackBlankUsed={meta.blank}
                hasEditedDrafts={hasEditedDrafts}
                childrenList={childrenList}
                saving={busySave}
                onChangeDraft={(id, patch) =>
                  editDrafts((p) =>
                    p.map((d) => (d.draftId === id ? { ...d, ...patch } : d)),
                  )
                }
                onRemoveDraft={(id) =>
                  editDrafts((p) => p.filter((d) => d.draftId !== id))
                }
                onAddDraft={() =>
                  editDrafts((p) => [
                    ...p,
                    createBlankSlipDraft({
                      child: selectedChild || undefined,
                      text: meta.ocr || text,
                    }),
                  ])
                }
                onBackToSource={() => {
                  setError(null);
                  setConfirmReextract(false);
                  setStep("capture");
                }}
                onConfirm={handleConfirm}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}
