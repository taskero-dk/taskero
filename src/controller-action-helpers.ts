import {
  type ExtractedAction,
  shouldFlipToTomorrow,
} from "skole-parser";
import {
  getCopenhagenClockParts,
  isChildCheckedOut,
} from "./aula/circadian-rhythm.ts";
import { buildDemoState } from "./aula/demo-fixtures.ts";
import type { LocalSearchHit } from "./aula/local-search.ts";
import {
  resolveActionSource,
  type SourceMessageView,
} from "./aula/source-message-lookup.ts";
import {
  applyUiThemePreference,
  buildCalendarEventsFromState,
  savePersistedState,
  syncWidgetAndNotifications,
} from "./aula/sync-engine.ts";
import { clearInMemoryNativeState } from "./aula/sync-state-persistence.ts";
import { clearAnonDeviceId } from "./auth/anon-device-id.ts";
import { clearAulaBindState } from "./auth/aula-bind-client.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import { mapHoldsportToPhoneCalendarUpserts } from "./holdsport/holdsport-mapper.ts";
import { clearHoldsportLocalState } from "./holdsport/holdsport-sync.ts";
import type { HoldsportState } from "./holdsport/holdsport-types.ts";
import { clearManualRemindersStorage } from "./manual/manual-reminders-storage.ts";
import type { ChildPresence, TaskeroAppState } from "./types.ts";

/** Aligns TopHeader day-flip with circadian-rhythm.ts (`every(isChildCheckedOut)` + pre-dawn immunity). */
export function resolveTopHeaderDayFlip(params: {
  presence: readonly ChildPresence[];
  eveningWindowEnabled: boolean;
  now?: Date | string | number;
}) {
  const { minutesOfDay } = getCopenhagenClockParts(params.now);
  const allCheckedOut =
    params.presence.length > 0 &&
    params.presence.every(isChildCheckedOut) &&
    minutesOfDay >= 330;
  return shouldFlipToTomorrow({
    presenceState: allCheckedOut ? "hentet" : "til_stede",
    isEveningWindow: params.eveningWindowEnabled && minutesOfDay >= 960,
  });
}

const EMPTY_WIDGET_PAYLOAD = {
  headline: "Taskero · Forbered i morgen",
  subline: "Skoletaske + Ro",
  presenceLine: "Åbn appen for Aula-synk",
  pendingCount: 0,
  items: [] as Array<{ id: string; label: string; done: boolean }>,
};

export async function performAulaLogoutReset(params: {
  bridge: TaskeroBridge;
  todayIso: string;
  clearOverlap?: () => void;
  setNeedsReauth: (v: boolean) => void;
  setLoginSuccessNotice: (v: string | null) => void;
  setBannerError: (v: string | null) => void;
  applyState: (
    next: TaskeroAppState | ((prev: TaskeroAppState) => TaskeroAppState),
  ) => void;
}): Promise<void> {
  await params.bridge.logoutAulaAndWipeSession();
  await params.bridge.clearAttachmentCache?.().catch(() => undefined);
  await params.bridge
    .updateHomeWidget(EMPTY_WIDGET_PAYLOAD)
    .catch(() => undefined);
  clearAulaBindState();
  params.clearOverlap?.();
  params.setNeedsReauth(false);
  params.setLoginSuccessNotice(null);
  params.setBannerError(null);
  params.applyState((prev) => {
    const demo: TaskeroAppState = {
      ...buildDemoState(params.todayIso),
      noiseProfile: prev.noiseProfile,
    };
    savePersistedState(demo);
    return demo;
  });
}

export async function performWipeAllReset(params: {
  bridge: TaskeroBridge;
  todayIso: string;
  logoutAccount: () => Promise<void>;
  clearOverlap?: () => void;
  setNeedsReauth: (v: boolean) => void;
  setLoginSuccessNotice: (v: string | null) => void;
  applyState: (next: TaskeroAppState) => void;
}): Promise<void> {
  await params.bridge.logoutAulaAndWipeSession();
  await params.bridge.holdsportClearCredentials?.().catch(() => undefined);
  clearHoldsportLocalState();
  await params.bridge.clearAttachmentCache?.().catch(() => undefined);
  await params.bridge
    .updateHomeWidget(EMPTY_WIDGET_PAYLOAD)
    .catch(() => undefined);
  clearInMemoryNativeState();
  clearAulaBindState();
  clearAnonDeviceId();
  clearManualRemindersStorage();
  params.clearOverlap?.();
  await params.logoutAccount();
  if (typeof localStorage !== "undefined") localStorage.clear();
  params.setNeedsReauth(false);
  params.setLoginSuccessNotice(null);
  params.applyState(buildDemoState(params.todayIso));
}

export function createSessionResetHandlers(deps: {
  bridge: TaskeroBridge;
  todayIso: string;
  logoutAccount: () => Promise<void>;
  clearOverlap?: () => void;
  setNeedsReauth: (v: boolean) => void;
  setLoginSuccessNotice: (msg: string | null) => void;
  setBannerError: (msg: string | null) => void;
  applyState: (
    next: TaskeroAppState | ((prev: TaskeroAppState) => TaskeroAppState),
  ) => void;
}) {
  return {
    handleLogout: () => performAulaLogoutReset(deps),
    handleWipeAll: () => performWipeAllReset(deps),
  };
}

export async function performSyncCalendarNow(params: {
  bridge: TaskeroBridge;
  state: TaskeroAppState;
  holdsportState?: HoldsportState | null;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
}): Promise<void> {
  if (!params.state.selectedCalendarId) return;
  const events = [
    ...buildCalendarEventsFromState(params.state),
    ...mapHoldsportToPhoneCalendarUpserts(params.holdsportState),
  ];
  const res = await params.bridge.syncActionsToCalendar({
    calendarId: params.state.selectedCalendarId,
    events,
  });
  params.updateState((prev) => ({
    ...prev,
    lastCalendarSyncResult: res.ok
      ? `Synkroniseret ${res.upserted} aftaler ✓`
      : (res.error ?? "Kalenderfejl"),
  }));
}

