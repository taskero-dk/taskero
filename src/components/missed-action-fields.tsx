import type { ItemType } from "skole-parser";
import type { MissedSourceChannel } from "../aula/missed-action-helper.ts";

export const MISSED_ITEM_TYPES: Array<[ItemType, string]> = [
  ["husk", "Husk i tasken"],
  ["svarfrist", "Svarfrist"],
  ["tur", "Tur / aftale"],
  ["betaling", "Betaling"],
  ["aendring", "Ændring"],
];

export const MISSED_CHANNELS: Array<[MissedSourceChannel, string]> = [
  ["ugeplan", "Ugeplan"],
  ["thread", "Aula-besked"],
  ["post", "Aula-opslag"],
  ["skema", "Skema"],
  ["photo", "Seddel / PDF"],
  ["other", "Andet"],
];

export function MissedPillGroup<T extends string>({
  label,
  options,
  value,
  activeClass,
  onSelect,
}: {
  label: string;
  options: Array<[T, string]>;
  value: T;
  activeClass: string;
  onSelect: (val: T) => void;
}) {
  return (
    <div>
      <p class="text-xs font-semibold text-ink">{label}</p>
      <div class="mt-1 flex flex-wrap gap-1.5">
        {options.map(([id, text]) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelect(id)}
            class={`rounded-xl px-2.5 py-1.5 text-xs font-semibold ${
              value === id
                ? activeClass
                : "border border-hairline bg-tinted text-ink-muted"
            }`}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}
