import type { ExtractedAction } from "skole-parser";
import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
  formatMilestoneShortTitle,
  resolveMilestoneCompletionKind,
} from "../aula/action-milestones.ts";
import { CheckIcon } from "./Icons.tsx";

export const UNDO_TOAST_DURATION_MS = 4000;

export interface CompletionUndoItem {
  id: string;
  label: string;
  title: string;
}

/** Triggers a subtle 10ms light haptic pulse when supported by the device WebView. */
export function triggerLightHaptic(): void {
  try {
    if (typeof navigator !== "undefined") {
      navigator.vibrate?.(10);
    }
  } catch {
    // Ignore unsupported or restricted vibration environments.
  }
}

/** Resolves the short Danish confirmation label for a checked Overblik item. */
export function resolveCompletionToastLabel(action?: ExtractedAction): string {
  if (!action) return "Udført ✓";
  const kind = resolveMilestoneCompletionKind(action);
  if (kind === "pakket") return "Pakket ✓";
  if (kind === "set") return "Set ✓";
  return "Udført ✓";
}

/**
 * Wraps instant completion toggles with light haptic feedback and a 4-second
 * undo toast when transitioning a pending item to done.
 */
export function useCompletionUndo(
  actions: readonly ExtractedAction[],
  checkedIds: readonly string[],
  onToggleChecked: (id: string) => void,
  durationMs = UNDO_TOAST_DURATION_MS,
) {
  const [toast, setToast] = useState<CompletionUndoItem | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastRef = useRef<CompletionUndoItem | null>(null);
  const actionsRef = useRef(actions);
  const checkedRef = useRef(checkedIds);
  const toggleRef = useRef(onToggleChecked);

  toastRef.current = toast;
  actionsRef.current = actions;
  checkedRef.current = checkedIds;
  toggleRef.current = onToggleChecked;

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => clearTimer, [clearTimer]);

  const toggleWithUndo = useCallback(
    (id: string) => {
      const currentlyDone = checkedRef.current.includes(id);
      toggleRef.current(id);
      if (currentlyDone) {
        if (toastRef.current?.id === id) {
          clearTimer();
          setToast(null);
        }
        return;
      }

      triggerLightHaptic();
      clearTimer();
      const action = actionsRef.current.find((a) => a.id === id);
      setToast({
        id,
        label: resolveCompletionToastLabel(action),
        title: action ? formatMilestoneShortTitle(action) : "",
      });
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        setToast(null);
      }, durationMs);
    },
    [clearTimer, durationMs],
  );

  const undo = useCallback(() => {
    clearTimer();
    const active = toastRef.current;
    setToast(null);
    if (active) {
      toggleRef.current(active.id);
    }
  }, [clearTimer]);

  return { toast, toggleWithUndo, undo };
}

export interface CompletionUndoToastProps {
  toast: CompletionUndoItem | null;
  onUndo: () => void;
}

/** Floating 4-second undo pill anchored above the bottom dock. */
export function CompletionUndoToast({
  toast,
  onUndo,
}: CompletionUndoToastProps) {
  if (!toast) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      class="safe-fab-bottom fixed bottom-[84px] left-4 z-30 flex max-w-[min(320px,calc(100vw-136px))] items-center gap-2 rounded-full bg-brand py-1 pr-1 pl-2.5 text-[12.5px] text-brand-ink scan-fab-shadow"
    >
      <span class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ok-tint text-ok-ink dark:bg-pine dark:text-pine-ink">
        <CheckIcon class="h-3 w-3" />
      </span>
      <span class="shrink-0 font-semibold">{toast.label}</span>
      {toast.title && (
        <span class="min-w-0 truncate text-[12px] text-brand-ink/75">
          · {toast.title}
        </span>
      )}
      <button
        type="button"
        onClick={onUndo}
        class="ml-0.5 inline-flex min-h-[44px] shrink-0 items-center rounded-full bg-brand-ink/15 px-3.5 py-1.5 text-[12px] font-semibold text-brand-ink transition hover:bg-brand-ink/25 active:scale-95"
      >
        Fortryd
      </button>
    </div>
  );
}
