import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { isIosBridge, type TaskeroBridge } from "./bridge/native-bridge.ts";
import type { AppUpdateState, AppUpdateStatus } from "./types.ts";

export const OTA_CHECK_INTERVAL_MS = 5 * 60 * 1000;
const OTA_LAST_CHECK_STORAGE_KEY = "taskero-ota-last-check-v1";
export const OTA_MODAL_SEEN_STORAGE_KEY = "taskero-ota-modal-seen-v1";

const VALID_STATES = new Set<AppUpdateState>([
  "idle",
  "checking",
  "up_to_date",
  "available",
  "browser_opened",
  "downloading",
  "verifying",
  "ready_to_install",
  "needs_install_permission",
  "installing",
  "error",
]);

export interface AppUpdateController {
  isAndroid: boolean;
  isIos: boolean;
  status: AppUpdateStatus | null;
  busy: boolean;
  bannerDismissed: boolean;
  modalOpen: boolean;
  checkNow: () => Promise<void>;
  downloadAndInstall: () => Promise<void>;
  installDownloaded: () => Promise<void>;
  dismissBanner: () => void;
  dismissModal: () => void;
}

/** Parse a `taskero:native-event` payload into an `AppUpdateStatus`, or null if unrelated. */
export function parseAppUpdateEvent(
  detail: Record<string, unknown>,
): AppUpdateStatus | null {
  if (detail.type !== "ota_update_progress") return null;
  const rawState =
    typeof detail.state === "string"
      ? (detail.state as AppUpdateState)
      : "idle";
  return {
    state: VALID_STATES.has(rawState) ? rawState : "idle",
    currentVersionCode: Number(detail.currentVersionCode ?? 0),
    currentVersionName:
      typeof detail.currentVersionName === "string"
        ? detail.currentVersionName
        : "0.0.0",
    availableVersionCode:
      typeof detail.availableVersionCode === "number"
        ? detail.availableVersionCode
        : null,
    availableVersionName:
      typeof detail.availableVersionName === "string"
        ? detail.availableVersionName
        : null,
    sizeBytes: Number(detail.sizeBytes ?? 0),
    bytesDownloaded: Number(detail.bytesDownloaded ?? 0),
    percent: Number(detail.percent ?? 0),
    uploadedAt:
      typeof detail.uploadedAt === "string" ? detail.uploadedAt : null,
    canInstallPackages: Boolean(detail.canInstallPackages),
    hasDownloadedApk: Boolean(detail.hasDownloadedApk),
    ...(typeof detail.otaEnabled === "boolean"
      ? { otaEnabled: detail.otaEnabled }
      : {}),
    error: typeof detail.error === "string" ? detail.error : null,
  };
}

/** Return true when an automatic OTA metadata check is due (5-minute throttle). */
export function shouldAutoCheckUpdate(
  lastCheckMs: number,
  nowMs = Date.now(),
): boolean {
  if (!Number.isFinite(lastCheckMs) || lastCheckMs <= 0) return true;
  return nowMs - lastCheckMs >= OTA_CHECK_INTERVAL_MS;
}

/** Return true when a native OTA event should un-dismiss the in-app update banner. */
export function shouldResetOtaBannerDismissed(
  parsed: AppUpdateStatus,
  fromNotification: boolean,
  lastSeenAvailCode: number | null,
): boolean {
  if (fromNotification) return true;
  return (
    parsed.availableVersionCode != null &&
    parsed.availableVersionCode !== lastSeenAvailCode
  );
}

