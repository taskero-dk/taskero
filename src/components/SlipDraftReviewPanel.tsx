import { useState } from "preact/hooks";
import type { SlipDraftItem } from "../aula/slip-draft.ts";
import type { AulaChild } from "../types.ts";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  SparklesIcon,
} from "./Icons.tsx";
import { SlipDraftItemCard } from "./SlipDraftItemCard.tsx";

export interface SlipDraftReviewPanelProps {
  drafts: SlipDraftItem[];
  ocrText: string;
  engineLabel: string;
  fallbackBlankUsed: boolean;
  hasEditedDrafts?: boolean;
  childrenList: AulaChild[];
  saving: boolean;
  onChangeDraft: (draftId: string, patch: Partial<SlipDraftItem>) => void;
  onRemoveDraft: (draftId: string) => void;
  onAddDraft: () => void;
  onBackToSource: () => void;
  onConfirm: () => void;
}

export function SlipDraftReviewPanel({
  drafts,
  ocrText,
  engineLabel,
  fallbackBlankUsed,
  hasEditedDrafts = false,
  childrenList,
  saving,
  onChangeDraft,
  onRemoveDraft,
  onAddDraft,
  onBackToSource,
  onConfirm,
}: SlipDraftReviewPanelProps) {
  const [showRawOcr, setShowRawOcr] = useState(false);
  const [localEdited, setLocalEdited] = useState(false);
  const isEdited = hasEditedDrafts || localEdited;
  const markChange = (draftId: string, patch: Partial<SlipDraftItem>) => {
    setLocalEdited(true);
    onChangeDraft(draftId, patch);
  };
  const markRemove = (draftId: string) => {
    setLocalEdited(true);
    onRemoveDraft(draftId);
  };
  const markAdd = () => {
    setLocalEdited(true);
    onAddDraft();
  };
  const allHaveTitles =
    drafts.length > 0 && drafts.every((d) => d.title.trim().length > 0);
  const confirmLabel =
    drafts.length <= 1
      ? "Bekræft og tilføj til opgaver"
      : `Bekræft alle (${drafts.length}) og tilføj`;

  return (
    <div class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-pine-border bg-pine-soft px-3 py-2 text-xs text-pine-soft-ink">
        <span class="inline-flex items-center gap-1.5 font-semibold">
          <SparklesIcon class="h-3.5 w-3.5 shrink-0" />
          <span>Tjek og ret felterne, før de kommer i opgavestrømmen</span>
        </span>
        {engineLabel && (
          <span class="tnum rounded-full border border-hairline bg-card px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
            {engineLabel}
          </span>
        )}
      </div>

      {fallbackBlankUsed && (
        <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-xs font-medium text-ochre-ink">
          Vi fandt ikke automatisk en dato på sedlen. Tjek eller udfyld
          oplysningerne herunder, før du bekræfter.
        </p>
      )}

      {ocrText.trim() && (
        <div>
          <button
            type="button"
            onClick={() => setShowRawOcr((prev) => !prev)}
            class="inline-flex items-center gap-1 text-xs font-semibold text-ink-muted"
          >
            <span>
              {showRawOcr ? "Skjul scannet tekst" : "Vis scannet OCR-tekst"}
            </span>
            {showRawOcr ? (
              <ChevronUpIcon class="h-3.5 w-3.5" />
            ) : (
              <ChevronDownIcon class="h-3.5 w-3.5" />
            )}
          </button>
          {showRawOcr && (
            <pre class="mt-1.5 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl border border-hairline bg-tinted p-2.5 text-[11px] leading-relaxed text-ink">
              {ocrText}
            </pre>
          )}
        </div>
      )}

      {drafts.length === 0 ? (
        <div class="space-y-2 rounded-2xl border border-dashed border-hairline bg-tinted p-4 text-center">
          <p class="text-xs font-medium text-ink-muted">
            Ingen opgaver valgt fra sedlen endnu.
          </p>
          <button
            type="button"
            onClick={markAdd}
            class="rounded-[13px] bg-brand px-3 py-2 text-xs font-semibold text-brand-ink"
          >
            + Tilføj opgave manuelt
          </button>
        </div>
      ) : (
        <div class="space-y-2.5">
          {drafts.map((draft, idx) => (
            <SlipDraftItemCard
              key={draft.draftId}
              draft={draft}
              index={idx}
              totalCount={drafts.length}
              childrenList={childrenList}
              onChange={markChange}
              onRemove={markRemove}
            />
          ))}
          <button
            type="button"
            onClick={markAdd}
            class="w-full rounded-xl border border-dashed border-hairline py-2 text-xs font-semibold text-ink-muted transition hover:bg-tinted"
          >
            + Tilføj ekstra opgave fra sedlen
          </button>
        </div>
      )}

      {isEdited && (
        <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-xs font-medium text-ochre-ink">
          Du har rettet i felterne - kører du &quot;Gennemgå udtrukne
          felter&quot; igen efter &quot;Ret tekst&quot;, overskrives dine
          rettelser.
        </p>
      )}

      <div class="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onBackToSource}
          disabled={saving}
          class="min-h-[44px] rounded-[13px] border border-hairline bg-tinted px-3.5 text-xs font-semibold text-ink disabled:opacity-50"
        >
          Ret tekst
        </button>
        <button
          type="button"
          onClick={onConfirm}
          disabled={saving || !allHaveTitles}
          class="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 text-sm font-semibold text-pine-ink transition active:scale-[0.98] disabled:opacity-40"
        >
          <CheckIcon class="h-4 w-4 shrink-0" />
          <span>{saving ? "Gemmer…" : confirmLabel}</span>
        </button>
      </div>
    </div>
  );
}
