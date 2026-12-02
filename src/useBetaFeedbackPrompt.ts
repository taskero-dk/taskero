import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  nativeBridge,
  type TaskeroBetaPromptBridge,
} from "./bridge/native-bridge.ts";

export interface BetaFeedbackPromptController {
  open: boolean;
  openPrompt: () => void;
  closePrompt: () => void;
}

/** Handles Android push tap (`consumePendingBetaFeedbackPrompt`) + native events. */
export function useBetaFeedbackPrompt(
  params: { bridge?: TaskeroBetaPromptBridge; enabled?: boolean } = {},
): BetaFeedbackPromptController {
  const bridge = params.bridge ?? nativeBridge;
  const enabled = params.enabled ?? true;
  const [open, setOpen] = useState(false);
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const stateRef = useRef({ enabled, queued: false, checking: false, gen: 0 });
  stateRef.current.enabled = enabled;

  const checkPending = useCallback(async () => {
    const s = stateRef.current;
    if (!s.enabled || s.checking) return;
    s.checking = true;
    const reqGen = s.gen;
    try {
      const res = await bridgeRef.current.consumePendingBetaFeedbackPrompt?.();
      if (res === true && s.enabled && reqGen === s.gen) {
        setOpen((p) => p || true);
      }
    } catch {
      // Ignore bridge errors on web or legacy native builds
    } finally {
      stateRef.current.checking = false;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (stateRef.current.queued) {
      stateRef.current.queued = false;
      setOpen((p) => p || true);
    }
    void checkPending();
  }, [enabled, checkPending]);

  useEffect(() => {
    const doc = typeof document !== "undefined" ? document : null;
    const win = typeof window !== "undefined" ? window : null;
    const onVis = () =>
      doc?.visibilityState === "visible" && void checkPending();
    const onNative = (evt: Event) => {
      const detail = (evt as CustomEvent<{ type?: string } | undefined>).detail;
      if (detail?.type !== "open_beta_feedback_prompt") return;
      stateRef.current.gen += 1;
      if (!stateRef.current.enabled) {
        stateRef.current.queued = true;
        return;
      }
      setOpen((p) => p || true);
      void Promise.resolve(
        bridgeRef.current.consumePendingBetaFeedbackPrompt?.(),
      ).catch(() => false);
    };
    doc?.addEventListener("visibilitychange", onVis);
    win?.addEventListener("taskero:native-event", onNative);
    return () => {
      doc?.removeEventListener("visibilitychange", onVis);
      win?.removeEventListener("taskero:native-event", onNative);
    };
  }, [checkPending]);

  const setModal = useCallback((next: boolean) => {
    stateRef.current.gen += 1;
    stateRef.current.queued = false;
    setOpen(next);
  }, []);

  return {
    open,
    openPrompt: useCallback(() => setModal(true), [setModal]),
    closePrompt: useCallback(() => setModal(false), [setModal]),
  };
}