/** Format APK byte size into Danish MB label (e.g. `49,6 MB`). */
export function formatApkMb(sizeBytes: number): string {
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) return "0,0 MB";
  return `${(sizeBytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function readStoredInt(key: string): number {
  try {
    if (typeof localStorage === "undefined") return 0;
    const parsed = Number.parseInt(localStorage.getItem(key) ?? "0", 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function writeStoredInt(key: string, value: number): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, String(Math.floor(value)));
  } catch {
    // Ignore storage errors in restricted webviews
  }
}

/** Read the highest `availableVersionCode` whose OTA pop-up modal was already dismissed or acted upon. */
export function readLastSeenModalCode(): number {
  return readStoredInt(OTA_MODAL_SEEN_STORAGE_KEY);
}

/** Persist the highest `availableVersionCode` whose OTA pop-up modal was dismissed or acted upon. */
export function writeLastSeenModalCode(versionCode: number): void {
  if (!Number.isFinite(versionCode) || versionCode <= 0) return;
  const next = Math.max(readLastSeenModalCode(), Math.floor(versionCode));
  writeStoredInt(OTA_MODAL_SEEN_STORAGE_KEY, next);
}

/** Return true when a newer Android OTA build should open the one-shot pop-up modal. */
export function shouldOpenOtaModal(
  status: AppUpdateStatus | null,
  fromNotification = false,
  lastSeenModalCode = readLastSeenModalCode(),
): boolean {
  if (status?.state !== "available") return false;
  if (status.availableVersionCode == null) return false;
  if (status.availableVersionCode <= status.currentVersionCode) return false;
  if (fromNotification) return true;
  return status.availableVersionCode > lastSeenModalCode;
}

/** Manage in-app Android OTA update checks, downloads, and install prompts. */
export function useAppUpdate(
  bridge: TaskeroBridge,
  isEntitled: boolean,
  hasToken: boolean,
): AppUpdateController {
  const isAndroid = bridge.isAndroid();
  const isIos = isIosBridge(bridge);
  const [status, setStatus] = useState<AppUpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const statusRef = useRef<AppUpdateStatus | null>(null);
  statusRef.current = status;
  const silentInFlightRef = useRef(false);
  const didInitialColdCheckRef = useRef(false);
  const notifPendingRef = useRef(false);
  const statusEpochRef = useRef(0);
  const lastSeenAvailCodeRef = useRef<number | null>(null);

  const syncModalState = useCallback(
    (next: AppUpdateStatus, fromNotification = false) => {
      if (next.otaEnabled === false) {
        setModalOpen(false);
        return;
      }
      if (
        shouldOpenOtaModal(next, fromNotification) ||
        (fromNotification &&
          next.state === "browser_opened" &&
          next.availableVersionCode != null)
      ) {
        setModalOpen(true);
      } else if (next.state === "up_to_date") {
        setModalOpen(false);
      }
    },
    [],
  );

  const applyCheckResult = useCallback(
    (res: AppUpdateStatus) => {
      statusEpochRef.current += 1;
      setStatus(res);
      if (
        res.availableVersionCode != null &&
        res.availableVersionCode !== lastSeenAvailCodeRef.current
      ) {
        lastSeenAvailCodeRef.current = res.availableVersionCode;
        setBannerDismissed(false);
      }
      syncModalState(res);
    },
    [syncModalState],
  );

  const runSilentCheck = useCallback(
    async (force = false) => {
      if (
        !isAndroid ||
        !isEntitled ||
        !hasToken ||
        silentInFlightRef.current ||
        statusRef.current?.otaEnabled === false
      ) {
        return;
      }
      const nowMs = Date.now();
      if (
        !force &&
        !shouldAutoCheckUpdate(readStoredInt(OTA_LAST_CHECK_STORAGE_KEY), nowMs)
      ) {
        return;
      }
      const curState = statusRef.current?.state;
      if (curState === "downloading" || curState === "verifying") return;

      silentInFlightRef.current = true;
      try {
        if (statusRef.current == null) {
          const initialStatus = await bridge
            .getAppUpdateStatus()
            .catch(() => null);
          if (initialStatus?.otaEnabled === false) {
            setStatus(initialStatus);
            return;
          }
        }
        const res = await bridge.checkAppUpdate();
        if (res.otaEnabled === false) {
          setStatus(res);
          return;
        }
        if (res.state !== "error") {
          writeStoredInt(OTA_LAST_CHECK_STORAGE_KEY, Date.now());
          applyCheckResult(res);
        }
      } catch {
        // Suppress transient errors on background/auto update check
      } finally {
        silentInFlightRef.current = false;
      }
    },
    [applyCheckResult, bridge, hasToken, isAndroid, isEntitled],
  );

  useEffect(() => {
    if (!isAndroid) return;
    let active = true;
    const syncStatusSnapshot = (res: AppUpdateStatus, snapEpoch: number) => {
      if (!active || statusEpochRef.current !== snapEpoch) return;
      setStatus(res);
      if (res.availableVersionCode != null) {
        if (
          lastSeenAvailCodeRef.current !== null &&
          res.availableVersionCode !== lastSeenAvailCodeRef.current
        ) {
          setBannerDismissed(false);
        }
        lastSeenAvailCodeRef.current = res.availableVersionCode;
      }
      syncModalState(res);
    };
    const mountEpoch = statusEpochRef.current;
    void bridge
      .getAppUpdateStatus()
      .then((res) => syncStatusSnapshot(res, mountEpoch))
      .catch(() => undefined);

    const onNative = (evt: Event) => {
      const detail = (evt as CustomEvent<Record<string, unknown>>).detail;
      if (!detail || !active) return;
      const parsed = parseAppUpdateEvent(detail);
      if (!parsed) return;
      statusEpochRef.current += 1;
      setStatus(parsed);
      const fromNotification = detail.fromNotification === true;
      if (fromNotification) notifPendingRef.current = true;
      if (parsed.state === "available" || parsed.state === "up_to_date") {
        writeStoredInt(OTA_LAST_CHECK_STORAGE_KEY, Date.now());
      }
      if (
        shouldResetOtaBannerDismissed(
          parsed,
          fromNotification,
          lastSeenAvailCodeRef.current,
        )
      ) {
        setBannerDismissed(false);
      }
      if (parsed.availableVersionCode != null) {
        lastSeenAvailCodeRef.current = parsed.availableVersionCode;
      }
      const openFromNotif = fromNotification || notifPendingRef.current;
      if (parsed.state !== "checking") notifPendingRef.current = false;
      syncModalState(parsed, openFromNotif);
    };
    const onVisibility = () => {
      if (document.visibilityState !== "visible") return;
      const visEpoch = statusEpochRef.current;
      void bridge
        .getAppUpdateStatus()
        .then((res) => syncStatusSnapshot(res, visEpoch))
        .catch(() => undefined);
      void runSilentCheck();
    };

    window.addEventListener("taskero:native-event", onNative);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      window.removeEventListener("taskero:native-event", onNative);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [bridge, isAndroid, runSilentCheck, syncModalState]);

  useEffect(() => {
    if (!isAndroid || !isEntitled || !hasToken) return;
    const isColdStart = !didInitialColdCheckRef.current;
    if (isColdStart) didInitialColdCheckRef.current = true;
    void runSilentCheck(isColdStart);
  }, [hasToken, isAndroid, isEntitled, runSilentCheck]);

  const checkNow = useCallback(async () => {
    if (!isAndroid) return;
    setBusy(true);
    try {
      const res = await bridge.checkAppUpdate();
      if (res.state !== "error") {
        writeStoredInt(OTA_LAST_CHECK_STORAGE_KEY, Date.now());
      }
      applyCheckResult(res);
      if (res.state === "available") setBannerDismissed(false);
    } finally {
      setBusy(false);
    }
  }, [applyCheckResult, bridge, isAndroid]);

  const downloadAndInstall = useCallback(async () => {
    if (!isAndroid) return;
    const beforeCode = statusRef.current?.availableVersionCode;
    if (beforeCode != null) writeLastSeenModalCode(beforeCode);
    setModalOpen(false);
    setBusy(true);
    try {
      const res = await bridge.downloadAndInstallAppUpdate();
      statusEpochRef.current += 1;
      if (res.availableVersionCode != null) {
        writeLastSeenModalCode(res.availableVersionCode);
      }
      setStatus(res);
    } finally {
      setBusy(false);
    }
  }, [bridge, isAndroid]);

  const installDownloaded = useCallback(async () => {
    if (!isAndroid) return;
    setBusy(true);
    try {
      const res = await bridge.installDownloadedAppUpdate();
      statusEpochRef.current += 1;
      setStatus(res);
    } finally {
      setBusy(false);
    }
  }, [bridge, isAndroid]);

  const dismissModal = useCallback(() => {
    const availCode = statusRef.current?.availableVersionCode;
    if (availCode != null) writeLastSeenModalCode(availCode);
    setModalOpen(false);
  }, []);

  return {
    isAndroid,
    isIos,
    status,
    busy,
    bannerDismissed,
    modalOpen,
    checkNow,
    downloadAndInstall,
    installDownloaded,
    dismissBanner: () => setBannerDismissed(true),
    dismissModal,
  };
}
