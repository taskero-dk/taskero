import { useEffect, useState } from "preact/hooks";
import {
  isIosBridge,
  isNativeBridge,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type { CalendarInfo, TaskeroAppState } from "../types.ts";
import { BellIcon, CheckIcon, SmartphoneIcon, SparklesIcon } from "./Icons.tsx";

export interface CalendarAndPushTabProps {
  bridge: TaskeroBridge;
  selectedCalendarId: string | null;
  autoCalendarSync: boolean;
  eveningWindowEnabled: boolean;
  backgroundSyncEnabled: boolean;
  lastCalendarSyncResult: string | null;
  onSelectCalendar: (id: string) => void;
  onToggleAutoCalSync: (val: boolean) => void;
  onToggleEveningWindow: (val: boolean) => void;
  onToggleBackgroundSync: (val: boolean) => void;
  onSyncCalendarNow: () => Promise<void>;
  onSendTestPush: () => Promise<void>;
}

const CARD =
  "paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink";
const ERR_BOX =
  "rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-xs font-medium text-clay-ink";
const OK_BOX =
  "rounded-xl border border-pine-border bg-ok-tint px-3 py-2 text-xs font-medium text-ok-ink";
const CAL_PERM_ERR =
  "Kalenderadgang er slået fra på telefonen - åbn Indstillinger -> Taskero -> Kalendere.";
const PUSH_PERM_ERR =
  "Notifikationer er slået fra på telefonen - åbn Indstillinger -> Taskero -> Notifikationer.";

export function CalendarAndPushTab(props: CalendarAndPushTabProps) {
  const { bridge, selectedCalendarId } = props;
  const [calendars, setCalendars] = useState<CalendarInfo[]>([]);
  const [hasCalPerm, setHasCalPerm] = useState(false);
  const [hasPushPerm, setHasPushPerm] = useState(false);
  const [ignoringBatteryOpt, setIgnoringBatteryOpt] = useState(false);
  const [busy, setBusy] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [pushStatus, setPushStatus] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [isNative, isIos] = [isNativeBridge(bridge), isIosBridge(bridge)];

  async function refreshPermissionsAndCalendars() {
    const info = await bridge.getDeviceInfo();
    setHasCalPerm(info.hasCalendarPerm);
    setHasPushPerm(info.hasNotificationPerm);
    setIgnoringBatteryOpt(Boolean(info.ignoringBatteryOptimizations));
    setCalendars(await bridge.listWritableCalendars());
  }

  useEffect(() => {
    void refreshPermissionsAndCalendars();
    if (
      !isNative ||
      isIos ||
      typeof document === "undefined" ||
      !document.addEventListener
    )
      return;
    const onVis = () => {
      if (document.visibilityState === "visible")
        void bridge
          .getDeviceInfo()
          .then((i) =>
            setIgnoringBatteryOpt(Boolean(i.ignoringBatteryOptimizations)),
          );
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener?.("visibilitychange", onVis);
  }, []);

  async function ensureCalPermission() {
    setCalendarError(null);
    const ok = await bridge.requestCalendarPermissions();
    setHasCalPerm(ok);
    if (!ok) setCalendarError(CAL_PERM_ERR);
    return ok;
  }

  const withBusy = (fn: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  const handleGrantCalendar = async () => {
    if (await ensureCalPermission())
      setCalendars(await bridge.listWritableCalendars());
  };

  const handleEnsureSharedCalendar = withBusy(async () => {
    setCalendarError(null);
    if (!hasCalPerm && isNative && !(await ensureCalPermission())) return;
    const res = await bridge.ensureTaskeroSharedCalendar();
    if (res.ok && res.calendarId) {
      props.onSelectCalendar(res.calendarId);
      await refreshPermissionsAndCalendars();
    } else if (!res.ok)
      setCalendarError(
        res.error ?? "Kunne ikke oprette kalender på telefonen.",
      );
  });

  const handleGrantPushAndTest = withBusy(async () => {
    setPushStatus(null);
    const granted = await bridge.requestNotificationPermission();
    setHasPushPerm(granted);
    if (!granted) {
      setPushStatus({ ok: false, text: PUSH_PERM_ERR });
      return;
    }
    await props.onSendTestPush();
    setPushStatus({
      ok: true,
      text: isIos
        ? "Test-push sendt! Lav et langt tryk på notifikationen på låseskærmen og tryk 'Pakket ✓'."
        : "Test-push sendt! Tjek låseskærmen (eller hold langt tryk på notifikationen) og tryk 'Pakket ✓'.",
    });
  });

  return (
    <div class="space-y-4">
      <section class={CARD}>
        <div class="flex items-start justify-between gap-2">
          <div>
            <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
              {isIos
                ? "Direkte i iPhones kalender · Ingen kalenderfiler at hente"
                : "Direkte i telefonens kalender · Ingen kalenderfiler at hente"}
            </p>
            <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
              Synk direkte til din kalender
            </h2>
          </div>
          {!hasCalPerm && isNative && (
            <button
              type="button"
              onClick={handleGrantCalendar}
              class="rounded-[13px] bg-pine px-3 py-1.5 text-xs font-semibold text-pine-ink"
            >
              Giv adgang
            </button>
          )}
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleEnsureSharedCalendar}
          class="flex min-h-[42px] w-full items-center gap-2 rounded-[13px] border border-pine-border bg-pine-soft px-3.5 py-2.5 text-left text-xs font-semibold text-pine-soft-ink"
        >
          <SparklesIcon class="h-[18px] w-[18px] shrink-0" />
          <span>Opret eller vælg &apos;Skole &amp; Børn&apos;-kalender</span>
        </button>
        {calendarError && <p class={ERR_BOX}>{calendarError}</p>}
        <div class="space-y-1.5">
          <p class="text-[11px] leading-snug text-ink-subtle">
            Valgfrit: Skriver kun til den kalenderkonto du vælger (lokal, iCloud
            eller Google Kalender).
          </p>
          {!hasCalPerm && isNative && calendars.length === 0 && (
            <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-xs text-ochre-ink">
              Tryk <strong>Giv adgang</strong> ovenfor for at vælge eller
              oprette en kalender på telefonen.
            </p>
          )}
          {calendars.map((cal) => {
            const active = selectedCalendarId === cal.id;
            return (
              <button
                key={cal.id}
                type="button"
                onClick={() => props.onSelectCalendar(cal.id)}
                class={`flex min-h-[40px] w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition ${
                  active
                    ? "border-pine-border bg-pine-soft font-semibold text-pine-soft-ink"
                    : "border-hairline bg-tinted text-ink-muted"
                }`}
              >
                <span class="min-w-0 break-words">
                  {cal.name} ({cal.accountName})
                </span>
                {active && <CheckIcon class="h-4 w-4 shrink-0" />}
              </button>
            );
          })}
        </div>
        {toggleRow(
          "Synkronisér automatisk efter hver Aula-opdatering",
          props.autoCalendarSync,
          props.onToggleAutoCalSync,
          "pt-1",
        )}
        <div class="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            disabled={busy || !selectedCalendarId}
            onClick={props.onSyncCalendarNow}
            class="min-h-[42px] rounded-[13px] bg-pine px-4 py-2 text-xs font-semibold text-pine-ink disabled:opacity-50"
          >
            Synkronisér kalender nu
          </button>
          {props.lastCalendarSyncResult && (
            <span class="tnum text-[11px] font-medium text-ok-ink">
              {props.lastCalendarSyncResult}
            </span>
          )}
        </div>
      </section>

      <section class={CARD}>
        <div>
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
            Handlingsklare påmindelser &amp; Hjemmeskærm
          </p>
          <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
            Push-beskeder med &apos;Pakket ✓&apos; &amp; Widget
          </h2>
        </div>
        {toggleRow(
          'Skift automatisk til "Forbered i morgen" fra kl. 16',
          props.eveningWindowEnabled,
          props.onToggleEveningWindow,
        )}
        {toggleRow(
          isIos
            ? "Automatisk baggrunds-synk (iOS baggrundsopdatering & nat-synk)"
            : "Automatisk baggrunds-synk hver time (kun lokal AI ved nyt)",
          props.backgroundSyncEnabled,
          props.onToggleBackgroundSync,
        )}
        {props.backgroundSyncEnabled && !isIos && isNative && (
          <div
            class={`space-y-2 rounded-2xl border p-3 text-xs ${ignoringBatteryOpt ? "border-pine-border bg-ok-tint text-ok-ink" : "border-hairline bg-tinted text-ink-muted"}`}
          >
            {ignoringBatteryOpt ? (
              <p class="font-medium leading-relaxed">
                ✓ Batteribegrænsning er slået fra - SFO-skift hentes hvert 5.
                min. i eftermiddagen (kl. 12-17:30).
              </p>
            ) : (
              <>
                <p class="leading-relaxed">
                  Androids strømbesparelse kan forsinke baggrundstjek i dvale.
                  Vælg <strong>Ubegrænset</strong> under Batteri for at fange
                  flere SFO-skift (hvert 5. min. kl. 12-17:30).
                </p>
                <button
                  type="button"
                  onClick={() =>
                    void bridge.openBatteryOptimizationSettings?.()
                  }
                  class="flex min-h-[38px] w-full items-center justify-center rounded-[13px] border border-hairline bg-card px-3 py-2 text-xs font-semibold text-ink transition active:scale-[0.99]"
                >
                  Tillad hyppigere SFO-opdatering (vælg Ubegrænset)
                </button>
              </>
            )}
          </div>
        )}
        {!isIos && (
          <p class="text-[11px] leading-relaxed text-ink-subtle">
            App-opdateringer tjekkes lokalt i baggrunden maks 1 gang i døgnet og
            giver én lokal låseskærm-besked pr. ny version - 0 Google push eller
            sporing.
          </p>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={handleGrantPushAndTest}
          class="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink"
        >
          <BellIcon class="h-[18px] w-[18px] shrink-0" />
          <span>
            {hasPushPerm
              ? "Send test-push ('Pakket ✓' på låseskærm)"
              : "Tillad notifikationer & send test-push"}
          </span>
        </button>
        {pushStatus && (
          <p class={pushStatus.ok ? OK_BOX : ERR_BOX}>{pushStatus.text}</p>
        )}
        <div class="rounded-2xl border border-hairline bg-tinted p-3 text-xs text-ink-muted">
          <p class="flex items-center gap-1.5 font-semibold text-ink">
            <SmartphoneIcon class="h-[18px] w-[18px] shrink-0 text-pine dark:text-ok" />
            <span>
              {isIos
                ? "iOS Hjemmeskærm-widget (med 1-tryk Pakket ✓)"
                : "Android 4×2 Hjemmeskærm-widget"}
            </span>
          </p>
          <p class="mt-1">
            {isIos ? (
              <>
                Hold fingeren nede på hjemmeskærmen → tryk{" "}
                <strong>{"Rediger / + -> Tilføj widget"}</strong> → vælg{" "}
                <strong>Taskero - Forbered i morgen</strong> for at se dagens
                status og krydse af direkte.
              </>
            ) : (
              <>
                Hold fingeren nede på telefonens hjemmeskærm →{" "}
                <strong>Widgets</strong> → vælg{" "}
                <strong>Taskero - Forbered i morgen</strong> for at se dagens
                status og næste pakkepunkter direkte.
              </>
            )}
          </p>
        </div>
      </section>
    </div>
  );
}

const toggleRow = (
  label: string,
  checked: boolean,
  onChange: (v: boolean) => void,
  cls = "",
) => (
  <label
    class={`flex items-center justify-between gap-3 text-xs font-semibold text-ink ${cls}`}
  >
    <span>{label}</span>
    <input
      type="checkbox"
      checked={checked}
      onChange={(e) => onChange((e.currentTarget as HTMLInputElement).checked)}
      class="h-5 w-5 shrink-0 accent-pine dark:accent-ok"
    />
  </label>
);

/** Builds CalendarAndPushTab props from controller state and native bridge. */
export function buildCalendarPushProps(
  c: {
    state: TaskeroAppState;
    updateState: (fn: (prev: TaskeroAppState) => TaskeroAppState) => void;
    handleSyncCalendarNow: () => Promise<void>;
  },
  bridge: TaskeroBridge,
): CalendarAndPushTabProps {
  const { state: s, updateState: upd } = c;
  const set =
    <K extends keyof TaskeroAppState>(k: K) =>
    (v: TaskeroAppState[K]) =>
      upd((p) => ({ ...p, [k]: v }));
  return {
    bridge,
    selectedCalendarId: s.selectedCalendarId,
    autoCalendarSync: s.autoCalendarSync,
    eveningWindowEnabled: s.eveningWindowEnabled,
    backgroundSyncEnabled: s.backgroundSyncEnabled,
    lastCalendarSyncResult: s.lastCalendarSyncResult,
    onSelectCalendar: set("selectedCalendarId"),
    onToggleAutoCalSync: set("autoCalendarSync"),
    onToggleEveningWindow: set("eveningWindowEnabled"),
    onToggleBackgroundSync: (val) => {
      void bridge.configureBackgroundSync(val);
      upd((p) => ({ ...p, backgroundSyncEnabled: val }));
    },
    onSyncCalendarNow: c.handleSyncCalendarNow,
    onSendTestPush: async () => {
      const a =
        s.actions.find((x) => !s.checkedActionIds.includes(x.id)) ??
        s.actions[0];
      await bridge.postPackNotification({
        id: "test-pack",
        title: "🎒 Husk til i morgen",
        body: a
          ? `${a.title}${a.child ? ` (${a.child})` : ""}`
          : "Husk idrætstøj i tasken til i morgen",
        actionId: "test-pack",
      });
    },
  };
}
