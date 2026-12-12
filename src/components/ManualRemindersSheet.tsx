import { useEffect, useState } from "preact/hooks";
import { formatRecurrenceSummaryDa } from "../manual/manual-reminders-recurrence.ts";
import {
  formatManualChildScopeDa,
  MANUAL_CATEGORY_MAP,
  MANUAL_REMINDER_PRESETS,
  type ManualReminderDraft,
  type ManualReminderPreset,
  type ManualReminderRule,
} from "../manual/manual-reminders-types.ts";
import {
  ClipboardListIcon,
  PlusIcon,
  ShieldLockIcon,
  TrashIcon,
  XIcon,
} from "./Icons.tsx";

export interface ManualRemindersSheetProps {
  open: boolean;
  todayIso: string;
  rules: readonly ManualReminderRule[];
  onClose: () => void;
  onCreateNew: () => void;
  onQuickAddPreset?: (draft: ManualReminderDraft) => void;
  onEdit: (rule: ManualReminderRule) => void;
  onTogglePause: (ruleId: string) => void;
  onDelete: (ruleId: string) => void;
}

export function ManualRemindersSheet({
  open,
  todayIso,
  rules,
  onClose,
  onCreateNew,
  onQuickAddPreset,
  onEdit,
  onTogglePause,
  onDelete,
}: ManualRemindersSheetProps) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setConfirmDeleteId(null);
      return;
    }
    if (typeof window === "undefined") return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const recurring = rules.filter((r) => r.kind === "recurring");
  const oneOffs = rules.filter((r) => r.kind === "one_off");

  function handlePresetQuickAdd(preset: ManualReminderPreset) {
    if (!onQuickAddPreset) {
      onCreateNew();
      return;
    }
    onQuickAddPreset({
      kind: preset.kind,
      title: preset.title,
      note: preset.note,
      category: preset.category,
      scope: { mode: "all" },
      recurrence: {
        cadence: preset.cadence,
        weekdays: [...preset.weekdays],
        startDateIso: todayIso,
        endDateIso: null,
      },
      respectSamvaer: true,
    });
  }

  function renderRuleCard(rule: ManualReminderRule) {
    const isConfirming = confirmDeleteId === rule.id;
    const badgeLabel = rule.kind === "recurring" ? "Fast" : "Egen";
    const badgeCls =
      rule.kind === "recurring"
        ? "border-pine-border bg-pine-soft text-pine-soft-ink"
        : "border-brand-border bg-brand-tint text-brand-tint-ink";

    return (
      <li
        key={rule.id}
        class={`rounded-2xl border border-hairline p-3 transition ${
          rule.paused ? "bg-tinted/60 opacity-80" : "bg-card"
        }`}
      >
        <div class="flex flex-wrap items-center gap-1.5">
          <span
            class={`inline-flex items-center rounded-[7px] border px-2 py-0.5 text-[11px] font-semibold ${badgeCls}`}
          >
            {badgeLabel}
          </span>
          <span class="inline-flex items-center rounded-[7px] bg-tinted px-2 py-0.5 text-[11px] font-semibold text-ink">
            {formatManualChildScopeDa(rule.scope)}
          </span>
          <span class="inline-flex items-center rounded-[7px] bg-tinted px-2 py-0.5 text-[11px] font-medium text-ink-muted">
            {MANUAL_CATEGORY_MAP[rule.category].label}
          </span>
          {rule.paused && (
            <span class="inline-flex items-center rounded-[7px] bg-ochre-tint px-2 py-0.5 text-[11px] font-semibold text-ochre-ink">
              Pauseret
            </span>
          )}
        </div>

        <p class="mt-1.5 break-words text-sm font-bold text-ink">
          {rule.title}
        </p>
        <p class="tnum mt-0.5 text-xs font-medium text-ink-muted">
          {formatRecurrenceSummaryDa(rule)}
        </p>
        {rule.note && (
          <p class="mt-1 break-words text-xs text-ink-subtle">{rule.note}</p>
        )}
        {rule.scope.mode === "children" && !rule.respectSamvaer && (
          <p class="mt-1 text-[11px] font-medium text-ochre-ink">
            Viser også i 7/7 samværspause
          </p>
        )}

        <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onEdit(rule)}
            class="min-h-[38px] rounded-xl border border-hairline bg-tinted px-3 py-1.5 text-xs font-semibold text-ink transition active:scale-95"
          >
            Rediger
          </button>
          <button
            type="button"
            onClick={() => onTogglePause(rule.id)}
            class="min-h-[38px] rounded-xl border border-hairline bg-tinted px-3 py-1.5 text-xs font-semibold text-ink-muted transition hover:text-ink active:scale-95"
          >
            {rule.paused ? "Genoptag" : "Pause"}
          </button>
          {isConfirming ? (
            <button
              type="button"
              onClick={() => {
                setConfirmDeleteId(null);
                onDelete(rule.id);
              }}
              class="inline-flex min-h-[38px] items-center gap-1 rounded-xl bg-clay px-3 py-1.5 text-xs font-semibold text-brand-ink transition active:scale-95"
            >
              <TrashIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Bekræft slet</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(rule.id)}
              class="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-clay-border bg-clay-tint px-3 py-1.5 text-xs font-semibold text-clay-ink transition active:scale-95"
            >
              <TrashIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Slet</span>
            </button>
          )}
        </div>
      </li>
    );
  }

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="manual-sheet-title"
        class="paper-card max-h-[88dvh] w-full max-w-lg space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
      >
        <div class="flex items-start justify-between gap-2">
          <div class="min-w-0">
            <p class="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.03em] text-pine dark:text-ok">
              <ClipboardListIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Kun lokalt på enheden</span>
            </p>
            <h2
              id="manual-sheet-title"
              class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink"
            >
              Husketing &amp; faste regler
            </h2>
          </div>
          <div class="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onCreateNew}
              class="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-pine px-3 py-1.5 text-xs font-semibold text-pine-ink transition active:scale-95"
            >
              <PlusIcon class="h-4 w-4 shrink-0" />
              <span>Ny</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Luk"
              class="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-hairline bg-tinted text-ink-muted"
            >
              <XIcon class="h-4 w-4" />
            </button>
          </div>
        </div>

        {rules.length === 0 ? (
          <div class="space-y-3 rounded-2xl border border-hairline bg-tinted/50 p-4">
            <p class="text-xs leading-relaxed text-ink-muted">
              Tilføj egne husketing eller faste regler - f.eks. idrætstøj hver
              tirsdag eller svømmetøj i lige uger. Når du markerer en dag som
              klaret, bevares de kommende dage automatisk.
            </p>
            <div class="flex flex-wrap gap-1.5">
              {MANUAL_REMINDER_PRESETS.slice(0, 4).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handlePresetQuickAdd(preset)}
                  class="min-h-[38px] rounded-full border border-pine-border bg-pine-soft px-3 py-1 text-xs font-semibold text-pine-soft-ink transition active:scale-95"
                >
                  + {preset.label}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div class="space-y-4">
            {recurring.length > 0 && (
              <section class="space-y-2">
                <h3 class="tnum text-xs font-semibold text-ink-muted">
                  Faste regler ({recurring.length})
                </h3>
                <ul class="space-y-2">{recurring.map(renderRuleCard)}</ul>
              </section>
            )}
            {oneOffs.length > 0 && (
              <section class="space-y-2">
                <h3 class="tnum text-xs font-semibold text-ink-muted">
                  Engangs-påmindelser ({oneOffs.length})
                </h3>
                <ul class="space-y-2">{oneOffs.map(renderRuleCard)}</ul>
              </section>
            )}
          </div>
        )}

        <p class="flex items-center gap-1.5 text-[11px] text-ink-muted">
          <ShieldLockIcon class="h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
          <span>
            Inkluderes i lokal backup og slettes helt ved &ldquo;Slet alle
            lokale data&rdquo;.
          </span>
        </p>
      </div>
    </div>
  );
}
