import { addDaysIso, getIsoWeekForDate } from "skole-parser";
import {
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "../aula/aula-text-utils.ts";
import { resolveFocusDayIso } from "../aula/circadian-rhythm.ts";
import type { AulaChild, AulaSessionStatus, ChildPresence } from "../types.ts";
import type { DockTabId } from "./BottomDockNav.tsx";
import {
  AlertTriangleIcon,
  FlaskIcon,
  MoonIcon,
  RefreshIcon,
  SunIcon,
  TaskeroMarkIcon,
} from "./Icons.tsx";

interface TopHeaderProps {
  mode: "demo" | "live";
  session: AulaSessionStatus;
  needsReauth?: boolean;
  lastSyncAt?: string | null;
  syncing: boolean;
  childrenList: AulaChild[];
  presence?: ChildPresence[];
  selectedChild: string;
  showTomorrow: boolean;
  flipReason?: "picked_up" | "evening" | "today";
  isDark: boolean;
  activeTab?: DockTabId;
  todayIso?: string;
  focusIso?: string;
  isOnline?: boolean;
  accountSubtitle?: string;
  onSelectChild: (firstName: string) => void;
  onToggleTomorrow: () => void;
  onSyncNow: () => void;
  onReauthClick?: () => void;
  onToggleTheme: () => void;
}

const CHILD_DOT_VARS = [
  "var(--child-1)",
  "var(--child-2)",
  "var(--child-3)",
  "var(--child-4)",
] as const;

/** Format an honest sync timestamp: Offline (with cached freshness when available), HH:MM today, i går HH:MM yesterday, or DD/MM HH:MM. */
export function formatSyncClockLabel(
  lastSyncIso?: string | null,
  todayIso?: string | null,
  isOnline?: boolean,
): string | null {
  const online =
    isOnline ??
    (typeof navigator === "undefined" || navigator.onLine !== false);
  let freshness: string | null = null;
  if (lastSyncIso) {
    const parsed = new Date(lastSyncIso);
    if (!Number.isNaN(parsed.getTime())) {
      const syncDate = toCopenhagenDateIso(lastSyncIso);
      const clock = toCopenhagenTime(lastSyncIso);
      if (!syncDate) {
        freshness = clock;
      } else {
        const refToday =
          todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)
            ? todayIso
            : toCopenhagenDateIso(new Date().toISOString());
        if (refToday && syncDate === refToday) {
          freshness = clock;
        } else if (refToday && syncDate === addDaysIso(refToday, -1)) {
          freshness = clock ? `i går ${clock}` : "i går";
        } else {
          const parts = syncDate.split("-");
          const ddMm =
            parts.length === 3 ? `${parts[2]}/${parts[1]}` : syncDate;
          freshness = clock ? `${ddMm} ${clock}` : ddMm;
        }
      }
    }
  }
  if (!online) return freshness ? `Offline · ${freshness}` : "Offline";
  return freshness;
}

function formatIsoWeekPill(todayIso: string): string {
  const isoWeek = getIsoWeekForDate(todayIso);
  const num = Number(isoWeek?.split("-W")[1] ?? "0");
  return num > 0 ? `Uge ${num}` : "Uge";
}

