import { addDaysIso } from "skole-parser";
import {
  type ChildWeekScheduleMap,
  formatIsoWeekParityLabel,
  getChildWeekSchedule,
} from "../aula/samvaer-schedule.ts";
import {
  ISO_WEEKDAY_LABELS,
  type IsoWeekday,
  MANUAL_CATEGORY_OPTIONS,
  MANUAL_REMINDER_PRESETS,
  type ManualChildScope,
  type ManualReminderCategory,
  type ManualReminderPreset,
  RECURRENCE_CADENCE_OPTIONS,
  type RecurrenceCadence,
} from "../manual/manual-reminders-types.ts";
import type { AulaChild } from "../types.ts";
import { SparklesIcon } from "./Icons.tsx";

export function PresetChipsRow({
  activePresetId,
  onSelectPreset,
}: {
  activePresetId: string | null;
  onSelectPreset: (preset: ManualReminderPreset) => void;
}) {
  return (
    <div class="space-y-1.5">
      <p class="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-subtle">
        <SparklesIcon class="h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
        <span>Hurtige forslag (1 tryk)</span>
      </p>
      <div class="flex flex-wrap gap-1.5">
        {MANUAL_REMINDER_PRESETS.map((preset) => {
          const active = activePresetId === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onSelectPreset(preset)}
              class={`min-h-[36px] rounded-full border px-3 py-1 text-xs font-semibold transition active:scale-95 ${
                active
                  ? "border-pine-border bg-pine text-pine-ink"
                  : "border-hairline bg-tinted text-ink hover:bg-card"
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ChildScopeSelector({
  childrenList,
  scope,
  onChangeScope,
}: {
  childrenList: readonly AulaChild[];
  scope: ManualChildScope;
  onChangeScope: (next: ManualChildScope) => void;
}) {
  const uniqueNames = [
    ...new Set(childrenList.map((c) => c.firstName.trim()).filter(Boolean)),
  ];
  const isAll = scope.mode === "all";
  const selected = scope.mode === "children" ? scope.childNames : [];

  function toggleChild(name: string) {
    if (isAll) {
      onChangeScope({ mode: "children", childNames: [name] });
      return;
    }
    const exists = selected.includes(name);
    const next = exists
      ? selected.filter((n) => n !== name)
      : [...selected, name];
    onChangeScope(
      next.length === 0
        ? { mode: "all" }
        : { mode: "children", childNames: next },
    );
  }

  return (
    <div>
      <p class="text-xs font-semibold text-ink">Hvem gælder det?</p>
      <div class="mt-1.5 flex flex-wrap gap-1.5">
        <button
          type="button"
          aria-pressed={isAll}
          onClick={() => onChangeScope({ mode: "all" })}
          class={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
            isAll
              ? "bg-pine text-pine-ink"
              : "border border-hairline bg-tinted text-ink-muted"
          }`}
        >
          Alle børn
        </button>
        {uniqueNames.map((name) => {
          const active = !isAll && selected.includes(name);
          return (
            <button
              key={name}
              type="button"
              aria-pressed={active}
              onClick={() => toggleChild(name)}
              class={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
                active
                  ? "bg-pine text-pine-ink"
                  : "border border-hairline bg-tinted text-ink-muted"
              }`}
            >
              {name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function RecurrenceFieldsSection(p: {
  todayIso: string;
  cadence: RecurrenceCadence;
  weekdays: IsoWeekday[];
  startDateIso: string;
  endDateIso: string;
  scope: ManualChildScope;
  childWeekSchedules?: ChildWeekScheduleMap;
  respectSamvaer: boolean;
  onChangeCadence: (c: RecurrenceCadence) => void;
  onToggleWeekday: (d: IsoWeekday) => void;
  onChangeStartDate: (iso: string) => void;
  onChangeEndDate: (iso: string) => void;
  onChangeRespectSamvaer: (next: boolean) => void;
}) {
  const needsWeekdays =
    p.cadence === "weekly" ||
    p.cadence === "biweekly_even" ||
    p.cadence === "biweekly_odd";
  const isBiweekly =
    p.cadence === "biweekly_even" || p.cadence === "biweekly_odd";

  const scopedHasSamvaer =
    p.scope.mode === "children" &&
    p.scope.childNames.some(
      (name) => getChildWeekSchedule(p.childWeekSchedules, name) !== "all",
    );

  return (
    <div class="space-y-3 rounded-2xl border border-hairline bg-tinted/55 p-3">
      <div>
        <p class="text-xs font-semibold text-ink">Gentagelse</p>
        <div class="mt-1.5 flex flex-wrap gap-1.5">
          {RECURRENCE_CADENCE_OPTIONS.map((opt) => {
            const active = p.cadence === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                onClick={() => p.onChangeCadence(opt.id)}
                class={`min-h-[38px] rounded-xl px-2.5 py-1.5 text-xs font-semibold transition active:scale-95 ${
                  active
                    ? "bg-brand text-brand-ink"
                    : "border border-hairline bg-card text-ink-muted"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {isBiweekly && (
        <p class="tnum rounded-xl border border-pine-border bg-pine-soft px-2.5 py-1.5 text-[11.5px] font-medium text-pine-soft-ink">
          Denne uge er {formatIsoWeekParityLabel(p.todayIso)}
        </p>
      )}

      {needsWeekdays && (
        <div>
          <p class="text-xs font-semibold text-ink">Hvilke ugedage?</p>
          <div class="mt-1.5 grid grid-cols-7 gap-1">
            {ISO_WEEKDAY_LABELS.map(({ day, short, full }) => {
              const active = p.weekdays.includes(day);
              return (
                <button
                  key={day}
                  type="button"
                  aria-label={full}
                  aria-pressed={active}
                  onClick={() => p.onToggleWeekday(day)}
                  class={`flex min-h-[40px] items-center justify-center rounded-xl text-xs font-semibold transition active:scale-95 ${
                    active
                      ? "bg-pine text-pine-ink"
                      : "border border-hairline bg-card text-ink-muted"
                  }`}
                >
                  {short}
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label
            for="manual-rec-start"
            class="block text-[11.5px] font-semibold text-ink"
          >
            Startdato
          </label>
          <input
            id="manual-rec-start"
            type="date"
            value={p.startDateIso}
            onInput={(e) =>
              p.onChangeStartDate((e.currentTarget as HTMLInputElement).value)
            }
            class="tnum mt-1 w-full rounded-xl border border-hairline bg-card px-2.5 py-2 text-xs text-ink outline-none focus:border-pine dark:focus:border-ok"
          />
        </div>
        <div>
          <label
            for="manual-rec-end"
            class="block text-[11.5px] font-semibold text-ink"
          >
            Slutdato (valgfri)
          </label>
          <input
            id="manual-rec-end"
            type="date"
            value={p.endDateIso}
            min={p.startDateIso}
            onInput={(e) =>
              p.onChangeEndDate((e.currentTarget as HTMLInputElement).value)
            }
            class="tnum mt-1 w-full rounded-xl border border-hairline bg-card px-2.5 py-2 text-xs text-ink outline-none focus:border-pine dark:focus:border-ok"
          />
        </div>
      </div>

      {p.scope.mode === "children" && (
        <label class="flex items-start gap-2 rounded-xl border border-hairline bg-card px-2.5 py-2 text-xs text-ink">
          <input
            type="checkbox"
            checked={p.respectSamvaer}
            onChange={(e) =>
              p.onChangeRespectSamvaer(
                (e.currentTarget as HTMLInputElement).checked,
              )
            }
            class="mt-0.5 h-4 w-4 rounded accent-pine dark:accent-ok"
          />
          <span class="leading-snug">
            <span class="font-semibold">Følg 7/7 samværsuge</span>
            <span class="block text-[11px] text-ink-muted">
              {scopedHasSamvaer
                ? "Skjuler reglen i barnets pauseuger. Slå fra for altid at vise den."
                : "Hvis du har sat 7/7 samvær for barnet, følger reglen automatisk pauseuger."}
            </span>
          </span>
        </label>
      )}
    </div>
  );
}

export function CategorySelector({
  category,
  onSelect,
}: {
  category: ManualReminderCategory;
  onSelect: (next: ManualReminderCategory) => void;
}) {
  return (
    <div>
      <p class="text-xs font-semibold text-ink">Kategori</p>
      <div class="mt-1.5 flex flex-wrap gap-1.5">
        {MANUAL_CATEGORY_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            aria-pressed={category === opt.id}
            onClick={() => onSelect(opt.id)}
            class={`min-h-[38px] rounded-xl px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
              category === opt.id
                ? "bg-brand text-brand-ink"
                : "border border-hairline bg-tinted text-ink-muted"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function OneOffScheduleSection(p: {
  todayIso: string;
  dueDateIso: string;
  timeHHMM: string;
  onChangeDueDate: (iso: string) => void;
  onChangeTime: (hhmm: string) => void;
}) {
  const shortcuts = [
    [p.todayIso, "I dag"],
    [addDaysIso(p.todayIso, 1), "I morgen"],
    [addDaysIso(p.todayIso, 2), "Om 2 dage"],
  ] as const;

  return (
    <div class="space-y-2.5 rounded-2xl border border-hairline bg-tinted/55 p-3">
      <div class="flex flex-wrap gap-1.5">
        {shortcuts.map(([iso, lbl]) => (
          <button
            key={iso}
            type="button"
            onClick={() => p.onChangeDueDate(iso)}
            class={`min-h-[36px] rounded-xl px-2.5 py-1 text-xs font-semibold transition ${
              p.dueDateIso === iso
                ? "bg-pine text-pine-ink"
                : "border border-hairline bg-card text-ink-muted"
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>
      <div class="grid grid-cols-2 gap-2.5">
        <div>
          <label
            for="manual-due-date"
            class="block text-[11.5px] font-semibold text-ink"
          >
            Dato
          </label>
          <input
            id="manual-due-date"
            type="date"
            value={p.dueDateIso}
            onInput={(e) =>
              p.onChangeDueDate((e.currentTarget as HTMLInputElement).value)
            }
            class="tnum mt-1 w-full rounded-xl border border-hairline bg-card px-2.5 py-2 text-xs text-ink outline-none focus:border-pine dark:focus:border-ok"
          />
        </div>
        <div>
          <label
            for="manual-time-input"
            class="block text-[11.5px] font-semibold text-ink"
          >
            Tidspunkt (valgfri)
          </label>
          <input
            id="manual-time-input"
            type="time"
            value={p.timeHHMM}
            onInput={(e) =>
              p.onChangeTime((e.currentTarget as HTMLInputElement).value)
            }
            class="tnum mt-1 w-full rounded-xl border border-hairline bg-card px-2.5 py-2 text-xs text-ink outline-none focus:border-pine dark:focus:border-ok"
          />
        </div>
      </div>
    </div>
  );
}
