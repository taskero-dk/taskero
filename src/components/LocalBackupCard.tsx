import { useRef, useState } from "preact/hooks";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import {
  applyLocalBackup,
  buildLocalBackupPayload,
  parseLocalBackupJson,
} from "../local-backup-helper.ts";
import type { UserNoiseProfile } from "../types.ts";
import { CheckIcon, DownloadIcon } from "./Icons.tsx";

interface LocalBackupCardProps {
  bridge?: TaskeroBridge;
  noiseProfile?: UserNoiseProfile;
  manualSlipsCount?: number;
  onToggleAutoShareNoise?: (next: boolean) => void;
}

/** Local-only backup export/import card for noise rules, manual slips, and settings. */
export function LocalBackupCard({
  bridge,
  noiseProfile,
  manualSlipsCount = 0,
  onToggleAutoShareNoise,
}: LocalBackupCardProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteText, setPasteText] = useState("");
  const [copied, setCopied] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const rulesCount = noiseProfile?.learnedRules.length ?? 0;
  const dismissedCount = noiseProfile?.dismissedIds.length ?? 0;

  function buildJsonString(): string {
    return JSON.stringify(buildLocalBackupPayload({ noiseProfile }), null, 2);
  }

  function handleExportFile() {
    setErrorMsg(null);
    const json = buildJsonString();
    const dateTag = new Date().toISOString().slice(0, 10);
    if (typeof document !== "undefined" && typeof URL !== "undefined") {
      try {
        const blob = new Blob([json], { type: "application/json" });
        const href = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = href;
        a.download = `taskero-backup-${dateTag}.json`;
        document.body?.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(href), 1500);
        setStatusMsg("Backup-fil gemt (.json) ✓");
        return;
      } catch {
        // Fall through to clipboard fallback
      }
    }
    handleCopyBackup(json);
  }

  function handleCopyBackup(precomputed?: string) {
    setErrorMsg(null);
    const json = precomputed ?? buildJsonString();
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(json).catch(() => undefined);
    }
    setCopied(true);
    setStatusMsg("Backup kopieret til udklipsholder ✓");
    setTimeout(() => setCopied(false), 2000);
  }

  async function importRawJson(raw: string) {
    setErrorMsg(null);
    setStatusMsg(null);
    const parsed = parseLocalBackupJson(raw);
    if (!parsed.ok) {
      setErrorMsg(parsed.error);
      return;
    }
    const res = await applyLocalBackup({
      backup: parsed.backup,
      bridge,
      onToggleAutoShareNoise,
    });
    setStatusMsg(res.summary);
    setPasteText("");
    setPasteOpen(false);
  }

  return (
    <section class="paper-card space-y-2.5 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
            Telefonskift &amp; lokal sikkerhedskopi
          </p>
          <h2 class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink">
            Lokal backup (eksporter / importer)
          </h2>
        </div>
        <span class="tnum rounded-full border border-hairline bg-tinted px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
          {rulesCount} {rulesCount === 1 ? "regel" : "regler"} ·{" "}
          {dismissedCount} skjult · {manualSlipsCount}{" "}
          {manualSlipsCount === 1 ? "seddel" : "sedler"}
        </span>
      </div>

      <p class="text-xs leading-relaxed text-ink-muted">
        Flyt dit støjfilter, dine manuelle sedler og dine indstillinger til en
        ny telefon uden om skyen. MitID-login oprettes på ny på den nye telefon.
      </p>

      <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
        <button
          type="button"
          onClick={handleExportFile}
          class="flex min-h-[40px] items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-2 text-xs font-semibold text-pine-ink"
        >
          <DownloadIcon class="h-4 w-4 shrink-0" />
          <span>Eksporter backup (.json)</span>
        </button>
        <button
          type="button"
          onClick={() => handleCopyBackup()}
          class="min-h-[40px] rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
        >
          {copied ? "Kopieret ✓" : "Kopiér backup-JSON"}
        </button>
      </div>

      <div class="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          accept="application/json,.json"
          class="hidden"
          onChange={async (e) => {
            const input = e.currentTarget as HTMLInputElement;
            const file = input.files?.[0];
            if (!file) return;
            await importRawJson(await file.text());
            input.value = "";
          }}
        />
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          class="min-h-[38px] rounded-[13px] border border-pine-border bg-pine-soft px-3 py-1.5 text-xs font-semibold text-pine-soft-ink"
        >
          Indlæs backup-fil
        </button>
        <button
          type="button"
          onClick={() => setPasteOpen((v) => !v)}
          class="min-h-[38px] rounded-[13px] border border-hairline bg-tinted px-3 py-1.5 text-xs font-semibold text-ink"
        >
          {pasteOpen ? "Skjul tekstfelt" : "Indsæt backup-tekst"}
        </button>
      </div>

      {pasteOpen && (
        <div class="space-y-2">
          <textarea
            rows={4}
            value={pasteText}
            onInput={(e) =>
              setPasteText((e.currentTarget as HTMLTextAreaElement).value)
            }
            placeholder="Indsæt eksporteret JSON-backup her…"
            class="tnum w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs text-ink outline-none focus:border-pine focus:bg-card dark:focus:border-ok"
          />
          <button
            type="button"
            onClick={() => void importRawJson(pasteText)}
            class="min-h-[38px] rounded-[13px] bg-brand px-3.5 py-1.5 text-xs font-semibold text-brand-ink"
          >
            Gendan fra backup
          </button>
        </div>
      )}

      {statusMsg && (
        <p class="flex items-center gap-1.5 rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-semibold text-ok-ink">
          <CheckIcon class="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </p>
      )}
      {errorMsg && (
        <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
          {errorMsg}
        </p>
      )}
    </section>
  );
}
