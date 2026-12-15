import { useState } from "preact/hooks";
import { useShowHomeworkPreference } from "../aula/homework-extractor.ts";
import type { UserNoiseProfile } from "../types.ts";
import { ChevronDownIcon, FilterIcon, TrashIcon, XIcon } from "./Icons.tsx";

interface NoiseLearningCardProps {
  noiseProfile?: UserNoiseProfile;
  autoShareNoise?: boolean;
  onToggleAutoShareNoise?: (next: boolean) => void;
  onRemoveRule: (ruleId: string) => void;
  onResetFilter: () => void;
  onOpenBetaGuide?: () => void;
}

const SOURCE_LABELS: Record<string, string> = {
  any: "Alle kilder",
  prose: "Ugeplan / Besked",
  post: "Aula-opslag",
  photo: "Seddel / PDF",
  calendar: "Aula-kalender",
  timetable: "Skema",
};

export function NoiseLearningCard({
  noiseProfile,
  autoShareNoise = false,
  onToggleAutoShareNoise,
  onRemoveRule,
  onResetFilter,
  onOpenBetaGuide,
}: NoiseLearningCardProps) {
  const [showHomework, setShowHomework] = useShowHomeworkPreference();
  const [confirmReset, setConfirmReset] = useState(false);
  const rules = noiseProfile?.learnedRules ?? [];
  const dismissedCount = noiseProfile?.dismissedIds.length ?? 0;
  const hasFilterItems = rules.length > 0 || dismissedCount > 0;
  const summaryBadge =
    rules.length > 0
      ? `${rules.length} ${rules.length === 1 ? "regel" : "regler"}`
      : dismissedCount > 0
        ? `${dismissedCount} skjult`
        : "Standard";

  return (
    <details
      id="taskero-noise-settings"
      class="paper-card group rounded-[20px] border border-hairline bg-card px-4 py-2 text-ink"
    >
      <summary class="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 font-display text-sm font-semibold tracking-[-0.012em] text-ink">
        <span class="flex min-w-0 items-center gap-2">
          <FilterIcon class="h-4 w-4 shrink-0 text-pine dark:text-ok" />
          <span class="truncate">Støjfilter &amp; hjemmelektier</span>
        </span>
        <span class="flex shrink-0 items-center gap-2">
          <span
            class={`tnum rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              hasFilterItems
                ? "border border-brand-border bg-brand-tint text-brand-tint-ink"
                : "border border-hairline bg-tinted text-ink-muted"
            }`}
          >
            {summaryBadge}
          </span>
          <ChevronDownIcon class="h-4 w-4 shrink-0 text-ink-subtle transition group-open:rotate-180" />
        </span>
      </summary>

      <div class="mt-3 space-y-3 pb-2">
        <div class="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
              Personligt støjfilter (lærer lokalt på enheden)
            </p>
            <h2 class="mt-0.5 font-display text-sm font-semibold tracking-[-0.012em] text-ink">
              Lærte støjregler på enheden
            </h2>
          </div>
          {hasFilterItems && (
            <span class="tnum rounded-full border border-brand-border bg-brand-tint px-2.5 py-0.5 text-[11px] font-semibold text-brand-tint-ink">
              {rules.length} {rules.length === 1 ? "regel" : "regler"} ·{" "}
              {dismissedCount} skjult
            </span>
          )}
        </div>

        <p class="text-xs leading-relaxed text-ink-muted">
          Tryk <strong class="font-semibold text-ink">Støj</strong> på et kort i
          Overblik for at skjule det straks. Når du markerer lignende beskeder
          2+ gange, lærer Taskero mønstret lokalt og sorterer fremtidige matches
          fra automatisk.
        </p>

        {rules.length > 0 ? (
          <ul class="space-y-2">
            {rules.map((rule) => (
              <li
                key={rule.id}
                class="flex items-center justify-between gap-2 rounded-2xl border border-hairline bg-tinted px-3 py-2 text-xs"
              >
                <div class="min-w-0 flex-1">
                  <p class="inline-flex items-center gap-1.5 font-semibold text-ink">
                    <FilterIcon class="h-3.5 w-3.5 shrink-0 text-pine dark:text-ok" />
                    <span class="truncate">{rule.label}</span>
                  </p>
                  <p class="tnum mt-0.5 text-[11px] text-ink-muted">
                    {SOURCE_LABELS[rule.source] ?? rule.source} ·{" "}
                    {rule.matchCount}× markeret
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onRemoveRule(rule.id)}
                  class="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl border border-hairline bg-card px-2.5 py-1 text-[11px] font-semibold text-ink"
                >
                  <XIcon class="h-3.5 w-3.5 shrink-0" />
                  <span>Fjern</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p class="rounded-2xl border border-hairline bg-tinted px-3 py-2.5 text-xs text-ink-muted">
            {dismissedCount > 0
              ? `${dismissedCount} enkeltkort er skjult indtil videre. Markér et lignende kort igen for at danne en automatisk støjregel.`
              : "Ingen lærte støjregler endnu."}
          </p>
        )}

        <LearningToggleRow
          checked={Boolean(autoShareNoise)}
          label="Del automatisk anonymiserede støjmønstre med Taskero Beta"
          onChange={(next) => onToggleAutoShareNoise?.(next)}
        />
        <p class="px-1 text-[11px] leading-snug text-ink-muted">
          0 bytes Aula-data i skyen ved almindelig brug - kun valgfri
          anonymiseret fejlrapportering, hvis du aktiverer automatisk deling
          herover eller selv trykker Del anonymt.
        </p>

        <LearningToggleRow
          checked={showHomework}
          label="Vis hjemmelektier i Overblik (fx Læsebogen og ugens læse-/skrivelektier)"
          onChange={setShowHomework}
        />

        <div class="flex flex-wrap gap-2">
          {onOpenBetaGuide && (
            <button
              type="button"
              onClick={onOpenBetaGuide}
              class="inline-flex min-h-[38px] items-center gap-1.5 rounded-[13px] border border-brand-border bg-brand-tint px-3 py-1.5 text-xs font-semibold text-brand-tint-ink"
            >
              <span>Beta- &amp; feedback-guide</span>
            </button>
          )}
          {hasFilterItems && !confirmReset && (
            <button
              type="button"
              onClick={() => setConfirmReset(true)}
              class="inline-flex min-h-[38px] items-center gap-1.5 rounded-[13px] border border-clay-border bg-clay-tint px-3 py-1.5 text-xs font-semibold text-clay-ink"
            >
              <TrashIcon class="h-3.5 w-3.5 shrink-0" />
              <span>Nulstil støjfilter</span>
            </button>
          )}
        </div>

        {hasFilterItems && confirmReset && (
          <div class="space-y-2 rounded-2xl border border-clay-border bg-clay-tint p-3 text-xs text-ink">
            <p class="font-semibold text-clay-ink">
              Nulstil hele støjfilteret? Alle {rules.length}{" "}
              {rules.length === 1 ? "lært regel" : "lærte regler"} og{" "}
              {dismissedCount} skjulte kort vises i Overblik igen.
            </p>
            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmReset(false);
                  onResetFilter();
                }}
                class="min-h-[38px] rounded-[13px] bg-clay px-3 py-1.5 font-semibold text-pine-ink"
              >
                Ja, nulstil støjfilter
              </button>
              <button
                type="button"
                onClick={() => setConfirmReset(false)}
                class="min-h-[38px] rounded-[13px] border border-hairline bg-card px-3 py-1.5 font-semibold text-ink"
              >
                Annuller
              </button>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

function LearningToggleRow({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (next: boolean) => void;
}) {
  return (
    <label class="flex items-start gap-2 rounded-xl border border-hairline bg-tinted px-2.5 py-2 text-xs text-ink">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) =>
          onChange((e.currentTarget as HTMLInputElement).checked)
        }
        class="mt-0.5 h-4 w-4 rounded accent-pine dark:accent-ok"
      />
      <span>{label}</span>
    </label>
  );
}
