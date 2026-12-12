import { useState } from "preact/hooks";
import type { TaskeroAccountState } from "../types.ts";
import { FlaskIcon } from "./Icons.tsx";

export const BETA_NUDGE_STORAGE_KEY = "taskero_beta_nudge_v1";
export const BETA_NUDGE_GRACE_MS = 24 * 3600_000;
export const BETA_NUDGE_DISMISS_MS = 96 * 3600_000;
export const BETA_NUDGE_SUBMIT_MS = 168 * 3600_000;

interface BetaNudgeState {
  firstSeenAtMs?: number;
  lastDismissedAtMs?: number;
  lastSubmittedAtMs?: number;
}

function readNudgeState(): BetaNudgeState {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(BETA_NUDGE_STORAGE_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Partial<BetaNudgeState>;
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

function writeNudgeState(next: BetaNudgeState): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(BETA_NUDGE_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore restricted WebView storage environments
  }
}

export function ensureBetaNudgeFirstSeen(nowMs: number = Date.now()): number {
  const cur = readNudgeState();
  if (typeof cur.firstSeenAtMs === "number" && cur.firstSeenAtMs > 0) {
    return cur.firstSeenAtMs;
  }
  if (nowMs <= 0) return 0;
  writeNudgeState({ ...cur, firstSeenAtMs: nowMs });
  return nowMs;
}

export function shouldShowBetaNudgeBanner(nowMs: number = Date.now()): boolean {
  const cur = readNudgeState();
  const first = cur.firstSeenAtMs ?? 0;
  if (first <= 0 || nowMs - first < BETA_NUDGE_GRACE_MS) return false;
  const dismissed = cur.lastDismissedAtMs ?? 0;
  if (dismissed > 0 && nowMs - dismissed < BETA_NUDGE_DISMISS_MS) return false;
  const submitted = cur.lastSubmittedAtMs ?? 0;
  if (submitted > 0 && nowMs - submitted < BETA_NUDGE_SUBMIT_MS) return false;
  return true;
}

export function recordBetaNudgeDismissed(nowMs: number = Date.now()): void {
  const cur = readNudgeState();
  writeNudgeState({
    ...cur,
    firstSeenAtMs:
      cur.firstSeenAtMs && cur.firstSeenAtMs > 0 ? cur.firstSeenAtMs : nowMs,
    lastDismissedAtMs: nowMs,
  });
}

export function recordBetaNudgeSubmitted(nowMs: number = Date.now()): void {
  const cur = readNudgeState();
  writeNudgeState({
    ...cur,
    firstSeenAtMs:
      cur.firstSeenAtMs && cur.firstSeenAtMs > 0 ? cur.firstSeenAtMs : nowMs,
    lastSubmittedAtMs: nowMs,
  });
}

/** Returns true for Beta Founder accounts that are not already Skole-pioner accounts. */
export function shouldShowBetaFounderCard(
  account: TaskeroAccountState | null | undefined,
): boolean {
  if (!account) return false;
  const legacy = account as TaskeroAccountState & {
    betaFounder?: boolean;
    schoolPioneer?: { id?: string; schoolCode?: string } | null;
  };
  const isBeta = Boolean(account.isBetaFounder ?? legacy.betaFounder);
  const hasPioneer = Boolean(
    account.schoolPioneer?.schoolCode ||
      legacy.schoolPioneer?.id ||
      account.schoolPioneer,
  );
  return isBeta && !hasPioneer;
}

/** Gentle, dismissible 1-tap beta-snapshot nudge displayed on Overblik for live beta accounts. */
export function BetaFeedbackNudgeBanner({
  mode,
  onOpen,
  nowMs,
}: {
  mode: "demo" | "live";
  onOpen: () => void;
  nowMs?: number;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (mode !== "live" || dismissed) return null;
  const ts = nowMs ?? Date.now();
  ensureBetaNudgeFirstSeen(ts);
  if (!shouldShowBetaNudgeBanner(ts)) return null;

  return (
    <section class="paper-card rounded-[20px] border border-ochre-border bg-ochre-tint p-3.5 text-ink">
      <div class="flex flex-wrap items-center justify-between gap-2.5">
        <div class="min-w-0 flex-1">
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] uppercase text-ochre-ink">
            Beta-feedback · 1 tryk
          </p>
          <p class="mt-0.5 text-xs leading-snug text-ink">
            Fungerer Taskero som forventet på din skole? Del gerne et
            anonymiseret snapshot.
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpen}
            class="inline-flex min-h-[38px] items-center gap-1.5 rounded-[12px] bg-brand px-3 py-1.5 text-xs font-semibold text-brand-ink transition"
          >
            <FlaskIcon class="h-3.5 w-3.5 shrink-0" />
            <span>Send anonymt snapshot (1 tryk)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              recordBetaNudgeDismissed(ts);
              setDismissed(true);
            }}
            class="min-h-[38px] rounded-[12px] border border-hairline bg-card/80 px-2.5 py-1.5 text-xs font-semibold text-ink-muted transition hover:text-ink"
          >
            Senere
          </button>
        </div>
      </div>
    </section>
  );
}

/** Top-level non-collapsed Indstillinger card opening the 1-tap Beta-snapshot modal. */
export function BetaFounderPromptCard({ onOpen }: { onOpen: () => void }) {
  return (
    <section class="paper-card space-y-2.5 rounded-[20px] border border-ochre-border bg-ochre-tint p-4 text-ink">
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0">
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] uppercase text-ochre-ink">
            Beta-feedback · 1 tryk
          </p>
          <h2 class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink">
            Send ugens Aula-snapshot
          </h2>
          <p class="mt-0.5 text-xs leading-relaxed text-ink-muted">
            Del anonymiseret teknisk diagnose af synk og komme/gå-status direkte
            med ét tryk.
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onOpen}
        class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink transition"
      >
        <FlaskIcon class="h-4 w-4 shrink-0" />
        <span>Åbn beta-snapshot (1 tryk)</span>
      </button>
    </section>
  );
}
