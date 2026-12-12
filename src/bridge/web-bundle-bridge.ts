import { APP_VERSION, APP_VERSION_CODE } from "../auth/beta-feedback-api.ts";
import type { WebBundleUpdateStatus } from "./bridge-types.ts";
import { invokeNative } from "./native-bridge.ts";

export interface WebBundleBridge {
  isAndroid(): boolean;
  getWebBundleStatus(): Promise<WebBundleUpdateStatus>;
  checkWebBundleUpdate(baseUrl?: string): Promise<WebBundleUpdateStatus>;
  confirmWebBundleBoot(): Promise<boolean>;
  reloadWebApp(): Promise<boolean>;
}

function isAndroidNative(): boolean {
  if (typeof window === "undefined") return false;
  if (
    window.TaskeroNative?.platform === "ios" ||
    window.webkit?.messageHandlers?.TaskeroNative
  ) {
    return false;
  }
  return Boolean(window.TaskeroNative?.callAsync);
}

export function createIdleWebBundleStatus(
  otaEnabled = false,
): WebBundleUpdateStatus {
  return {
    otaEnabled,
    state: "idle",
    nativeVersionCode: APP_VERSION_CODE,
    nativeVersionName: APP_VERSION,
    activeBundleVersion: 0,
    activeBundleLabel: null,
    pendingBundleVersion: 0,
    pendingBundleLabel: null,
    sizeBytes: 0,
    notes: null,
    error: null,
  };
}

export const webBundleBridge: WebBundleBridge = {
  isAndroid: isAndroidNative,
  getWebBundleStatus: async () => {
    if (!isAndroidNative()) return createIdleWebBundleStatus(false);
    try {
      return await invokeNative<WebBundleUpdateStatus>(
        "getWebBundleStatus",
        {},
      );
    } catch {
      return createIdleWebBundleStatus(false);
    }
  },
  checkWebBundleUpdate: async (baseUrl?: string) => {
    if (!isAndroidNative()) return createIdleWebBundleStatus(false);
    try {
      return await invokeNative<WebBundleUpdateStatus>(
        "checkWebBundleUpdate",
        baseUrl ? { baseUrl } : {},
      );
    } catch {
      return createIdleWebBundleStatus(false);
    }
  },
  confirmWebBundleBoot: async () => {
    if (!isAndroidNative()) return false;
    try {
      return (await invokeNative<unknown>("confirmWebBundleBoot", {})) === true;
    } catch {
      return false;
    }
  },
  reloadWebApp: async () => {
    if (!isAndroidNative()) return false;
    try {
      return (await invokeNative<unknown>("reloadWebApp", {})) === true;
    } catch {
      return false;
    }
  },
};
