import { useState } from "preact/hooks";
import { todayInCopenhagen } from "../aula/sync-helpers.ts";
import { loadPersistedState } from "../aula/sync-state-persistence.ts";
import { buildBenchmarkBundlePayload } from "../auth/benchmark-bundle.ts";
import { APP_VERSION } from "../auth/beta-feedback-api.ts";
import { getRegisteredLiveState } from "../local-backup-helper.ts";
import type { TaskeroAppState } from "../types.ts";

/** Builds the anonymized JSON preview matching what snapshot modals send. */
export function buildSnapshotPreviewJson(params: {
  state?: TaskeroAppState | null;
  todayIso?: string;
  note?: string;
  reasonCode?: "benchmark_capture" | "weekly_pioneer_feedback";
}): string {
  let resolvedState: TaskeroAppState | null =
    params.state ?? getRegisteredLiveState();
  if (!resolvedState) {
    try {
      resolvedState = loadPersistedState();
    } catch {
      resolvedState = null;
    }
  }
  const cleanNote = params.note?.trim().slice(0, 240) || undefined;
  const today = params.todayIso ?? todayInCopenhagen();
  const payload = resolvedState
    ? buildBenchmarkBundlePayload(resolvedState, today, true, {
        excludePrivateThreads: true,
        note: cleanNote,
      })
    : {
        itemData: {
          anonymized: true,
          excludePrivateThreads: true,
          ...(cleanNote ? { userNote: cleanNote } : {}),
          note: "Indeholder skrubbede ugeplaner, opslag, tråde, bilagsudsnit, komme/gå-status og støjfilter.",
        },
      };
  const itemData = payload.itemData as { userNote?: string } | undefined;
  const safeNote = cleanNote ? (itemData?.userNote ?? cleanNote) : "";
  const noteParts = ["anonymized=true", ...(safeNote ? [safeNote] : [])];
  return JSON.stringify(
    {
      appVersion: APP_VERSION,
      itemKind: "sync_snapshot",
      reasonCode: params.reasonCode ?? "benchmark_capture",
      assignedChild: null,
      expectedChild: null,
      note: noteParts.join(" | "),
      payload,
    },
    null,
    2,
  );
}

/** Shared collapsible "Se JSON-data" + "Kopiér JSON" inspector for beta reporting modals. */
export function BetaJsonPreviewPanel({
  getPreviewJson,
  previewJson,
}: {
  getPreviewJson?: () => string;
  previewJson?: string;
}) {
  const [showJson, setShowJson] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);
  const jsonText = showJson ? (previewJson ?? getPreviewJson?.() ?? "") : "";

  async function handleCopy() {
    const text = previewJson ?? getPreviewJson?.() ?? "";
    if (
      typeof navigator === "undefined" ||
      !navigator.clipboard ||
      typeof navigator.clipboard.writeText !== "function"
    ) {
      setCopied(false);
      setCopyError(
        "Kunne ikke kopiere automatisk - markér og kopiér teksten nedenfor.",
      );
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopyError(null);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      setCopyError(
        "Kunne ikke kopiere automatisk - markér og kopiér teksten nedenfor.",
      );
    }
  }

  return (
    <div class="space-y-1.5">
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => setShowJson((v) => !v)}
          class="text-[11px] font-semibold text-ink-muted underline underline-offset-2"
        >
          {showJson ? "Skjul JSON-data" : "Se JSON-data"}
        </button>
        {showJson && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            class="text-[11px] font-semibold text-pine underline underline-offset-2 dark:text-ok"
          >
            {copied ? "Kopieret ✓" : "Kopiér JSON"}
          </button>
        )}
      </div>
      {copyError && (
        <p class="text-[11px] font-medium text-clay-ink">{copyError}</p>
      )}
      {showJson && (
        <pre class="tnum max-h-40 overflow-auto rounded-xl border border-hairline bg-tinted p-2.5 text-[11px] text-ink">
          {jsonText}
        </pre>
      )}
    </div>
  );
}
