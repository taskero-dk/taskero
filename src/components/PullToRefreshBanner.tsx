import { useEffect, useRef, useState } from "preact/hooks";
import { RefreshIcon } from "./Icons.tsx";

export const PULL_TRIGGER_PX = 56;
export const MAX_PULL_PX = 92;
const BLOCKED_SEL =
  '[role="dialog"], [aria-modal="true"], input, textarea, select, [data-no-ptr]';

export interface ShouldStartPullParams {
  enabled: boolean;
  syncing: boolean;
  touchCount: number;
  scrollY: number;
  scrollingElementScrollTop?: number;
  target?: EventTarget | null;
}

function isBlockedTarget(target: EventTarget | null | undefined): boolean {
  let n = target as Record<string, unknown> | null;
  while (n && typeof n === "object") {
    if (typeof n.closest === "function") return Boolean(n.closest(BLOCKED_SEL));
    const getAttr =
      typeof n.getAttribute === "function"
        ? (n.getAttribute as (k: string) => string | null).bind(n)
        : null;
    if (
      /^(INPUT|TEXTAREA|SELECT)$/i.test(String(n.tagName ?? "")) ||
      getAttr?.("role") === "dialog" ||
      getAttr?.("aria-modal") === "true" ||
      getAttr?.("data-no-ptr") != null
    ) {
      return true;
    }
    n = (n.parentElement ?? n.parentNode ?? null) as typeof n;
  }
  return false;
}

/** Computes damped pull distance in pixels, clamped to `[0, MAX_PULL_PX]`. */
export function computePullOffsetPx(dy: number): number {
  if (!Number.isFinite(dy) || dy <= 0) return 0;
  return Math.min(MAX_PULL_PX, Math.max(0, Math.round(dy * 0.45)));
}

/** Returns true only when a single-finger downward pull may arm at scroll top. */
export function shouldStartPullGesture(p: ShouldStartPullParams): boolean {
  if (!p.enabled || p.syncing || p.touchCount !== 1) return false;
  return (
    p.scrollY <= 2 &&
    (p.scrollingElementScrollTop ?? 0) <= 2 &&
    !isBlockedTarget(p.target)
  );
}

/** Passive window touch pull-to-refresh indicator shown at the top of `<main>`. */
export function PullToRefreshBanner(p: {
  enabled: boolean;
  syncing: boolean;
  onRefresh: () => void;
}) {
  const { enabled, syncing, onRefresh } = p;
  const [pullPx, setPullPx] = useState(0);
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  const gRef = useRef({ armed: false, startX: 0, startY: 0, pullPx: 0 });

  useEffect(() => {
    gRef.current = { armed: false, startX: 0, startY: 0, pullPx: 0 };
    setPullPx(0);
    if (!enabled || syncing || typeof window === "undefined") return;
    const docTop = () => document?.scrollingElement?.scrollTop ?? 0;
    const setPull = (px: number, disarm = false) => {
      if (disarm) gRef.current.armed = false;
      if (gRef.current.pullPx === px) return;
      gRef.current.pullPx = px;
      setPullPx(px);
    };
    const onStart = (e: TouchEvent) => {
      const t = e.touches?.[0];
      if (!t) return setPull(0, true);
      const armed = shouldStartPullGesture({
        enabled,
        syncing,
        touchCount: e.touches.length,
        scrollY: window.scrollY ?? 0,
        scrollingElementScrollTop: docTop(),
        target: e.target,
      });
      gRef.current = { armed, startX: t.clientX, startY: t.clientY, pullPx: 0 };
    };
    const onMove = (e: TouchEvent) => {
      const g = gRef.current;
      const t = e.touches?.[0];
      if (!g.armed) return;
      if (!t || e.touches.length !== 1) return setPull(0, true);
      const dy = t.clientY - g.startY;
      const horiz = Math.abs(t.clientX - g.startX) > Math.abs(dy);
      const atTop = (window.scrollY ?? 0) <= 2 && docTop() <= 2;
      setPull(dy <= 0 || horiz || !atTop ? 0 : computePullOffsetPx(dy));
    };
    const onEnd = () => {
      const pulled = gRef.current.armed ? gRef.current.pullPx : 0;
      setPull(0, true);
      if (pulled >= PULL_TRIGGER_PX) refreshRef.current();
    };
    const onCancel = () => setPull(0, true);
    const bind = (m: "addEventListener" | "removeEventListener") => {
      const opts = { passive: true } as const;
      window[m]("touchstart", onStart as EventListener, opts);
      window[m]("touchmove", onMove as EventListener, opts);
      window[m]("touchend", onEnd, opts);
      window[m]("touchcancel", onCancel, opts);
    };
    bind("addEventListener");
    return () => bind("removeEventListener");
  }, [enabled, syncing]);

  if (pullPx <= 8 || syncing) return null;
  const ready = pullPx >= PULL_TRIGGER_PX;
  const pill = ready
    ? "border-pine-border bg-pine-soft text-pine-soft-ink"
    : "border-hairline bg-card text-ink-muted";
  const y = Math.min(16, Math.round(pullPx * 0.18));
  return (
    <div
      aria-live="polite"
      style={{ transform: `translateY(${y}px)` }}
      class={`paper-card mx-auto mb-3 flex w-fit items-center gap-2 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all duration-75 ${pill}`}
    >
      <RefreshIcon
        class={`h-3.5 w-3.5 shrink-0 transition-transform ${ready ? "rotate-180 text-pine dark:text-ok" : ""}`}
      />
      <span>
        {ready ? "Slip for at opdatere Aula" : "Træk ned for at opdatere…"}
      </span>
    </div>
  );
}
