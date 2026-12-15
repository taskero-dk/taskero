import { useState } from "preact/hooks";
import type { HoldsportController } from "../holdsport/useHoldsport.ts";
import type { AulaChild } from "../types.ts";
import { CheckCircleIcon, ChevronDownIcon, RefreshIcon } from "./Icons.tsx";

export interface HoldsportSettingsCardProps {
  holdsport: HoldsportController;
  aulaChildren: AulaChild[];
  isNative: boolean;
}

export function HoldsportSettingsCard({
  holdsport,
  aulaChildren,
  isNative,
}: HoldsportSettingsCardProps) {
  const { state, syncing, notice } = holdsport;
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showForm, setShowForm] = useState(false);

  const isActive = state.mode !== "off";
  const isDemo = state.mode === "demo";
  const isLive = state.mode === "live";
  const childNames = aulaChildren.map((c) => c.firstName).filter(Boolean);

  async function handleSubmit(e: Event) {
    e.preventDefault();
    const ok = await holdsport.connectLive(username, password);
    setPassword("");
    if (ok) {
      setUsername("");
      setShowForm(false);
    }
  }

  return (
    <details
      id="taskero-holdsport-settings"
      class="paper-card group rounded-[20px] border border-hairline bg-card px-4 py-2 text-ink"
    >
      <summary class="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 font-display text-sm font-semibold tracking-[-0.012em] text-ink">
        <span class="flex min-w-0 items-center gap-2">
          <span
            aria-hidden="true"
            class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-pine-soft text-[11px] font-bold text-pine-soft-ink"
          >
            HS
          </span>
          <span class="truncate">Holdsport / SportMember</span>
        </span>
        <span class="flex shrink-0 items-center gap-2">
          {isLive && state.connected && (
            <span class="tnum rounded-full bg-ok-tint px-2 py-0.5 text-[11px] font-semibold text-ok-ink">
              Forbundet
            </span>
          )}
          {isDemo && (
            <span class="tnum rounded-full bg-ochre-tint px-2 py-0.5 text-[11px] font-semibold text-ochre-ink">
              Demo
            </span>
          )}
          <ChevronDownIcon class="h-4 w-4 shrink-0 text-ink-subtle transition group-open:rotate-180" />
        </span>
      </summary>

      <div class="mt-3 space-y-3 pb-2 text-xs">
        <p class="rounded-xl border border-pine-border bg-pine-soft px-3 py-2 text-[11.5px] leading-relaxed text-pine-soft-ink">
          <strong class="font-semibold">Kun lokalt på din enhed:</strong>{" "}
          Taskero henter sportstider direkte fra Holdsport/SportMember på din
          telefon. Kodeord gemmes krypteret i telefonens nøglering og sendes
          aldrig til taskero.dk (0 bytes i skyen).
        </p>

        {notice && (
          <div class="flex items-center justify-between gap-2 rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-[11.5px] text-ochre-ink">
            <span>{notice}</span>
            <button
              type="button"
              onClick={holdsport.clearNotice}
              class="shrink-0 font-semibold underline"
            >
              Skjul
            </button>
          </div>
        )}

        {state.lastError && state.lastError !== notice && (
          <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-[11.5px] text-clay-ink">
            {state.lastError}
          </p>
        )}

        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={holdsport.toggleDemoMode}
            class={`min-h-[38px] rounded-[13px] border px-3 py-1.5 text-xs font-semibold transition active:scale-95 ${
              isDemo
                ? "border-ochre-border bg-ochre-tint text-ochre-ink"
                : "border-hairline bg-tinted text-ink hover:bg-card"
            }`}
          >
            {isDemo ? "Slå Holdsport Demo fra" : "Prøv Holdsport Demo"}
          </button>

          {!isLive && (
            <button
              type="button"
              onClick={() => setShowForm((v) => !v)}
              class="min-h-[38px] rounded-[13px] bg-brand px-3.5 py-1.5 text-xs font-semibold text-brand-ink transition active:scale-95"
            >
              {showForm ? "Luk login" : "Forbind Holdsport"}
            </button>
          )}

          {isLive && (
            <>
              <button
                type="button"
                disabled={syncing}
                onClick={() => void holdsport.syncNow(false)}
                class="inline-flex min-h-[38px] items-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-3 py-1.5 text-xs font-semibold text-ink disabled:opacity-50"
              >
                <RefreshIcon class="h-3.5 w-3.5" />
                <span>{syncing ? "Henter..." : "Opdater nu"}</span>
              </button>
              <button
                type="button"
                onClick={() => void holdsport.disconnect()}
                class="min-h-[38px] rounded-[13px] border border-clay-border bg-clay-tint px-3 py-1.5 text-xs font-semibold text-clay-ink"
              >
                Afbryd Holdsport
              </button>
            </>
          )}
        </div>

        {showForm && !isLive && (
          <form
            onSubmit={handleSubmit}
            class="space-y-2.5 rounded-2xl border border-hairline bg-tinted p-3"
          >
            {!isNative && (
              <p class="text-[11px] text-ink-muted">
                Direkte Holdsport-login kræver Taskero-appen på iOS eller
                Android. I browser kan du afprøve hele oplevelsen via Holdsport
                Demo ovenfor.
              </p>
            )}
            <label class="block space-y-1">
              <span class="text-[11px] font-semibold text-ink-muted">
                E-mail eller brugernavn (Holdsport / SportMember)
              </span>
              <input
                type="text"
                autoComplete="username"
                value={username}
                onInput={(e) =>
                  setUsername((e.target as HTMLInputElement).value)
                }
                placeholder="foraelder@eksempel.dk"
                class="w-full rounded-xl border border-hairline bg-card px-3 py-2 text-xs text-ink outline-none focus:border-pine"
              />
            </label>
            <label class="block space-y-1">
              <span class="text-[11px] font-semibold text-ink-muted">
                Adgangskode (gemmes kun lokalt i nøglering)
              </span>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                onInput={(e) =>
                  setPassword((e.target as HTMLInputElement).value)
                }
                placeholder="••••••••"
                class="w-full rounded-xl border border-hairline bg-card px-3 py-2 text-xs text-ink outline-none focus:border-pine"
              />
            </label>
            <button
              type="submit"
              disabled={syncing}
              class="min-h-[38px] w-full rounded-[13px] bg-brand px-3.5 py-2 text-xs font-semibold text-brand-ink disabled:opacity-50"
            >
              {syncing ? "Verificerer lokalt..." : "Gem lokalt og hent hold"}
            </button>
          </form>
        )}

        {isActive && (
          <div class="space-y-2.5 border-t border-hairline pt-2.5">
            <div class="flex items-center justify-between gap-2 text-[11px] text-ink-muted">
              <span class="inline-flex items-center gap-1.5 font-semibold text-ink">
                <CheckCircleIcon class="h-3.5 w-3.5 text-pine dark:text-ok" />
                <span>
                  {state.activities.length}{" "}
                  {state.activities.length === 1 ? "aktivitet" : "aktiviteter"}{" "}
                  hentet
                </span>
              </span>
              {state.lastSyncAt && (
                <span class="tnum">
                  Opdateret {state.lastSyncAt.slice(11, 16)}
                </span>
              )}
            </div>

            {state.profiles.length > 0 && (
              <div class="space-y-1.5">
                <p class="text-[11px] font-semibold text-ink-muted">
                  Profiler og børnekobling
                </p>
                {state.profiles.map((p) => (
                  <div
                    key={p.profileId}
                    class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-hairline bg-tinted px-2.5 py-2"
                  >
                    <label class="flex min-w-0 items-center gap-2">
                      <input
                        type="checkbox"
                        checked={p.enabled}
                        onChange={() =>
                          holdsport.toggleProfileEnabled(p.profileId)
                        }
                        class="h-4 w-4 accent-pine"
                      />
                      <span class="truncate text-xs font-semibold text-ink">
                        {p.fullName}
                      </span>
                      {p.isAdult && (
                        <span class="rounded-md bg-card px-1.5 py-0.5 text-[10px] text-ink-subtle">
                          Voksen
                        </span>
                      )}
                    </label>
                    {!p.isAdult && childNames.length > 0 && (
                      <select
                        aria-label={`Kobl ${p.fullName} til Aula-barn`}
                        value={p.linkedChildName ?? ""}
                        onChange={(e) => {
                          const val = (e.target as HTMLSelectElement).value;
                          holdsport.linkProfileToChild(
                            p.profileId,
                            val || null,
                          );
                        }}
                        class="rounded-lg border border-hairline bg-card px-2 py-1 text-[11px] text-ink"
                      >
                        <option value="">Fritidsbarn (ingen Aula)</option>
                        {childNames.map((name) => (
                          <option key={name} value={name}>
                            Aula: {name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                ))}
              </div>
            )}

            <label class="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-tinted px-3 py-2">
              <span class="min-w-0 text-[11.5px] text-ink">
                Vis også egne voksenhold (slået fra som standard)
              </span>
              <input
                type="checkbox"
                checked={state.includeAdultProfile}
                onChange={holdsport.toggleIncludeAdultProfile}
                class="h-4 w-4 shrink-0 accent-pine"
              />
            </label>

            <label class="flex items-center justify-between gap-2 rounded-xl border border-hairline bg-tinted px-3 py-2">
              <span class="min-w-0 text-[11.5px] text-ink">
                Synk også Holdsport til telefonens kalender (slå fra ved iCal)
              </span>
              <input
                type="checkbox"
                checked={state.syncToPhoneCalendar}
                onChange={holdsport.toggleSyncToPhoneCalendar}
                class="h-4 w-4 shrink-0 accent-pine"
              />
            </label>
          </div>
        )}
      </div>
    </details>
  );
}
