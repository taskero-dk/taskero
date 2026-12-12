import {
  EMPTY_HOLDSPORT_STATE,
  type HoldsportState,
} from "./holdsport-types.ts";

export const HOLDSPORT_STORAGE_KEY = "taskero_holdsport_state_v1";

/** Ensures persisted state NEVER retains payment URLs or accidental credential fields. */
export function sanitizeHoldsportStateForStorage(
  state: HoldsportState,
): HoldsportState {
  return {
    mode: state.mode,
    connected: Boolean(state.connected),
    includeAdultProfile: Boolean(state.includeAdultProfile),
    syncToPhoneCalendar: Boolean(state.syncToPhoneCalendar),
    lastSyncAt: state.lastSyncAt,
    lastError: state.lastError,
    retryAfterUntilMs: state.retryAfterUntilMs,
    profiles: state.profiles,
    activities: state.activities.map((a) => ({
      ...a,
      actions: a.actions.map((btn) => ({
        ...btn,
        path: btn.isPayment ? "" : btn.path,
      })),
    })),
    notes: state.notes,
    etags: state.etags,
  };
}

export function loadHoldsportState(): HoldsportState {
  if (typeof localStorage === "undefined") return EMPTY_HOLDSPORT_STATE;
  try {
    const raw = localStorage.getItem(HOLDSPORT_STORAGE_KEY);
    if (!raw) return EMPTY_HOLDSPORT_STATE;
    const parsed = JSON.parse(raw) as Partial<HoldsportState>;
    if (!parsed || typeof parsed !== "object") return EMPTY_HOLDSPORT_STATE;
    const mode =
      parsed.mode === "demo" || parsed.mode === "live" ? parsed.mode : "off";
    return sanitizeHoldsportStateForStorage({
      ...EMPTY_HOLDSPORT_STATE,
      ...parsed,
      mode,
      profiles: Array.isArray(parsed.profiles) ? parsed.profiles : [],
      activities: Array.isArray(parsed.activities) ? parsed.activities : [],
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
      etags:
        parsed.etags && typeof parsed.etags === "object" ? parsed.etags : {},
    });
  } catch {
    return EMPTY_HOLDSPORT_STATE;
  }
}

export function saveHoldsportState(state: HoldsportState): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(
      HOLDSPORT_STORAGE_KEY,
      JSON.stringify(sanitizeHoldsportStateForStorage(state)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearHoldsportLocalState(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(HOLDSPORT_STORAGE_KEY);
  } catch {
    // Best effort
  }
}
