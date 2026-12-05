import type { ComponentType } from "preact";
import { ChevronDownIcon, ChevronUpIcon } from "./Icons.tsx";

const BAR_PILL =
  "inline-flex min-h-[36px] shrink-0 whitespace-nowrap items-center gap-1.5 rounded-full px-3 py-1 text-[13px] font-semibold transition active:scale-95 tnum";
const CHIP_IDLE = "border border-hairline bg-card text-ink-muted";
const CHIP_SAGE = "border border-pine-border bg-pine-soft text-pine-soft-ink";

/** Renders an up/down fold chevron for collapsible summary bars. */
export function FoldChevron({ open }: { open: boolean }) {
  return open ? (
    <ChevronUpIcon class="h-3.5 w-3.5 shrink-0" />
  ) : (
    <ChevronDownIcon class="h-3.5 w-3.5 shrink-0" />
  );
}

/** Renders a pill chip button for the DoneAndMenusBar row. */
export function BarChip(c: {
  label: string;
  active: boolean;
  tone?: "sage" | "ochre";
  extraClass?: string;
  expanded?: boolean;
  pressed?: boolean;
  Icon: ComponentType<{ class?: string }>;
  fold?: boolean;
  onClick: () => void;
}) {
  const activeCls =
    c.tone === "ochre"
      ? "border border-ochre-border bg-ochre-tint text-ochre-ink"
      : CHIP_SAGE;
  return (
    <button
      type="button"
      aria-pressed={c.pressed}
      aria-expanded={c.expanded}
      onClick={c.onClick}
      class={`${c.extraClass ? `${c.extraClass} ` : ""}${BAR_PILL} ${c.active ? activeCls : CHIP_IDLE}`}
    >
      <c.Icon
        class={`h-3.5 w-3.5 shrink-0 ${c.active ? "" : "text-ink-subtle"}`}
      />
      <span>{c.label}</span>
      {c.fold && <FoldChevron open={c.active} />}
    </button>
  );
}
