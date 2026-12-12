import { useCallback, useEffect, useState } from "preact/hooks";
import type {
  WebBundleUpdateState,
  WebBundleUpdateStatus,
} from "./bridge/bridge-types.ts";
import {
  type WebBundleBridge,
  webBundleBridge,
} from "./bridge/web-bundle-bridge.ts";

export const WEB_BUNDLE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const LAST_CHECK_KEY = "taskero-web-bundle-last-check-v1";

const VALID_STATES = new Set<WebBundleUpdateState>([
  "idle",
  "checking",
  "downloading",
  "ready_to_reload",
  "up_to_date",
  "error",
]);

export interface WebBundleUpdateController {
  status: WebBundleUpdateStatus | null;
  readyToReload: boolean;
  busy: boolean;
  dismissed: boolean;
  checkNow: () => Promise<void>;
  applyNow: () => Promise<void>;
  dismiss: () => void;
}

/** Parse a `taskero:native-event` detail into a `WebBundleUpdateStatus`, or null if unrelated. */
export function parseWebBundleEvent(
  detail: Record<string, unknown>,
): WebBundleUpdateStatus | null {
  if (detail.type !== "web_bundle_update") return null;
  const rawState =
    typeof detail.state === "string"
      ? (detail.state as WebBundleUpdateState)
      : "idle";
  return {
    otaEnabled: detail.otaEnabled === true,
    state: VALID_STATES.has(rawState) ? rawState : "idle",
    nativeVersionCode: Number(detail.nativeVersionCode ?? 0),
    nativeVersionName:
      typeof detail.nativeVersionName === "string"
        ? detail.nativeVersionName
        : "0.0.0",
    activeBundleVersion: Number(detail.activeBundleVersion ?? 0),
    activeBundleLabel:
      typeof detail.activeBundleLabel === "string"
        ? detail.activeBundleLabel
        : null,
    pendingBundleVersion: Number(detail.pendingBundleVersion ?? 0),
    pendingBundleLabel:
      typeof detail.pendingBundleLabel === "string"
        ? detail.pendingBundleLabel
        : null,
    sizeBytes: Number(detail.sizeBytes ?? 0),
    notes: typeof detail.notes === "string" ? detail.notes : null,
    error: typeof detail.error === "string" ? detail.error : null,
  };
}

/** Format compact Danish size label for small web bundles (e.g. `270 KB` or `1,2 MB`). */
export function formatWebBundleSize(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "0 KB";
  if (sizeBytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(sizeBytes / 1024))} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

/** Return true when an automatic silent web-bundle check is due. */
export function shouldAutoCheckWebBundle(
  lastCheckMs: number,
  nowMs = Date.now(),
): boolean {
  if (!Number.isFinite(lastCheckMs) || lastCheckMs <= 0) return true;
  return nowMs - lastCheckMs >= WEB_BUNDLE_CHECK_INTERVAL_MS;
}

interface SharedStoreState {
  status: WebBundleUpdateStatus | null;
  busy: boolean;
  dismissedVersion: number;
}

let sharedState: SharedStoreState = {
  status: null,
  busy: false,
  dismissedVersion: 0,
};
const listeners = new Set<() => void>();

function setSharedState(patch: Partial<SharedStoreState>): void {
  sharedState = { ...sharedState, ...patch };
  for (const l of listeners) l();
}

export function resetWebBundleStoreForTests(): void {
  sharedState = { status: null, busy: false, dismissedVersion: 0 };
}

/** Imperative trigger so Settings card buttons can also check for web bundles without hooks. */
export async function triggerWebBundleCheckNow(
  bridge: WebBundleBridge = webBundleBridge,
): Promise<void> {
  if (!bridge.isAndroid()) return;
  setSharedState({ busy: true });
  try {
    writeLastCheckMs(Date.now());
    const next = await bridge.checkWebBundleUpdate();
    setSharedState({ status: next, busy: false });
  } catch {
    setSharedState({ busy: false });
  }
}

function readLastCheckMs(): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const n = Number.parseInt(localStorage.getItem(LAST_CHECK_KEY) ?? "0", 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeLastCheckMs(ms: number): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(LAST_CHECK_KEY, String(Math.floor(ms)));
  } catch {
    // ignore restricted storage
  }
}

export function useWebBundleUpdate(
  enabled: boolean,
  bridge: WebBundleBridge = webBundleBridge,
): WebBundleUpdateController {
  const [, setTick] = useState(0);

  useEffect(() => {
    const onChange = () => setTick((t) => t + 1);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  const checkNow = useCallback(async () => {
    if (!enabled || !bridge.isAndroid()) return;
    setSharedState({ busy: true });
    try {
      writeLastCheckMs(Date.now());
      const next = await bridge.checkWebBundleUpdate();
      setSharedState({ status: next, busy: false });
    } catch {
      setSharedState({ busy: false });
    }
  }, [enabled, bridge]);

  const applyNow = useCallback(async () => {
    if (!bridge.isAndroid()) return;
    setSharedState({ busy: true });
    try {
      await bridge.reloadWebApp();
    } finally {
      setSharedState({ busy: false });
    }
  }, [bridge]);

  const dismiss = useCallback(() => {
    const pv = sharedState.status?.pendingBundleVersion ?? 0;
    if (pv > 0) setSharedState({ dismissedVersion: pv });
  }, []);

  useEffect(() => {
    if (!enabled || !bridge.isAndroid()) return;
    let cancelled = false;
    void bridge.getWebBundleStatus().then((st) => {
      if (cancelled) return;
      setSharedState({ status: st });
      if (st.otaEnabled && shouldAutoCheckWebBundle(readLastCheckMs())) {
        setTimeout(() => {
          if (!cancelled) void checkNow();
        }, 2500);
      }
    });

    const onNativeEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<Record<string, unknown>>).detail;
      if (!detail || typeof detail !== "object") return;
      const parsed = parseWebBundleEvent(detail);
      if (parsed) setSharedState({ status: parsed });
    };
    const onVisibility = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        sharedState.status?.otaEnabled !== false &&
        shouldAutoCheckWebBundle(readLastCheckMs())
      ) {
        void checkNow();
      }
    };

    if (typeof window !== "undefined") {
      window.addEventListener("taskero:native-event", onNativeEvent);
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibility);
    }
    return () => {
      cancelled = true;
      if (typeof window !== "undefined") {
        window.removeEventListener("taskero:native-event", onNativeEvent);
      }
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisibility);
      }
    };
  }, [enabled, bridge, checkNow]);

  const status = sharedState.status;
  const readyToReload = Boolean(
    enabled &&
      status?.otaEnabled &&
      status.state === "ready_to_reload" &&
      status.pendingBundleVersion > 0,
  );
  const dismissed =
    readyToReload &&
    status !== null &&
    sharedState.dismissedVersion === status.pendingBundleVersion;

  return {
    status,
    readyToReload,
    busy: sharedState.busy,
    dismissed,
    checkNow,
    applyNow,
    dismiss,
  };
}
