import {
  BackpackIcon,
  CalendarIcon,
  InboxIcon,
  ShieldLockIcon,
} from "./Icons.tsx";

export type DockTabId = "overblik" | "aula" | "kalender" | "privatliv";

interface BottomDockNavProps {
  activeTab: DockTabId;
  hasSettingsAlert?: boolean;
  onSelectTab: (tab: DockTabId) => void;
  onClearAulaFocus: () => void;
}

const DOCK_ITEMS = [
  ["overblik", BackpackIcon, "Overblik"],
  ["aula", InboxIcon, "Aula"],
  ["kalender", CalendarIcon, "Kalender"],
  ["privatliv", ShieldLockIcon, "Indstillinger"],
] as const;

/** Floating frosted-stone bottom dock with scroll-to-top on active tap and Settings alert dot. */
export function BottomDockNav({
  activeTab,
  hasSettingsAlert = false,
  onSelectTab,
  onClearAulaFocus,
}: BottomDockNavProps) {
  return (
    <nav class="floating-dock safe-bottom fixed inset-x-3.5 bottom-3 z-30 mx-auto max-w-xl rounded-[22px] sm:max-w-2xl">
      <div class="grid grid-cols-4 px-2 pt-1 pb-1.5">
        {DOCK_ITEMS.map(([id, Icon, label]) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => {
                onClearAulaFocus();
                if (active && typeof window !== "undefined") {
                  window.scrollTo?.({ top: 0, behavior: "smooth" });
                }
                onSelectTab(id);
              }}
              class={`flex min-h-[54px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[11.5px] font-semibold leading-tight transition active:scale-95 ${
                active ? "text-ink" : "text-ink-muted"
              }`}
            >
              <span class="relative flex items-center justify-center px-2.5 py-0.5">
                <Icon class="h-5 w-5" />
                {id === "privatliv" && hasSettingsAlert && (
                  <span
                    aria-hidden="true"
                    data-testid="settings-alert-dot"
                    class="absolute top-0.5 right-1.5 h-1.5 w-1.5 rounded-full bg-clay"
                  />
                )}
              </span>
              <span class="max-w-full truncate">{label}</span>
              <span
                class={`mt-0.5 h-[2.5px] w-[18px] rounded-full bg-pine transition-opacity dark:bg-ok ${
                  active ? "opacity-100" : "opacity-0"
                }`}
              />
            </button>
          );
        })}
      </div>
    </nav>
  );
}
