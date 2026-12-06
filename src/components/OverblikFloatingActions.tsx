import { useEffect, useState } from "preact/hooks";
import { CameraIcon, PlusIcon } from "./Icons.tsx";

export interface OverblikFloatingActionsProps {
  onOpenIntake: () => void;
  onOpenMissedReport?: () => void;
  compact?: boolean;
}

/** Floating bottom-right thumb-zone actions that collapse to icon-only pills on scroll. */
export function OverblikFloatingActions({
  onOpenIntake,
  onOpenMissedReport,
  compact: compactProp,
}: OverblikFloatingActionsProps) {
  const [scrolled, setScrolled] = useState(
    () => typeof window !== "undefined" && window.scrollY > 48,
  );

  useEffect(() => {
    if (compactProp !== undefined || typeof window === "undefined") return;
    const onScroll = () => setScrolled(window.scrollY > 48);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [compactProp]);

  const compact = compactProp ?? scrolled;

  return (
    <div class="pointer-events-none fixed right-4 bottom-[84px] z-20 flex items-center gap-2 safe-fab-bottom">
      {onOpenMissedReport &&
        (compact ? (
          <button
            type="button"
            aria-label="Mangler noget?"
            onClick={onOpenMissedReport}
            class="pointer-events-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-hairline bg-card/95 text-ink shadow-md backdrop-blur-xs transition active:scale-95"
          >
            <PlusIcon class="h-5 w-5 shrink-0" />
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpenMissedReport}
            class="pointer-events-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-hairline bg-card/95 px-3.5 py-2 text-[12px] font-semibold text-ink shadow-md backdrop-blur-xs transition active:scale-95"
          >
            <PlusIcon class="h-4 w-4 shrink-0" />
            <span>Mangler noget?</span>
          </button>
        ))}

      {compact ? (
        <button
          type="button"
          aria-label="Scan seddel"
          onClick={onOpenIntake}
          class="pointer-events-auto inline-flex h-12 w-12 items-center justify-center rounded-full bg-brand text-brand-ink scan-fab-shadow transition hover:opacity-95 active:scale-95"
        >
          <CameraIcon class="h-5 w-5 shrink-0" />
        </button>
      ) : (
        <button
          type="button"
          onClick={onOpenIntake}
          class="pointer-events-auto inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-brand px-4 py-2 text-[12.5px] font-semibold text-brand-ink scan-fab-shadow transition hover:opacity-95 active:scale-95"
        >
          <CameraIcon class="h-[17px] w-[17px] shrink-0" />
          <span>Scan seddel</span>
        </button>
      )}
    </div>
  );
}
