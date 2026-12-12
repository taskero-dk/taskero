import { ClipboardListIcon, PlusIcon } from "./Icons.tsx";

export interface ManualRemindersBarProps {
  rulesCount: number;
  pausedCount?: number;
  onOpenCreate: () => void;
  onOpenManage: () => void;
}

/** Compact, accessible Overblik bar providing `+ Husk` creation and rule management. */
export function ManualRemindersBar({
  rulesCount,
  pausedCount = 0,
  onOpenCreate,
  onOpenManage,
}: ManualRemindersBarProps) {
  const manageLabel =
    rulesCount > 0
      ? pausedCount > 0
        ? `Faste regler (${rulesCount} · ${pausedCount} pause)`
        : `Faste regler (${rulesCount})`
      : "Faste regler";

  return (
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={onOpenCreate}
        aria-label="Tilføj husketing eller fast regel"
        class="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-pine-border bg-pine-soft px-3.5 py-2 text-[13px] font-semibold text-pine-soft-ink transition active:scale-95"
      >
        <PlusIcon class="h-4 w-4 shrink-0" />
        <span>Husk</span>
      </button>
      <button
        type="button"
        onClick={onOpenManage}
        aria-label="Administrer husketing og faste regler"
        class="tnum inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-hairline bg-card px-3.5 py-2 text-[13px] font-semibold text-ink-muted transition hover:bg-tinted hover:text-ink active:scale-95"
      >
        <ClipboardListIcon class="h-4 w-4 shrink-0 text-ink-subtle" />
        <span>{manageLabel}</span>
      </button>
    </div>
  );
}
