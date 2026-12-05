import { type MutableRef, useEffect } from "preact/hooks";
import { fetchLocalModelCatalog } from "../auth/model-manifest-api.ts";
import {
  type DeviceLlmRuntimeInfo,
  type OnnxGateStatus,
  parseLlmRuntimeStatusEvent,
  type TaskeroBridge,
} from "../bridge/native-bridge.ts";
import type {
  DeviceInfo,
  GemmaModelStatus,
  GemmaTransferState,
  LocalModelSpec,
} from "../types.ts";
import { parseModelProgressEvent } from "./ModelCatalogPicker.tsx";

const ANDROID_SDK_VERSIONS: Record<number, string> = {
  29: "Android 10",
  30: "Android 11",
  31: "Android 12",
  32: "Android 12L",
  33: "Android 13",
  34: "Android 14",
  35: "Android 15",
  36: "Android 16",
};

/** Translates Android API/SDK numbers into user-friendly Android OS names. */
export function formatAndroidVersionLabel(sdkInt: number): string {
  if (!sdkInt || sdkInt <= 0) return "Web";
  return ANDROID_SDK_VERSIONS[sdkInt] ?? `Android (API ${sdkInt})`;
}

/** Subscribes to native Gemma transfer/LLM runtime events on Android. */
export function useLocalGemmaEvents(params: {
  bridge: TaskeroBridge;
  isIos: boolean;
  onDeviceInfoChange: (info: DeviceInfo) => void;
  setCatalog: (list: LocalModelSpec[]) => void;
  setOnnxStatus: (status: OnnxGateStatus | null) => void;
  setModelStatus: (status: GemmaModelStatus | null) => void;
  setLlmInfo: (info: DeviceLlmRuntimeInfo | null) => void;
  setSelectedModelId: (id: string) => void;
  setInitMsg: (msg: string | null) => void;
  setStatusMsg: (msg: string | null) => void;
  setNeedsWifiConfirm: (v: boolean) => void;
  prevStateRef: MutableRef<GemmaTransferState | null>;
  prevModelIdRef: MutableRef<string | null>;
  userSelectedRef: MutableRef<boolean>;
}) {
  const { bridge, isIos, onDeviceInfoChange } = params;
  useEffect(() => {
    if (isIos) return;
    const syncLlm = () =>
      void bridge
        .getDeviceAndLlmInfo()
        .then(params.setLlmInfo)
        .catch(() => null);
    void fetchLocalModelCatalog(bridge).then(params.setCatalog);
    void bridge
      .getOnnxGateStatus?.()
      .then(params.setOnnxStatus)
      .catch(() => null);
    void bridge.getGemmaModelStatus().then((status) => {
      params.prevStateRef.current = status.state;
      params.prevModelIdRef.current = status.modelId ?? null;
      params.setModelStatus(status);
      if (status.modelId && !params.userSelectedRef.current) {
        params.setSelectedModelId(status.modelId);
      }
    });
    syncLlm();
    const onNative = (evt: Event) => {
      const detail = (evt as CustomEvent<Record<string, unknown>>).detail;
      if (!detail) return;
      const llmStatus = parseLlmRuntimeStatusEvent(detail);
      if (llmStatus) {
        params.setInitMsg(
          llmStatus.phase === "initializing" ? llmStatus.message : null,
        );
        if (llmStatus.phase === "error" || llmStatus.phase === "ready") {
          syncLlm();
        }
        return;
      }
      const next = parseModelProgressEvent(detail);
      if (!next) return;
      const prev = params.prevStateRef.current;
      const prevModelId = params.prevModelIdRef.current;
      params.prevStateRef.current = next.state;
      params.prevModelIdRef.current = next.modelId ?? null;
      params.setModelStatus(next);
      if (next.state === "ready") {
        params.setStatusMsg(null);
        params.setNeedsWifiConfirm(false);
      }
      if (
        (next.state === "ready" || next.state === "idle") &&
        (prev !== next.state || prevModelId !== (next.modelId ?? null))
      ) {
        void bridge.getDeviceInfo().then(onDeviceInfoChange);
        syncLlm();
      }
    };
    window.addEventListener("taskero:native-event", onNative);
    return () => window.removeEventListener("taskero:native-event", onNative);
  }, [bridge, isIos, onDeviceInfoChange]);
}
