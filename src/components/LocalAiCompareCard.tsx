import {
  type ExtractedAction,
  extractHeuristicActions,
} from "skole-parser";
import { useState } from "preact/hooks";
import { extractSlipDrafts } from "../aula/slip-draft.ts";
import { todayInCopenhagen } from "../aula/sync-helpers.ts";
import { isIosBridge, type TaskeroBridge } from "../bridge/native-bridge.ts";
import { CpuIcon } from "./Icons.tsx";

export const DEFAULT_LOCAL_COMPARE_SAMPLE = [
  "Ugeplan 48 · 3.A",
  "Tirsdag: Husk badetøj og håndklæde til svømning kl. 08:15.",
  "Torsdag: Tur til skoven — medbring madpakke og drikkedunk. Ingen idræt torsdag.",
  "Fredag: Tilmelding til juleklippedag afleveres senest d. 4/12.",
  "Vi glæder os til en god uge!",
].join("\n\n");

export interface LocalEngineExtractedSummary {
  title: string;
  date: string | null;
  type: ExtractedAction["type"];
}

export interface LocalEngineComparisonResult {
  heuristicMs: number;
  heuristicItems: LocalEngineExtractedSummary[];
  llmAvailable: boolean;
  llmEngineLabel: string;
  llmMs: number | null;
  llmItems: LocalEngineExtractedSummary[];
  llmUnavailableReason: string | null;
}

function nowMs(): number {
  if (
    typeof performance !== "undefined" &&
    typeof performance.now === "function"
  ) {
    return performance.now();
  }
  return Date.now();
}

function roundMs(delta: number): number {
  return Math.max(0, Number(delta.toFixed(1)));
}

function formatMs(ms: number): string {
  return ms < 1 ? "< 1 ms" : `${ms} ms`;
}

export async function runLocalEngineComparison(params: {
  bridge: TaskeroBridge;
  text: string;
  todayIso?: string;
}): Promise<LocalEngineComparisonResult> {
  const todayIso = params.todayIso ?? todayInCopenhagen();
  const cleanText = params.text.trim();

  const t0 = nowMs();
  const heuristicActions = cleanText
    ? extractHeuristicActions(cleanText, { today: todayIso, source: "prose" })
    : [];
  const heuristicMs = roundMs(nowMs() - t0);
  const heuristicItems: LocalEngineExtractedSummary[] = heuristicActions.map(
    (a) => ({ title: a.title, date: a.date, type: a.type }),
  );

  const devInfo = await params.bridge.getDeviceInfo();
  const ios = isIosBridge(params.bridge);
  const llmAvailable = Boolean(devInfo.modelPath);

  if (!llmAvailable) {
    return {
      heuristicMs,
      heuristicItems,
      llmAvailable: false,
      llmEngineLabel: ios
        ? "Apple Intelligence (ikke aktiv)"
        : "Lokal Gemma / Mimir (ikke hentet)",
      llmMs: null,
      llmItems: [],
      llmUnavailableReason: ios
        ? "Ingen lokal Apple Intelligence-model aktiv (kræver iOS 26+). Taskeros skole-parser klarer den daglige udtrækning på under 50 ms helt uden stor sprogmodel eller sky."
        : "Ingen valgfri sprogmodel hentet endnu. Taskeros skole-parser klarer den daglige udtrækning på under 50 ms helt uden stor sprogmodel eller sky.",
    };
  }

  const t1 = nowMs();
  const slipRes = await extractSlipDrafts({
    bridge: params.bridge,
    text: cleanText,
    todayIso,
    useGemma: true,
    source: "prose",
  });
  const llmMs = roundMs(nowMs() - t1);
  const llmItems: LocalEngineExtractedSummary[] = slipRes.fallbackBlankUsed
    ? []
    : slipRes.drafts
        .filter((d) => d.title.trim().length > 0)
        .map((d) => ({ title: d.title, date: d.date, type: d.type }));

  return {
    heuristicMs,
    heuristicItems,
    llmAvailable: true,
    llmEngineLabel: ios
      ? "Apple Intelligence (lokal)"
      : slipRes.engineLabel || "Lokal AI (Gemma / Mimir)",
    llmMs,
    llmItems,
    llmUnavailableReason: null,
  };
}