export function TopHeader({
  mode,
  session,
  needsReauth,
  lastSyncAt,
  syncing,
  childrenList,
  selectedChild,
  showTomorrow,
  isDark,
  activeTab = "overblik",
  todayIso,
  focusIso,
  isOnline,
  onSelectChild,
  onToggleTomorrow,
  onSyncNow,
  onReauthClick,
  onToggleTheme,
}: TopHeaderProps) {
  const resolvedTodayIso =
    todayIso && /^\d{4}-\d{2}-\d{2}$/.test(todayIso)
      ? todayIso
      : (toCopenhagenDateIso(new Date().toISOString()) ?? "2026-11-30");
  const nextSchoolDayIso = resolveFocusDayIso(resolvedTodayIso, 12, {
    showTomorrowOverride: true,
  });
  const resolvedFocusIso =
    focusIso ?? (showTomorrow ? nextSchoolDayIso : resolvedTodayIso);
  const tomorrowIso = addDaysIso(resolvedTodayIso, 1);
  const isBeyondTomorrow =
    (showTomorrow ? resolvedFocusIso : nextSchoolDayIso) > tomorrowIso;
  const futureLabel = isBeyondTomorrow ? "Næste dag" : "I morgen";
  const isConnectedHealthy =
    mode === "live" && session.connected && !needsReauth;
  const syncClock = isConnectedHealthy
    ? formatSyncClockLabel(lastSyncAt, resolvedTodayIso, isOnline)
    : null;
  const isOffline = Boolean(syncClock?.startsWith("Offline"));

  return (
    <header class="safe-top sticky top-0 z-20 border-b border-hairline bg-canvas/90 px-3 pb-2.5 backdrop-blur-md min-[380px]:px-4">
      <div class="mx-auto w-full max-w-xl sm:max-w-2xl">
        <div class="flex items-center justify-between gap-2.5">
          <div class="flex min-w-0 flex-1 items-center gap-2.5">
            <span class="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[11px] bg-brand text-brand-ink">
              <TaskeroMarkIcon class="h-[19px] w-[19px]" />
            </span>
            <div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <h1 class="font-display shrink-0 text-[20px] font-semibold leading-[1.1] tracking-[-0.012em] text-ink">
                Taskero
              </h1>
              {needsReauth ? (
                <button
                  type="button"
                  onClick={onReauthClick ?? onSyncNow}
                  class="inline-flex min-w-0 items-center gap-1 rounded-full bg-clay-tint px-2 py-0.5 text-[12.5px] font-semibold text-clay-ink transition active:scale-95"
                >
                  <AlertTriangleIcon class="h-3 w-3 shrink-0" />
                  <span class="truncate">MitID udløbet</span>
                </button>
              ) : syncing ? (
                <span class="inline-flex min-w-0 items-center gap-1 text-[12.5px] font-medium text-ink-muted">
                  <RefreshIcon class="h-3 w-3 shrink-0 animate-spin" />
                  <span class="truncate">Synkroniserer</span>
                </span>
              ) : isConnectedHealthy ? (
                <span class="tnum inline-flex min-w-0 items-center gap-1.5 text-[12.5px] font-medium text-ink-muted">
                  <span
                    class={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      isOffline ? "bg-ochre" : "bg-ok"
                    }`}
                  />
                  <span class="truncate">{syncClock ?? "Aula"}</span>
                </span>
              ) : (
                <span class="inline-flex min-w-0 items-center gap-1 text-[12.5px] font-medium text-ink-muted">
                  <FlaskIcon class="h-3 w-3 shrink-0 text-ochre" />
                  <span class="truncate">Demo</span>
                </span>
              )}
            </div>
          </div>

          <div class="flex shrink-0 items-center gap-[7px]">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Skift tema"
              class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px] border border-hairline bg-card text-ink-muted transition active:scale-95 dark:text-clay"
            >
              {isDark ? (
                <SunIcon class="h-[18px] w-[18px]" />
              ) : (
                <MoonIcon class="h-[18px] w-[18px]" />
              )}
            </button>
            <button
              type="button"
              disabled={syncing}
              onClick={onSyncNow}
              aria-label="Opdatér Aula"
              class="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[12px] border border-hairline bg-card text-ink-muted transition active:scale-95 disabled:opacity-60"
            >
              <RefreshIcon
                class={`h-[18px] w-[18px] ${syncing ? "animate-spin" : ""}`}
              />
            </button>
          </div>
        </div>

        {activeTab !== "privatliv" && (
          <div class="mt-2.5 flex items-center justify-between gap-2">
            <div class="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto py-0.5">
              <button
                type="button"
                onClick={() => onSelectChild("ALL")}
                class={`inline-flex min-h-[36px] shrink-0 items-center rounded-full px-3 text-[13.5px] font-semibold transition active:scale-95 ${
                  selectedChild === "ALL"
                    ? "bg-ink text-canvas"
                    : "border border-hairline bg-card text-ink-muted"
                }`}
              >
                Alle
              </button>
              {childrenList.map((child, idx) => {
                const active = selectedChild === child.firstName;
                const dotColor = CHILD_DOT_VARS[idx % CHILD_DOT_VARS.length];
                return (
                  <button
                    key={child.id}
                    type="button"
                    onClick={() => onSelectChild(child.firstName)}
                    class={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold transition active:scale-95 ${
                      active
                        ? "bg-ink text-canvas"
                        : "border border-hairline bg-card text-ink-muted"
                    }`}
                  >
                    <span
                      class="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: dotColor }}
                    />
                    <span>{child.firstName}</span>
                  </button>
                );
              })}
            </div>

            {activeTab === "overblik" && (
              <button
                type="button"
                aria-pressed={showTomorrow}
                aria-label={
                  showTomorrow
                    ? "Skift til i dag"
                    : isBeyondTomorrow
                      ? "Skift til næste dag"
                      : "Skift til i morgen"
                }
                onClick={onToggleTomorrow}
                class={`inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-full border px-3 text-[13.5px] font-semibold transition active:scale-95 ${
                  showTomorrow
                    ? "border-brand-border bg-brand-tint text-brand-tint-ink"
                    : "border-hairline bg-tinted text-ink"
                }`}
              >
                <span>{showTomorrow ? futureLabel : "I dag"}</span>
                {showTomorrow ? (
                  <MoonIcon class="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <SunIcon class="h-3.5 w-3.5 shrink-0" />
                )}
              </button>
            )}

            {activeTab === "aula" && (
              <span class="tnum inline-flex min-h-[36px] shrink-0 items-center rounded-full border border-hairline bg-tinted px-3 text-[13.5px] font-semibold text-ink-muted">
                {formatIsoWeekPill(resolvedTodayIso)}
              </span>
            )}
          </div>
        )}
      </div>
    </header>
  );
}
