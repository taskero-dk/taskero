import type { ItemType } from "skole-parser";
import { useState } from "preact/hooks";
import type { SlipDraftItem } from "../aula/slip-draft.ts";
import type { AulaChild } from "../types.ts";
import {
  ActionTypeBadge,
  ChevronDownIcon,
  ChevronUpIcon,
  TrashIcon,
} from "./Icons.tsx";

const TYPE_OPTIONS: Array<{ value: ItemType; label: string }> = [
  { value: "husk", label: "Husk / pak" },
  { value: "tur", label: "Tur / udflugt" },
  { value: "foedselsdag", label: "Fødselsdag" },
  { value: "betaling", label: "Betaling" },
  { value: "svarfrist", label: "Svarfrist" },
  { value: "aendring", label: "Skemaændring" },
];

const INPUT_CLS =
  "mt-1 w-full rounded-xl border border-hairline bg-card px-3 py-2 text-xs font-medium text-ink placeholder:text-ink-subtle focus:border-pine focus:outline-none dark:focus:border-ok";

const LABEL_CLS =
  "block text-[11px] font-semibold tracking-wide text-ink-muted uppercase";

export interface SlipDraftItemCardProps {
  draft: SlipDraftItem;
  index: number;
  totalCount: number;
  childrenList: AulaChild[];
  onChange: (draftId: string, patch: Partial<SlipDraftItem>) => void;
  onRemove: (draftId: string) => void;
}

