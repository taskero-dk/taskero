import { parseIsoParts } from "skole-parser";
import { useEffect, useState } from "preact/hooks";
import type { ChildWeekScheduleMap } from "../aula/samvaer-schedule.ts";
import { getIsoWeekday } from "../manual/manual-reminders-recurrence.ts";
import {
  buildInitialManualForm,
  type IsoWeekday,
  type ManualModalFormState,
  type ManualReminderDraft,
  type ManualReminderPreset,
  type ManualReminderRule,
} from "../manual/manual-reminders-types.ts";
import type { AulaChild } from "../types.ts";
import {
  CheckIcon,
  PlusIcon,
  ShieldLockIcon,
  TrashIcon,
  XIcon,
} from "./Icons.tsx";
import {
  CategorySelector,
  ChildScopeSelector,
  OneOffScheduleSection,
  PresetChipsRow,
  RecurrenceFieldsSection,
} from "./ManualReminderFormParts.tsx";

export interface ManualReminderModalProps {
  open: boolean;
  todayIso: string;
  childrenList: readonly AulaChild[];
  childWeekSchedules?: ChildWeekScheduleMap;
  editingRule?: ManualReminderRule | null;
  defaultChild?: string | null;
  onClose: () => void;
  onSave: (draft: ManualReminderDraft) => void;
  onDelete?: (ruleId: string) => void;
}

