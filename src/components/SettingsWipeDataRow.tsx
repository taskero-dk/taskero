import { useState } from "preact/hooks";
import { ClearCacheButtonAndModal } from "./ClearCacheButtonAndModal.tsx";
import { TrashIcon } from "./Icons.tsx";

interface SettingsWipeDataRowProps {
  manualSlipsCount: number;
  syncing: boolean;
  onClearCacheAndReload?: (clearManualSlips: boolean) => Promise<unknown>;
  onWipeLocalData: () => Promise<void>;
}

/** Cache reload and two-step local data wipe actions inside Settings diagnostics. */
export function SettingsWipeDataRow({
  manualSlipsCount,
  syncing,
  onClearCacheAndReload,
  onWipeLocalData,
}: SettingsWipeDataRowProps) {
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [wiping, setWiping] = useState(false);

  return (
    <>
      <div class="flex flex-wrap items-center gap-2">
        {onClearCacheAndReload && (
          <ClearCacheButtonAndModal
            manualSlipsCount={manualSlipsCount}
            busy={syncing}
            onClearCacheAndReload={onClearCacheAndReload}
          />
        )}
        {!confirmWipe && (
          <button
            type="button"
            onClick={() => setConfirmWipe(true)}
            class="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-semibold text-clay-ink"
          >
            <TrashIcon class="h-4 w-4 shrink-0" />
            <span>Slet alle lokale data</span>
          </button>
        )}
      </div>

      {confirmWipe && (
        <div class="space-y-2.5 rounded-2xl border border-clay-border bg-clay-tint p-3 text-xs text-ink">
          <p class="font-semibold text-clay-ink">
            Er du sikker? Alle lokale Aula-data, huskelister og din session på
            enheden slettes.
          </p>
          <div class="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={wiping}
              onClick={async () => {
                setWiping(true);
                try {
                  await onWipeLocalData();
                  setConfirmWipe(false);
                } finally {
                  setWiping(false);
                }
              }}
              class="min-h-[44px] rounded-[13px] bg-clay px-3.5 py-2 font-semibold text-pine-ink disabled:opacity-50"
            >
              {wiping ? "Sletter…" : "Ja, slet alt lokalt"}
            </button>
            <button
              type="button"
              disabled={wiping}
              onClick={() => setConfirmWipe(false)}
              class="min-h-[44px] rounded-[13px] border border-hairline bg-card px-3.5 py-2 font-semibold text-ink"
            >
              Annuller
            </button>
          </div>
        </div>
      )}
    </>
  );
}
