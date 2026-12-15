import { useRef, useState } from "preact/hooks";
import { isIosBridge, type TaskeroBridge } from "../bridge/native-bridge.ts";
import {
  applyLocalBackup,
  buildLocalBackupPayload,
  parseLocalBackupJson,
} from "../local-backup-helper.ts";
import type { UserNoiseProfile } from "../types.ts";
import { CheckIcon, ChevronDownIcon, DownloadIcon } from "./Icons.tsx";

interface LocalBackupCardProps {
  bridge?: TaskeroBridge;
  noiseProfile?: UserNoiseProfile;
  manualSlipsCount?: number;
  onToggleAutoShareNoise?: (next: boolean) => void;
}

export type BackupCopyOutcome =
  | { ok: true; message: string }
  | { ok: false; error: string };

export type BackupExportOutcome =
  | { ok: true; method: "download" | "share" | "clipboard"; message: string }
  | { ok: false; cancelled?: boolean; error: string };

export interface ExportLocalBackupEnv {
  isIos?: boolean;
  navigator?: Partial<
    Pick<Navigator, "clipboard" | "share" | "canShare" | "userAgent">
  >;
  document?: Document;
  urlApi?: Pick<typeof URL, "createObjectURL" | "revokeObjectURL">;
  FileCtor?: typeof File;
}

/** Detects iOS WKWebView / Safari where `<a download="blob:...">` silently fails. */
export function isIosBackupExportEnv(
  bridge?: TaskeroBridge,
  nav?: Partial<Pick<Navigator, "userAgent">>,
): boolean {
  if (bridge && isIosBridge(bridge)) return true;
  if (typeof window !== "undefined") {
    if (
      window.TaskeroNative?.platform === "ios" ||
      window.webkit?.messageHandlers?.TaskeroNative
    ) {
      return true;
    }
  }
  const ua =
    nav?.userAgent ??
    (typeof navigator !== "undefined" ? navigator.userAgent : "");
  return /iPad|iPhone|iPod/.test(ua);
}

/** Awaits clipboard write and returns an honest error when unavailable or rejected. */
export async function copyLocalBackupText(
  json: string,
  nav: Partial<Pick<Navigator, "clipboard">> | undefined = typeof navigator !==
  "undefined"
    ? navigator
    : undefined,
): Promise<BackupCopyOutcome> {
  if (!nav?.clipboard || typeof nav.clipboard.writeText !== "function") {
    return {
      ok: false,
      error:
        "Udklipsholder er ikke tilgængelig her. Brug Eksporter-knappen eller prøv igen.",
    };
  }
  try {
    await nav.clipboard.writeText(json);
    return { ok: true, message: "Backup kopieret til udklipsholder ✓" };
  } catch {
    return {
      ok: false,
      error:
        "Kunne ikke kopiere backup til udklipsholderen. Tjek tilladelser eller prøv Eksporter.",
    };
  }
}

