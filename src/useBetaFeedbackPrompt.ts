import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  attachBetaPromptEvents,
  useBetaWelcomeOpen,
} from "./beta-welcome-gate.ts";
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
  params: {
    bridge?: TaskeroBetaPromptBridge;
    enabled?: boolean;
    blocked?: boolean;
  } = {},
): BetaFeedbackPromptController {
  const bridge = params.bridge ?? nativeBridge;
  const welcomeOpen = useBetaWelcomeOpen();
  const isBlocked = Boolean(params.blocked || welcomeOpen);
  const active = Boolean((params.enabled ?? true) && !isBlocked);
  const [open, setOpen] = useState(false);
  const bridgeRef = useRef(bridge);
  bridgeRef.current = bridge;
  const ref = useRef({ active, queued: false, checking: false, gen: 0 });
  ref.current.active = active;

  const checkPending = useCallback(async () => {
    const s = ref.current;
    if (!s.active || s.checking) return;
    s.checking = true;
    const reqGen = s.gen;
    try {
      const res = await bridgeRef.current.consumePendingBetaFeedbackPrompt?.();
      if (res === true && s.active && reqGen === s.gen)
        setOpen((p) => p || true);
    } catch {
      // Ignore bridge errors on web or legacy native builds
    } finally {
      ref.current.checking = false;
    }
  }, []);

  useEffect(() => {
    if (!active) return;
    if (ref.current.queued) {
      ref.current.queued = false;
      setOpen((p) => p || true);
    }
    void checkPending();
  }, [active, checkPending]);

  useEffect(() => {
    return attachBetaPromptEvents(
      checkPending,
      () => {
        ref.current.gen += 1;
        if (!ref.current.active) {
          ref.current.queued = true;
          return false;
        }
        setOpen((p) => p || true);
        return true;
      },
      () => bridgeRef.current,
    );
  }, [checkPending]);

  const setModal = useCallback((next: boolean) => {
    ref.current.gen += 1;
    ref.current.queued = false;
    setOpen(next);
  }, []);

  return {
    open: open && !isBlocked,
    openPrompt: useCallback(() => setModal(true), [setModal]),
    closePrompt: useCallback(() => setModal(false), [setModal]),
  };
}
