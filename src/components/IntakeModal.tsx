import { useEffect, useRef, useState } from "preact/hooks";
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

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const comma = raw.indexOf(",");
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(new Error("Kunne ikke læse fil"));
    reader.readAsDataURL(file);
  });
}

export function IntakeModal({
  open,
  childrenList,
  bridge,
  initialText,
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
  const [normalizedOcr, setNormalizedOcr] = useState("");
  const [engineLabel, setEngineLabel] = useState("");
  const [fallbackBlankUsed, setFallbackBlankUsed] = useState(false);
  const [busyOcr, setBusyOcr] = useState(false);
  const [busyExtract, setBusyExtract] = useState(false);
  const [busySave, setBusySave] = useState(false);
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
    setBusyExtract(true);
    setError(null);
    try {
      const res = await extractFnRef.current(trimmed, childName || undefined);
      if (seq !== seqRef.current) return;
      if (res.drafts.length === 0) {
        setError("Kunne ikke forberede forslag fra teksten.");
        return;
      }
      setDrafts(res.drafts);
      setNormalizedOcr(res.normalizedOcrText || trimmed);
      setEngineLabel(res.engineLabel);
      setFallbackBlankUsed(res.fallbackBlankUsed);
      setStep("review");
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err instanceof Error ? err.message : "Analyse fejlede");
    } finally {
      if (seq === seqRef.current) setBusyExtract(false);
    }
  }

  useEffect(() => {
    if (!open) {
      seqRef.current += 1;
      return;
    }
    const seq = ++seqRef.current;
    const childInit = defaultChild ?? "";
    setStep("capture");
    setText(initialText);
    setSelectedChild(childInit);
    setDrafts([]);
    setNormalizedOcr("");
    setEngineLabel("");
    setFallbackBlankUsed(false);
    setBusyOcr(false);
    setBusyExtract(false);
    setBusySave(false);
    setError(null);
    setStatusMsg(sourceLabel ? `${sourceLabel} · Klar til gennemgang` : null);

    if (autoExtract && initialText.trim()) {
      void runExtractAndReview(initialText, childInit);
    } else if (seq !== seqRef.current) {
      return;
    }
  }, [open, requestNonce, initialText, sourceLabel, defaultChild, autoExtract]);

  if (!open) return null;
  const canTakePhoto = typeof bridge.capturePhotoFromCamera === "function";

  async function handleCapturePhoto() {
    if (!bridge.capturePhotoFromCamera) return;
    setBusyOcr(true);
    setError(null);
    setStatusMsg(null);
    try {
      const shot = await bridge.capturePhotoFromCamera();
      if (!shot.ok || shot.cancelled || !shot.uri) {
        if (!shot.cancelled) {
          setError(shot.error ?? "Kamera kunne ikke åbnes");
        }
        return;
      }
      const res = await bridge.extractImageOrPdfText({
        sourceUri: shot.uri,
        mimeType: shot.mimeType ?? "image/jpeg",
        fileName: shot.fileName ?? "seddel.jpg",
      });
      if (!res.ok || !res.text.trim()) {
        setError(res.error ?? "Ingen læsbar tekst fundet på billedet");
        return;
      }
      setText(res.text);
      setStatusMsg(`Foto scannet med ${res.engine}`);
      await runExtractAndReview(res.text, selectedChild);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Foto-OCR fejlede");
    } finally {
      setBusyOcr(false);
    }
  }

  async function handleFilePick(file: File | undefined) {
    if (!file) return;
    setBusyOcr(true);
    setError(null);
    setStatusMsg(null);
    try {
      const base64Data = await readFileAsBase64(file);
      const res = await bridge.extractImageOrPdfText({
        base64Data,
        mimeType: file.type || "image/jpeg",
        fileName: file.name,
      });
      if (!res.ok || !res.text.trim()) {
        setError(res.error ?? "Kunne ikke udtrække tekst fra filen");
        return;
      }
      setText(res.text);
      setStatusMsg(`Scannet med ${res.engine} (${res.pages} side)`);
      await runExtractAndReview(res.text, selectedChild);
    } catch (err) {
      setError(err instanceof Error ? err.message : "OCR fejlede");
    } finally {
      setBusyOcr(false);
    }
  }

  async function handleConfirm() {
    setBusySave(true);
    setError(null);
    try {
      const added = await onConfirmDrafts(drafts);
      if (added > 0) {
        onClose();
      } else {
        setError("Tilføj en overskrift på mindst én opgave før bekræftelse.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Kunne ikke gemme opgaver");
    } finally {
      setBusySave(false);
    }
  }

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
                  handleFilePick((e.target as HTMLInputElement).files?.[0])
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
              <button
                type="button"
                disabled={busyOcr || busyExtract || !text.trim()}
                onClick={() => runExtractAndReview(text, selectedChild)}
                class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[13px] bg-pine px-4 text-sm font-semibold text-pine-ink disabled:opacity-40"
              >
                <SparklesIcon class="h-4 w-4 shrink-0" />
                <span>
                  {busyExtract
                    ? "Analyserer seddel…"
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
                ocrText={normalizedOcr}
                engineLabel={engineLabel}
                fallbackBlankUsed={fallbackBlankUsed}
                childrenList={childrenList}
                saving={busySave}
                onChangeDraft={(draftId, patch) =>
                  setDrafts((prev) =>
                    prev.map((d) =>
                      d.draftId === draftId ? { ...d, ...patch } : d,
                    ),
                  )
                }
                onRemoveDraft={(draftId) =>
                  setDrafts((prev) => prev.filter((d) => d.draftId !== draftId))
                }
                onAddDraft={() =>
                  setDrafts((prev) => [
                    ...prev,
                    createBlankSlipDraft({
                      child: selectedChild || undefined,
                      text: normalizedOcr || text,
                    }),
                  ])
                }
                onBackToSource={() => {
                  setError(null);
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