/** Exports backup JSON using native share / honest fallback on iOS WKWebView and blob download elsewhere. */
export async function exportLocalBackupFile(
  json: string,
  filename: string,
  env?: ExportLocalBackupEnv,
): Promise<BackupExportOutcome> {
  const nav =
    env?.navigator ??
    (typeof navigator !== "undefined" ? navigator : undefined);
  const doc =
    env?.document ?? (typeof document !== "undefined" ? document : undefined);
  const urlApi = env?.urlApi ?? (typeof URL !== "undefined" ? URL : undefined);
  const FileCtor =
    env?.FileCtor ?? (typeof File !== "undefined" ? File : undefined);
  const isIos = env?.isIos ?? isIosBackupExportEnv(undefined, nav);

  if (isIos) {
    if (typeof nav?.share === "function") {
      try {
        if (FileCtor && typeof nav.canShare === "function") {
          const file = new FileCtor([json], filename, {
            type: "application/json",
          });
          if (nav.canShare({ files: [file] })) {
            await nav.share({ title: filename, files: [file] });
            return {
              ok: true,
              method: "share",
              message: "Backup delt (.json) ✓",
            };
          }
        }
        await nav.share({ title: filename, text: json });
        return { ok: true, method: "share", message: "Backup delt ✓" };
      } catch (err) {
        if ((err as { name?: string } | null)?.name === "AbortError") {
          return { ok: false, cancelled: true, error: "" };
        }
      }
    }
    const copied = await copyLocalBackupText(json, nav);
    if (copied.ok) {
      return {
        ok: true,
        method: "clipboard",
        message:
          "Direkte fil-download understøttes ikke på iOS - backup kopieret til udklipsholder ✓",
      };
    }
    return {
      ok: false,
      error:
        "Direkte fil-download understøttes ikke på iOS, og kopiering til udklipsholder mislykkedes.",
    };
  }

  if (doc && urlApi && typeof urlApi.createObjectURL === "function") {
    try {
      const blob = new Blob([json], { type: "application/json" });
      const href = urlApi.createObjectURL(blob);
      const a = doc.createElement("a");
      a.href = href;
      a.download = filename;
      doc.body?.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => urlApi.revokeObjectURL?.(href), 1500);
      return {
        ok: true,
        method: "download",
        message: "Backup-fil gemt (.json) ✓",
      };
    } catch {
      // Fall through to honest clipboard fallback
    }
  }

  const copied = await copyLocalBackupText(json, nav);
  if (copied.ok) {
    return { ok: true, method: "clipboard", message: copied.message };
  }
  return {
    ok: false,
    error:
      "Kunne ikke gemme backup-fil eller kopiere til udklipsholderen. Prøv igen.",
  };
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

  async function handleExportFile() {
    setErrorMsg(null);
    setStatusMsg(null);
    const json = buildJsonString();
    const dateTag = new Date().toISOString().slice(0, 10);
    const outcome = await exportLocalBackupFile(
      json,
      `taskero-backup-${dateTag}.json`,
      { isIos: isIosBackupExportEnv(bridge) },
    );
    if (outcome.ok) {
      setStatusMsg(outcome.message);
      if (outcome.method === "clipboard") {
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
      return;
    }
    if (!outcome.cancelled && outcome.error) {
      setErrorMsg(outcome.error);
    }
  }

  async function handleCopyBackup(precomputed?: string) {
    setErrorMsg(null);
    setStatusMsg(null);
    const json = precomputed ?? buildJsonString();
    const outcome = await copyLocalBackupText(json);
    if (outcome.ok) {
      setCopied(true);
      setStatusMsg(outcome.message);
      setTimeout(() => setCopied(false), 2000);
      return;
    }
    setCopied(false);
    setErrorMsg(outcome.error);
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

  const summaryBadge =
    rulesCount + manualSlipsCount > 0
      ? `${rulesCount}r · ${manualSlipsCount}s`
      : "JSON";

  return (
    <details
      id="taskero-local-backup-settings"
      class="paper-card group rounded-[20px] border border-hairline bg-card px-4 py-2 text-ink"
    >
      <summary class="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 font-display text-sm font-semibold tracking-[-0.012em] text-ink">
        <span class="flex min-w-0 items-center gap-2">
          <DownloadIcon class="h-4 w-4 shrink-0 text-pine dark:text-ok" />
          <span class="truncate">Lokal backup (eksporter / importer)</span>
        </span>
        <span class="flex shrink-0 items-center gap-2">
          <span class="tnum rounded-full border border-hairline bg-tinted px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
            {summaryBadge}
          </span>
          <ChevronDownIcon class="h-4 w-4 shrink-0 text-ink-subtle transition group-open:rotate-180" />
        </span>
      </summary>

      <div class="mt-3 space-y-2.5 pb-2">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
            Telefonskift &amp; lokal sikkerhedskopi
          </p>
          <span class="tnum rounded-full border border-hairline bg-tinted px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
            {rulesCount} {rulesCount === 1 ? "regel" : "regler"} ·{" "}
            {dismissedCount} skjult · {manualSlipsCount}{" "}
            {manualSlipsCount === 1 ? "seddel" : "sedler"}
          </span>
        </div>

        <p class="text-xs leading-relaxed text-ink-muted">
          Flyt dit støjfilter, dine manuelle sedler og dine indstillinger til en
          ny telefon uden om skyen. MitID-login oprettes på ny på den nye
          telefon.
        </p>

        <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
          <button
            type="button"
            onClick={() => void handleExportFile()}
            class="flex min-h-[44px] items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-2 text-xs font-semibold text-pine-ink"
          >
            <DownloadIcon class="h-4 w-4 shrink-0" />
            <span>Eksporter backup (.json)</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyBackup()}
            class="min-h-[44px] rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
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
            class="min-h-[44px] rounded-[13px] border border-pine-border bg-pine-soft px-3 py-2 text-xs font-semibold text-pine-soft-ink"
          >
            Indlæs backup-fil
          </button>
          <button
            type="button"
            onClick={() => setPasteOpen((v) => !v)}
            class="min-h-[44px] rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink"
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
              class="min-h-[44px] rounded-[13px] bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink"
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
      </div>
    </details>
  );
}
