export interface SyncProgressBannerProps {
  syncing: boolean;
  isFirstSync: boolean;
  syncStep: 1 | 2 | 3 | null;
  syncStatusText: string | null;
}

const FIRST_SYNC_PIPELINE_TEXT =
  "1/3 Finder børn og skoler -> 2/3 Henter ugeplaner & beskeder -> 3/3 Analyserer lokalt";

/** Renders active Aula sync progress, including the 3-step breakdown during first sync. */
export function SyncProgressBanner({
  syncing,
  isFirstSync,
  syncStep,
  syncStatusText,
}: SyncProgressBannerProps) {
  if (!syncing) return null;

  if (isFirstSync) {
    const step = syncStep ?? 1;
    const normalizedStatus = syncStatusText?.replace(/…$/, "") ?? null;
    const extraBusyText =
      syncStatusText &&
      normalizedStatus &&
      !FIRST_SYNC_PIPELINE_TEXT.includes(normalizedStatus)
        ? syncStatusText
        : null;
    return (
      <div
        role="status"
        aria-live="polite"
        class="mb-3 space-y-1.5 rounded-2xl border border-pine-border bg-pine-soft px-3.5 py-2.5 text-xs text-pine-soft-ink"
      >
        <div class="flex items-center justify-between gap-2 font-semibold">
          <div class="flex items-center gap-2">
            <span
              aria-hidden="true"
              class="h-2 w-2 shrink-0 rounded-full bg-ok animate-pulse"
            />
            <span>Henter dit Aula-overblik for første gang</span>
          </div>
          <span class="tnum shrink-0 rounded-full bg-card/70 px-2 py-0.5 text-[11px] font-semibold">
            Trin {step}/3
          </span>
        </div>
        <p class="text-[11px] leading-relaxed">{FIRST_SYNC_PIPELINE_TEXT}</p>
        {extraBusyText && (
          <p class="text-[11px] font-semibold text-amber-ink">
            {extraBusyText}
          </p>
        )}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      class="mb-3 flex items-center gap-2 rounded-2xl border border-pine-border bg-pine-soft px-3.5 py-2 text-xs font-semibold text-pine-soft-ink"
    >
      <span
        aria-hidden="true"
        class="h-2 w-2 shrink-0 rounded-full bg-ok animate-pulse"
      />
      <span>
        {syncStatusText || "Synkroniserer Aula og analyserer lokalt…"}
      </span>
    </div>
  );
}
