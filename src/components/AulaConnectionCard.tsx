import { useState } from "preact/hooks";
import { loadPersistedState } from "../aula/sync-engine.ts";
import type { AulaSessionStatus, StartLoginMode } from "../types.ts";
import {
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  FlaskIcon,
  GlobeIcon,
  RefreshIcon,
  ShieldLockIcon,
} from "./Icons.tsx";

interface AulaConnectionCardProps {
  mode: "demo" | "live";
  session: AulaSessionStatus;
  needsReauth: boolean;
  childrenCount: number;
  institutionCount?: number;
  lastSyncAt: string | null;
  syncing: boolean;
  onLoginMitId: (authMode: StartLoginMode) => Promise<void>;
  onSyncNow: () => void;
  onLogout: () => Promise<void>;
  onSwitchToDemo: () => void;
}

function formatSyncTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("da-DK", {
    timeZone: "Europe/Copenhagen",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

function resolveInstitutionCount(
  childrenCount: number,
  mode: "demo" | "live",
  explicitCount?: number,
): number {
  if (typeof explicitCount === "number") return explicitCount;
  if (mode !== "live") return 0;
  try {
    const kids = loadPersistedState().children;
    const uniq = new Set(
      kids
        .map((c) => c.institutionCode || c.institutionName)
        .filter((v): v is string => Boolean(v?.trim())),
    );
    if (uniq.size > 0) return uniq.size;
  } catch {
    // ignore storage read error in tests
  }
  return childrenCount > 0 ? 1 : 0;
}

export function AulaConnectionCard({
  mode,
  session,
  needsReauth,
  childrenCount,
  institutionCount,
  lastSyncAt,
  syncing,
  onLoginMitId,
  onSyncNow,
  onLogout,
  onSwitchToDemo,
}: AulaConnectionCardProps) {
  const [busy, setBusy] = useState(false);
  const [showAlternatives, setShowAlternatives] = useState(false);
  const [showMoreConnected, setShowMoreConnected] = useState(false);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const isHealthyConnected =
    session.connected && mode === "live" && !needsReauth;
  const syncClock = formatSyncTime(lastSyncAt);
  const instCount = resolveInstitutionCount(
    childrenCount,
    mode,
    institutionCount,
  );

  async function handleLogin(authMode: StartLoginMode) {
    setBusy(true);
    setStatusMsg(null);
    try {
      await onLoginMitId(authMode);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      class={`paper-card space-y-3 rounded-[20px] border bg-card p-4 text-ink ${
        isHealthyConnected
          ? "border-pine-border"
          : needsReauth
            ? "border-clay-border"
            : "border-hairline"
      }`}
    >
      <div class="flex flex-wrap items-start justify-between gap-2">
        <div class="min-w-0 flex-1">
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
            Lokalt MitID Aula-login
          </p>
          <h2 class="mt-0.5 font-display text-base font-semibold tracking-[-0.012em] text-ink">
            {isHealthyConnected
              ? `Forbundet til Aula (v${session.lastApiVersion})`
              : needsReauth
                ? "Aula-sessionen er udløbet"
                : "Log ind i Aula med MitID"}
          </h2>
        </div>
        {isHealthyConnected ? (
          <span class="tnum inline-flex shrink-0 items-center gap-1 rounded-full bg-ok-tint px-2.5 py-1 text-[11px] font-semibold text-ok-ink">
            <CheckCircleIcon class="h-3.5 w-3.5 shrink-0" />
            <span>MitID-login gennemført</span>
          </span>
        ) : needsReauth ? (
          <span class="tnum shrink-0 rounded-full border border-clay-border bg-clay-tint px-2.5 py-1 text-[11px] font-semibold text-clay-ink">
            Log ind igen
          </span>
        ) : null}
      </div>

      {isHealthyConnected ? (
        <div class="space-y-3">
          <div class="grid grid-cols-2 gap-2 text-xs">
            <div class="rounded-2xl border border-pine-border bg-pine-soft p-2.5">
              <p class="tnum text-[11px] font-medium text-pine-soft-ink">
                Session
              </p>
              <p class="mt-0.5 font-semibold text-ink">
                {session.authMode === "oauth"
                  ? "Automatisk fornyelse"
                  : "Web-session"}
              </p>
            </div>
            <div class="rounded-2xl border border-hairline bg-tinted p-2.5">
              <p class="tnum text-[11px] font-medium text-ink-muted">
                Data &amp; synk
              </p>
              <p class="tnum mt-0.5 font-semibold text-ink">
                {childrenCount} {childrenCount === 1 ? "barn" : "børn"}
                {instCount > 0
                  ? ` på ${instCount} ${instCount === 1 ? "institution" : "institutioner"}`
                  : ""}
                {syncClock ? ` · kl. ${syncClock}` : ""}
              </p>
            </div>
          </div>

          <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
            <button
              type="button"
              disabled={syncing || busy}
              onClick={onSyncNow}
              class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-2 text-xs font-semibold text-pine-ink disabled:opacity-50"
            >
              <RefreshIcon
                class={`h-4 w-4 shrink-0 ${syncing ? "animate-spin" : ""}`}
              />
              <span>{syncing ? "Synkroniserer…" : "Opdatér Aula nu"}</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmLogoutOpen(true)}
              class="min-h-[42px] rounded-[13px] border border-clay-border bg-clay-tint px-3 py-2 text-xs font-semibold text-clay-ink"
            >
              Log ud af Aula
            </button>
          </div>

          {confirmLogoutOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="aula-logout-confirm-title"
              class="space-y-2 rounded-2xl border border-clay-border bg-clay-tint p-3 text-xs"
            >
              <p
                id="aula-logout-confirm-title"
                class="font-semibold text-clay-ink"
              >
                Log ud af Aula på denne telefon?
              </p>
              <p class="text-[11px] leading-relaxed text-ink-muted">
                Din lokale MitID-session og hentede Aula-data fjernes fra denne
                telefon (din Taskero-konto bevares).
              </p>
              <div class="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await onLogout();
                      setConfirmLogoutOpen(false);
                    } finally {
                      setBusy(false);
                    }
                  }}
                  class="min-h-[38px] rounded-xl bg-clay px-3 py-1.5 text-xs font-semibold text-pine-ink"
                >
                  Bekræft log ud af Aula
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmLogoutOpen(false)}
                  class="min-h-[38px] rounded-xl border border-hairline bg-card px-3 py-1.5 text-xs font-semibold text-ink"
                >
                  Annullér
                </button>
              </div>
            </div>
          )}

          <button
            type="button"
            aria-expanded={showMoreConnected}
            onClick={() => setShowMoreConnected((v) => !v)}
            class="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted underline-offset-2 hover:underline"
          >
            <span>Forny MitID-login eller demo-tilstand</span>
            {showMoreConnected ? (
              <ChevronUpIcon class="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDownIcon class="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          {showMoreConnected && (
            <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLogin("oauth")}
                class="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-tinted px-3 py-1.5 text-xs font-semibold text-ink"
              >
                <ShieldLockIcon class="h-3.5 w-3.5 shrink-0" />
                <span>Forny MitID-login</span>
              </button>
              <button
                type="button"
                onClick={onSwitchToDemo}
                class="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-hairline bg-tinted px-3 py-1.5 text-xs font-semibold text-ink"
              >
                <FlaskIcon class="h-3.5 w-3.5 shrink-0" />
                <span>Skift til Demo-familie</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div class="space-y-2.5">
          <p class="text-xs leading-relaxed text-ink-muted">
            {needsReauth
              ? "Bekræft igen med MitID for at genoptage automatisk Aula-synkronisering. Dine lokale data er gemt."
              : "Åbner Aulas officielle web-login på din telefon og skifter automatisk til MitID-appen."}
          </p>

          <button
            type="button"
            disabled={busy || syncing}
            onClick={() => void handleLogin("oauth")}
            class="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-[13px] bg-brand px-4 py-3 text-xs font-semibold text-brand-ink transition active:scale-[0.99] disabled:opacity-50"
          >
            <ShieldLockIcon class="h-[18px] w-[18px] shrink-0" />
            <span>Log ind med MitID</span>
          </button>

          <button
            type="button"
            aria-expanded={showAlternatives}
            onClick={() => setShowAlternatives((v) => !v)}
            class="inline-flex items-center gap-1 text-[11px] font-semibold text-ink-muted underline-offset-2 hover:underline"
          >
            <span>Andre login-muligheder</span>
            {showAlternatives ? (
              <ChevronUpIcon class="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDownIcon class="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          {showAlternatives && (
            <div class="space-y-2 rounded-2xl border border-hairline bg-tinted p-2.5">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleLogin("cookie")}
                class="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink"
              >
                <GlobeIcon class="h-4 w-4 shrink-0" />
                <span>Aula Web-portal (cookie-session)</span>
              </button>
              <p class="px-1 text-[11px] leading-snug text-ink-subtle">
                Reservevej via Aulas web-login i browseren, hvis MitID OAuth
                driller.
              </p>
              {mode !== "demo" && (
                <button
                  type="button"
                  onClick={onSwitchToDemo}
                  class="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink"
                >
                  <FlaskIcon class="h-4 w-4 shrink-0" />
                  <span>Prøv Demo-familie</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {statusMsg && (
        <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink">
          {statusMsg}
        </p>
      )}
    </section>
  );
}