export function SlipDraftItemCard({
  draft,
  index,
  totalCount,
  childrenList,
  onChange,
  onRemove,
}: SlipDraftItemCardProps) {
  const hasSecondary = Boolean(
    draft.rsvpPhone || draft.mobilePayBox || draft.amountDkk || draft.url,
  );
  const [showDetails, setShowDetails] = useState(hasSecondary);
  const titleEmpty = !draft.title.trim();

  return (
    <div class="space-y-3 rounded-2xl border border-hairline bg-tinted p-3.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex min-w-0 flex-1 items-center gap-2">
          <ActionTypeBadge type={draft.type} />
          <select
            aria-label="Opgavetype"
            value={draft.type}
            onChange={(e) =>
              onChange(draft.draftId, {
                type: (e.target as HTMLSelectElement).value as ItemType,
              })
            }
            class="min-h-[34px] rounded-lg border border-hairline bg-card px-2 text-xs font-semibold text-ink"
          >
            {TYPE_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {totalCount > 1 && (
            <span class="tnum rounded-full border border-hairline bg-card px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
              #{index + 1}
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={`Fjern forslag ${index + 1}`}
          onClick={() => onRemove(draft.draftId)}
          class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-muted transition hover:bg-clay-tint hover:text-clay-ink"
        >
          <TrashIcon class="h-4 w-4" />
        </button>
      </div>

      <div>
        <label class={LABEL_CLS}>
          Overskrift
          <input
            type="text"
            value={draft.title}
            placeholder="F.eks. Fødselsdag hos Noah"
            onInput={(e) =>
              onChange(draft.draftId, {
                title: (e.target as HTMLInputElement).value,
              })
            }
            class={`${INPUT_CLS} ${titleEmpty ? "border-clay" : ""}`}
          />
        </label>
        {titleEmpty && (
          <p class="mt-1 text-[11px] font-semibold text-clay-ink">
            Skriv en overskrift eller fjern kortet.
          </p>
        )}
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <div class="min-w-0">
          <div class="flex items-center justify-between">
            <span class={LABEL_CLS}>Dato</span>
            {draft.date && (
              <button
                type="button"
                onClick={() => onChange(draft.draftId, { date: null })}
                class="text-[11px] font-semibold text-ink-muted underline"
              >
                Ryd
              </button>
            )}
          </div>
          <input
            type="date"
            aria-label="Dato"
            value={draft.date ?? ""}
            onInput={(e) =>
              onChange(draft.draftId, {
                date: (e.target as HTMLInputElement).value || null,
              })
            }
            class={INPUT_CLS}
          />
        </div>

        <div class="min-w-0">
          <div class="flex items-center justify-between">
            <span class={LABEL_CLS}>Svarfrist</span>
            {draft.deadline && (
              <button
                type="button"
                onClick={() => onChange(draft.draftId, { deadline: null })}
                class="text-[11px] font-semibold text-ink-muted underline"
              >
                Ryd
              </button>
            )}
          </div>
          <input
            type="date"
            aria-label="Svarfrist"
            value={draft.deadline ?? ""}
            onInput={(e) =>
              onChange(draft.draftId, {
                deadline: (e.target as HTMLInputElement).value || null,
              })
            }
            class={INPUT_CLS}
          />
        </div>
      </div>

      <div class="grid grid-cols-2 gap-2.5">
        <label class={LABEL_CLS}>
          Tidspunkt
          <input
            type="text"
            value={draft.timeText}
            placeholder="F.eks. kl. 14:00 - 17:00"
            onInput={(e) =>
              onChange(draft.draftId, {
                timeText: (e.target as HTMLInputElement).value,
              })
            }
            class={INPUT_CLS}
          />
        </label>

        <label class={LABEL_CLS}>
          Adresse / sted
          <input
            type="text"
            value={draft.address}
            placeholder="F.eks. Skovvej 12"
            onInput={(e) =>
              onChange(draft.draftId, {
                address: (e.target as HTMLInputElement).value,
              })
            }
            class={INPUT_CLS}
          />
        </label>
      </div>

      {childrenList.length > 0 && (
        <label class={LABEL_CLS}>
          Barn
          <select
            value={draft.child}
            onChange={(e) =>
              onChange(draft.draftId, {
                child: (e.target as HTMLSelectElement).value,
              })
            }
            class={INPUT_CLS}
          >
            <option value="">Fælles / alle børn</option>
            {childrenList.map((ch) => (
              <option key={ch.id} value={ch.firstName}>
                {ch.firstName} ({ch.className || ch.institutionName})
              </option>
            ))}
          </select>
        </label>
      )}

      <button
        type="button"
        onClick={() => setShowDetails((prev) => !prev)}
        class="inline-flex items-center gap-1 text-[11px] font-semibold text-pine dark:text-ok"
      >
        <span>
          {showDetails
            ? "Skjul SU, betaling og uddrag"
            : "Ret SU, MobilePay, beløb eller uddrag"}
        </span>
        {showDetails ? (
          <ChevronUpIcon class="h-3.5 w-3.5" />
        ) : (
          <ChevronDownIcon class="h-3.5 w-3.5" />
        )}
      </button>

      {showDetails && (
        <div class="space-y-2.5 border-t border-hairline pt-2.5">
          <div class="grid grid-cols-2 gap-2.5">
            <label class={LABEL_CLS}>
              SU / telefon
              <input
                type="text"
                value={draft.rsvpPhone}
                placeholder="F.eks. 20304050"
                onInput={(e) =>
                  onChange(draft.draftId, {
                    rsvpPhone: (e.target as HTMLInputElement).value,
                  })
                }
                class={INPUT_CLS}
              />
            </label>
            <label class={LABEL_CLS}>
              Beløb (kr.)
              <input
                type="text"
                inputMode="numeric"
                value={draft.amountDkk}
                placeholder="F.eks. 150"
                onInput={(e) =>
                  onChange(draft.draftId, {
                    amountDkk: (e.target as HTMLInputElement).value,
                  })
                }
                class={INPUT_CLS}
              />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <label class={LABEL_CLS}>
              MobilePay / boks
              <input
                type="text"
                value={draft.mobilePayBox}
                placeholder="F.eks. 9876XY"
                onInput={(e) =>
                  onChange(draft.draftId, {
                    mobilePayBox: (e.target as HTMLInputElement).value,
                  })
                }
                class={INPUT_CLS}
              />
            </label>
            <label class={LABEL_CLS}>
              Link
              <input
                type="url"
                value={draft.url}
                placeholder="https://..."
                onInput={(e) =>
                  onChange(draft.draftId, {
                    url: (e.target as HTMLInputElement).value,
                  })
                }
                class={INPUT_CLS}
              />
            </label>
          </div>
          <label class={LABEL_CLS}>
            Note / OCR-uddrag
            <textarea
              rows={2}
              value={draft.quote}
              onInput={(e) =>
                onChange(draft.draftId, {
                  quote: (e.target as HTMLTextAreaElement).value,
                })
              }
              class={INPUT_CLS}
            />
          </label>
        </div>
      )}
    </div>
  );
}