export function ManualReminderModal({
  open,
  todayIso,
  childrenList,
  childWeekSchedules,
  editingRule,
  defaultChild,
  onClose,
  onSave,
  onDelete,
}: ManualReminderModalProps) {
  const defaultDay: IsoWeekday = getIsoWeekday(todayIso) ?? 1;
  const [form, setForm] = useState<ManualModalFormState>(() =>
    buildInitialManualForm(editingRule, defaultChild, todayIso, defaultDay),
  );
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const patch = (next: Partial<ManualModalFormState>) => {
    setForm((prev) => ({ ...prev, ...next }));
    setErrorMsg(null);
  };

  useEffect(() => {
    if (!open) return;
    setForm(
      buildInitialManualForm(editingRule, defaultChild, todayIso, defaultDay),
    );
    setActivePresetId(null);
    setErrorMsg(null);
  }, [open, editingRule, defaultChild, todayIso, defaultDay]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  function applyPreset(preset: ManualReminderPreset) {
    setActivePresetId(preset.id);
    patch({
      title: preset.title,
      note: preset.note,
      category: preset.category,
      kind: preset.kind,
      cadence: preset.cadence,
      weekdays: [...preset.weekdays],
    });
  }

  function toggleWeekday(day: IsoWeekday) {
    patch({
      weekdays: form.weekdays.includes(day)
        ? form.weekdays.filter((d) => d !== day)
        : [...form.weekdays, day].sort((a, b) => a - b),
    });
  }

  function handleSave() {
    const cleanTitle = form.title.trim();
    if (!cleanTitle) return setErrorMsg("Skriv en kort titel til påmindelsen.");
    const base = {
      ...(editingRule
        ? { id: editingRule.id, paused: editingRule.paused }
        : {}),
      title: cleanTitle,
      note: form.note.trim() || null,
      category: form.category,
      scope: form.scope,
      timeHHMM: form.timeHHMM.trim() || null,
      respectSamvaer: form.respectSamvaer,
    };
    if (form.kind === "one_off") {
      if (!parseIsoParts(form.dueDateIso)) {
        return setErrorMsg("Vælg en gyldig dato.");
      }
      onSave({
        ...base,
        kind: "one_off",
        dueDateIso: form.dueDateIso,
        recurrence: null,
      });
      return;
    }
    if (!parseIsoParts(form.startDateIso)) {
      return setErrorMsg("Vælg en gyldig startdato.");
    }
    if (
      form.endDateIso &&
      (!parseIsoParts(form.endDateIso) || form.endDateIso < form.startDateIso)
    ) {
      return setErrorMsg("Slutdato skal være samme dag eller efter startdato.");
    }
    const needsWeekdays =
      form.cadence === "weekly" ||
      form.cadence === "biweekly_even" ||
      form.cadence === "biweekly_odd";
    if (needsWeekdays && form.weekdays.length === 0) {
      return setErrorMsg("Vælg mindst én ugedag for reglen.");
    }
    onSave({
      ...base,
      kind: "recurring",
      dueDateIso: null,
      recurrence: {
        cadence: form.cadence,
        weekdays: form.cadence === "weekdays" ? [1, 2, 3, 4, 5] : form.weekdays,
        startDateIso: form.startDateIso,
        endDateIso: form.endDateIso || null,
      },
    });
  }

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-reminder-modal-title"
        class="paper-card max-h-[90dvh] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="tnum inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.03em] text-pine dark:text-ok">
              <PlusIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Husketing &amp; faste regler</span>
            </p>
            <h2
              id="manual-reminder-modal-title"
              class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink"
            >
              {editingRule ? "Rediger påmindelse" : "Ny påmindelse"}
            </h2>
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

        {!editingRule && (
          <PresetChipsRow
            activePresetId={activePresetId}
            onSelectPreset={applyPreset}
          />
        )}

        <div class="grid grid-cols-2 rounded-[13px] border border-hairline bg-tinted p-0.5">
          {(
            [
              ["one_off", "Engangs"],
              ["recurring", "Fast regel"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={form.kind === id}
              onClick={() => patch({ kind: id })}
              class={`min-h-[38px] rounded-[10px] px-3 py-1.5 text-xs font-semibold transition ${
                form.kind === id
                  ? "bg-card text-ink shadow-xs"
                  : "text-ink-muted"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div>
          <label
            for="manual-title-input"
            class="block text-xs font-semibold text-ink"
          >
            Hvad skal huskes?
          </label>
          <input
            id="manual-title-input"
            type="text"
            value={form.title}
            maxLength={120}
            onInput={(e) =>
              patch({ title: (e.currentTarget as HTMLInputElement).value })
            }
            placeholder="F.eks. Husk drikkedunk eller Aflevér biblioteksbog"
            class="mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2.5 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
          />
        </div>

        <ChildScopeSelector
          childrenList={childrenList}
          scope={form.scope}
          onChangeScope={(scope) => patch({ scope })}
        />

        <CategorySelector
          category={form.category}
          onSelect={(category) => patch({ category })}
        />

        {form.kind === "one_off" ? (
          <OneOffScheduleSection
            todayIso={todayIso}
            dueDateIso={form.dueDateIso}
            timeHHMM={form.timeHHMM}
            onChangeDueDate={(dueDateIso) => patch({ dueDateIso })}
            onChangeTime={(timeHHMM) => patch({ timeHHMM })}
          />
        ) : (
          <>
            <RecurrenceFieldsSection
              todayIso={todayIso}
              cadence={form.cadence}
              weekdays={form.weekdays}
              startDateIso={form.startDateIso}
              endDateIso={form.endDateIso}
              scope={form.scope}
              childWeekSchedules={childWeekSchedules}
              respectSamvaer={form.respectSamvaer}
              onChangeCadence={(cadence) => patch({ cadence })}
              onToggleWeekday={toggleWeekday}
              onChangeStartDate={(startDateIso) => patch({ startDateIso })}
              onChangeEndDate={(endDateIso) => patch({ endDateIso })}
              onChangeRespectSamvaer={(respectSamvaer) =>
                patch({ respectSamvaer })
              }
            />
            <div>
              <label
                for="manual-rec-time"
                class="block text-xs font-semibold text-ink"
              >
                Tidspunkt (valgfri)
              </label>
              <input
                id="manual-rec-time"
                type="time"
                value={form.timeHHMM}
                onInput={(e) =>
                  patch({
                    timeHHMM: (e.currentTarget as HTMLInputElement).value,
                  })
                }
                class="tnum mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
              />
            </div>
          </>
        )}

        <div>
          <label
            for="manual-note-input"
            class="block text-xs font-semibold text-ink"
          >
            Note / detalje (valgfri)
          </label>
          <textarea
            id="manual-note-input"
            rows={2}
            maxLength={280}
            value={form.note}
            onInput={(e) =>
              patch({ note: (e.currentTarget as HTMLTextAreaElement).value })
            }
            placeholder="F.eks. Ekstra sokker eller afleveres i klassebiblioteket"
            class="mt-1 w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink placeholder:text-ink-subtle outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
          />
        </div>

        <p class="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <ShieldLockIcon class="h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
          <span>
            Gemmes kun lokalt på din enhed og medsendes aldrig i beta-feedback.
          </span>
        </p>

        {errorMsg && (
          <p
            role="alert"
            class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink"
          >
            {errorMsg}
          </p>
        )}

        <div class="flex items-center gap-2 pt-1">
          {editingRule && onDelete && (
            <button
              type="button"
              onClick={() => onDelete(editingRule.id)}
              class="inline-flex min-h-[44px] items-center gap-1.5 rounded-[13px] border border-clay-border bg-clay-tint px-3.5 py-2 text-xs font-semibold text-clay-ink transition active:scale-95"
            >
              <TrashIcon class="h-4 w-4 shrink-0" />
              <span>Slet</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleSave}
            class="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink transition active:scale-95"
          >
            <CheckIcon class="h-4 w-4 shrink-0" />
            <span>{editingRule ? "Gem ændringer" : "Gem påmindelse"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