export function LocalAiCompareCard({ bridge }: { bridge: TaskeroBridge }) {
  const [sampleText, setSampleText] = useState(DEFAULT_LOCAL_COMPARE_SAMPLE);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<LocalEngineComparisonResult | null>(
    null,
  );

  async function handleRunCompare() {
    if (busy || !sampleText.trim()) return;
    setBusy(true);
    try {
      const next = await runLocalEngineComparison({
        bridge,
        text: sampleText,
      });
      setResult(next);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div class="flex items-start justify-between gap-2">
        <div class="flex items-start gap-2.5">
          <div class="mt-0.5 rounded-xl bg-ok-tint p-2 text-ok-ink">
            <CpuIcon class="h-4 w-4" />
          </div>
          <div>
            <p class="text-[11px] font-semibold tracking-wider text-pine uppercase dark:text-ok">
              Bevis det på min telefon
            </p>
            <h3 class="font-display text-sm font-semibold tracking-[-0.012em] text-ink">
              Sammenlign lokale motorer
            </h3>
          </div>
        </div>
        <span class="tnum rounded-full bg-ok-tint px-2.5 py-0.5 text-[11px] font-semibold text-ok-ink">
          0 bytes til skyen
        </span>
      </div>

      <p class="text-xs leading-relaxed text-ink-muted">
        Test Taskeros indbyggede tekstmotor mod telefonens egen AI på en
        eksempeltekst - alt beregnes lokalt på enheden.
      </p>

      <textarea
        rows={4}
        aria-label="Eksempeltekst til lokal sammenligning"
        value={sampleText}
        onInput={(e) => setSampleText((e.target as HTMLTextAreaElement).value)}
        class="w-full rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs leading-relaxed text-ink focus:border-pine focus:bg-card focus:outline-none dark:focus:border-ok"
      />

      <button
        type="button"
        disabled={busy || !sampleText.trim()}
        onClick={() => void handleRunCompare()}
        class="w-full rounded-[13px] bg-pine px-3.5 py-2.5 text-xs font-semibold text-pine-ink transition disabled:opacity-50"
      >
        {busy
          ? "Kører lokal sammenligning…"
          : "Kør lokal sammenligning (0 bytes til skyen)"}
      </button>

      {result && (
        <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div class="rounded-xl border border-hairline bg-tinted p-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-ink">
                skole-parser (lokal)
              </span>
              <span class="tnum rounded-md bg-ok-tint px-1.5 py-0.5 text-[11px] font-semibold text-ok-ink">
                {formatMs(result.heuristicMs)}
              </span>
            </div>
            <p class="tnum mt-1 text-[11px] font-semibold text-ink-muted">
              {result.heuristicItems.length} handlingspunkter fundet
            </p>
            <ul class="mt-2 space-y-1">
              {result.heuristicItems.map((item, idx) => (
                <li
                  key={`${item.title}-${idx}`}
                  class="rounded-lg border border-hairline bg-card px-2 py-1 text-[11px] font-medium text-ink"
                >
                  {item.title}
                </li>
              ))}
            </ul>
          </div>

          <div class="rounded-xl border border-hairline bg-tinted p-3">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-ink">
                {result.llmEngineLabel}
              </span>
              {result.llmMs !== null && (
                <span class="tnum rounded-md border border-brand-border bg-brand-tint px-1.5 py-0.5 text-[11px] font-semibold text-brand-tint-ink">
                  {formatMs(result.llmMs)}
                </span>
              )}
            </div>
            {result.llmAvailable ? (
              <>
                <p class="tnum mt-1 text-[11px] font-semibold text-ink-muted">
                  {result.llmItems.length} handlingspunkter fundet
                </p>
                <ul class="mt-2 space-y-1">
                  {result.llmItems.map((item, idx) => (
                    <li
                      key={`${item.title}-${idx}`}
                      class="rounded-lg border border-hairline bg-card px-2 py-1 text-[11px] font-medium text-ink"
                    >
                      {item.title}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p class="mt-2 text-[11px] leading-relaxed text-ink-muted">
                {result.llmUnavailableReason}
              </p>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