export function toggleCheckedActionAndSync(params: {
  id: string;
  bridge: TaskeroBridge;
  todayIso: string;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
}): void {
  params.updateState((prev) => {
    const checkedActionIds = prev.checkedActionIds.includes(params.id)
      ? prev.checkedActionIds.filter((x) => x !== params.id)
      : [...prev.checkedActionIds, params.id];
    const next = { ...prev, checkedActionIds };
    void syncWidgetAndNotifications(
      next,
      params.bridge,
      params.todayIso,
      false,
    );
    return next;
  });
}

export async function consumeAndMergeNativeCheckedIds(
  bridge: TaskeroBridge,
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void,
): Promise<void> {
  const rawIds = await bridge.consumeNativeCheckedIds();
  const ids = rawIds.filter((id) => id !== "test-pack");
  if (ids.length === 0) return;
  updateState((prev) => ({
    ...prev,
    checkedActionIds: [...new Set([...prev.checkedActionIds, ...ids])],
  }));
}

export async function copyMobilePayBox(
  box: string,
  setCopiedBox: (val: string | null) => void,
  onCopyError?: (msg: string) => void,
): Promise<boolean> {
  if (
    typeof navigator === "undefined" ||
    !navigator.clipboard ||
    typeof navigator.clipboard.writeText !== "function"
  ) {
    setCopiedBox(null);
    onCopyError?.(`Kunne ikke kopiere MobilePay-nummer (${box}) automatisk.`);
    return false;
  }
  try {
    await navigator.clipboard.writeText(box);
    setCopiedBox(box);
    setTimeout(() => setCopiedBox(null), 2000);
    return true;
  } catch {
    setCopiedBox(null);
    onCopyError?.(`Kunne ikke kopiere MobilePay-nummer (${box}) automatisk.`);
    return false;
  }
}

export function toggleUiThemeWithBridge(
  isDark: boolean,
  setIsDark: (v: boolean) => void,
  bridge: TaskeroBridge,
): void {
  const next = !isDark;
  setIsDark(next);
  applyUiThemePreference(next);
  void bridge.setSystemBarTheme(next);
}

export async function sendTestPackNotification(
  bridge: TaskeroBridge,
  state: Pick<TaskeroAppState, "actions" | "checkedActionIds">,
): Promise<void> {
  const sample =
    state.actions.find((x) => !state.checkedActionIds.includes(x.id)) ??
    state.actions[0];
  await bridge.postPackNotification({
    id: "test-pack",
    title: "🎒 Test-notifikation fra Taskero",
    body: sample
      ? `Eksempel: ${sample.title}${sample.child ? ` (${sample.child})` : ""}`
      : "Husk idrætstøj i tasken til i morgen (eksempel)",
    actionId: "test-pack",
  });
}

export function openChannelSourceFromArgs(params: {
  first: LocalSearchHit | ExtractedAction;
  second?: SourceMessageView | string | null;
  state: TaskeroAppState;
  selectedChild: string;
  openActionSource: (action: ExtractedAction) => void;
  openDirectSource?: (source: SourceMessageView) => void;
  setFallbackDirectSource: (source: SourceMessageView | null) => void;
}): void {
  const { first, second } = params;
  const openDirect = (src: SourceMessageView) => {
    if (params.openDirectSource) params.openDirectSource(src);
    else params.setFallbackDirectSource(src);
  };
  if (second && typeof second === "object" && "sourceKey" in second) {
    openDirect(second);
    return;
  }
  if ("kind" in first && "score" in first) {
    if (first.action) params.openActionSource(first.action);
    return;
  }
  const action = first as ExtractedAction;
  if (typeof second === "string" && second.trim()) {
    const resolved = resolveActionSource(
      params.state,
      action,
      params.selectedChild,
    );
    if (resolved) {
      openDirect({
        ...resolved,
        focusQuote: resolved.focusQuote ?? second.trim(),
        aulaTarget: resolved.aulaTarget
          ? { ...resolved.aulaTarget, highlightQuery: second.trim() }
          : null,
      });
      return;
    }
  }
  params.openActionSource(action);
}

export function buildSourceOverlayHandlers<TTarget>(params: {
  stateRef: { current: TaskeroAppState };
  selectedChild: string;
  sm: {
    sourceView: SourceMessageView | null;
    closeSourceView: () => void;
    jumpToAula: (target: TTarget) => void;
    openActionSource: (action: ExtractedAction) => void;
    openDirectSource?: (source: SourceMessageView) => void;
  };
  directSourceView: SourceMessageView | null;
  setDirectSourceView: (source: SourceMessageView | null) => void;
}) {
  return {
    sourceView: params.directSourceView ?? params.sm.sourceView,
    closeSourceView: () => {
      params.setDirectSourceView(null);
      params.sm.closeSourceView();
    },
    jumpToAula: (target: TTarget) => {
      params.setDirectSourceView(null);
      params.sm.jumpToAula(target);
    },
    openChannelSource: (
      first: LocalSearchHit | ExtractedAction,
      second?: SourceMessageView | string | null,
    ) =>
      openChannelSourceFromArgs({
        first,
        second,
        state: params.stateRef.current,
        selectedChild: params.selectedChild,
        openActionSource: params.sm.openActionSource,
        openDirectSource: params.sm.openDirectSource,
        setFallbackDirectSource: params.setDirectSourceView,
      }),
  };
}
