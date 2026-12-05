import { useEffect, useState } from "preact/hooks";
import type { TaskeroBetaPromptBridge } from "./bridge/native-bridge.ts";

let welcomeActive = false;
const listeners = new Set<(active: boolean) => void>();

/** Returns whether BetaWelcomeModal is currently mounted and open. */
export function isBetaWelcomeActive(): boolean {
  return welcomeActive;
}

/** Updates the active state for mounted BetaWelcomeModal instances. */
export function setBetaWelcomeActive(next: boolean): void {
  if (welcomeActive === next) return;
  welcomeActive = next;
  for (const listener of listeners) {
    listener(next);
  }
}

/** Subscribes to mounted BetaWelcomeModal open/close transitions. */
export function useBetaWelcomeOpen(): boolean {
  const [active, setActive] = useState(welcomeActive);

  useEffect(() => {
    setActive(welcomeActive);
    const onChange = (next: boolean) => setActive(next);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
    };
  }, []);

  return active;
}

/** Attaches visibility & native event listeners for beta snapshot prompt triggers. */
export function attachBetaPromptEvents(
  checkPending: () => Promise<void>,
  onOpenEvent: () => boolean,
  getBridge: () => TaskeroBetaPromptBridge,
): () => void {
  const doc = typeof document !== "undefined" ? document : null;
  const win = typeof window !== "undefined" ? window : null;
  const onVis = () => {
    if (doc?.visibilityState === "visible") void checkPending();
  };
  const onNative = (evt: Event) => {
    const d = (evt as CustomEvent<{ type?: string } | undefined>).detail;
    if (d?.type !== "open_beta_feedback_prompt") return;
    if (!onOpenEvent()) return;
    void Promise.resolve(
      getBridge().consumePendingBetaFeedbackPrompt?.(),
    ).catch(() => false);
  };
  doc?.addEventListener("visibilitychange", onVis);
  win?.addEventListener("taskero:native-event", onNative);
  return () => {
    doc?.removeEventListener("visibilitychange", onVis);
    win?.removeEventListener("taskero:native-event", onNative);
  };
}
