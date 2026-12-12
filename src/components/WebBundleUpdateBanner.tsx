import type { AppUpdateController } from "../useAppUpdate.ts";
import {
  formatWebBundleSize,
  useWebBundleUpdate,
} from "../useWebBundleUpdate.ts";
import { XIcon } from "./Icons.tsx";

const APK_BANNER_STATES = new Set(["available", "browser_opened"]);

/** Standalone 1-tap hot-update banner rendered alongside AppUpdateBanner when a signed web bundle is staged. */
export function WebBundleUpdateBanner({
  appUpdate,
}: {
  appUpdate: AppUpdateController;
}) {
  const betaOtaActive =
    appUpdate.isAndroid && appUpdate.status?.otaEnabled !== false;
  const webBundle = useWebBundleUpdate(betaOtaActive);
  const apkBannerShowing = Boolean(
    betaOtaActive &&
      appUpdate.status &&
      APK_BANNER_STATES.has(appUpdate.status.state) &&
      !appUpdate.bannerDismissed,
  );
  if (
    apkBannerShowing ||
    !webBundle.readyToReload ||
    webBundle.dismissed ||
    !webBundle.status
  ) {
    return null;
  }
  const wb = webBundle.status;
  const label = wb.pendingBundleLabel || `patch ${wb.pendingBundleVersion}`;
  const size = formatWebBundleSize(wb.sizeBytes);
  return (
    <div class="mb-3 rounded-2xl border border-pine-border bg-pine-soft px-3.5 py-2.5 text-xs text-ink">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1">
          <p class="font-semibold leading-snug text-ink">
            Opdatering klar: {label} ({size})
          </p>
          <p class="tnum mt-0.5 text-[11px] leading-snug text-ink-muted">
            {wb.notes
              ? `${wb.notes} · Genindlæs uden geninstallation.`
              : "Hentet automatisk i baggrunden - tryk for at opdatere med det samme. Lokale Aula-data bevares."}
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={webBundle.busy}
            onClick={() => void webBundle.applyNow()}
            class="rounded-xl bg-pine px-3 py-1.5 text-[11px] font-semibold text-pine-ink disabled:opacity-50"
          >
            Genindlæs nu
          </button>
          <button
            type="button"
            onClick={webBundle.dismiss}
            aria-label="Skjul opdatering"
            class="flex min-h-8 min-w-8 items-center justify-center rounded-lg text-pine-soft-ink"
          >
            <XIcon class="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );
}

/** Compact live status section inside AppUpdateCard showing active/ready signed web-bundle patches. */
export function WebBundleStatusSection({ enabled }: { enabled: boolean }) {
  const webBundle = useWebBundleUpdate(enabled);
  if (!enabled || !webBundle.status?.otaEnabled) return null;
  const st = webBundle.status;
  return (
    <>
      {webBundle.readyToReload && (
        <div class="flex items-center justify-between gap-2 rounded-xl border border-pine-border bg-pine-soft px-3 py-2 text-ink">
          <div class="min-w-0 flex-1">
            <p class="font-semibold">
              Hurtig opdatering klar ({st.pendingBundleLabel} ·{" "}
              {formatWebBundleSize(st.sizeBytes)})
            </p>
            <p class="text-[11px] text-ink-muted">
              Klar til brug med ét tryk uden Chrome eller geninstallation.
            </p>
          </div>
          <button
            type="button"
            disabled={webBundle.busy}
            onClick={() => void webBundle.applyNow()}
            class="shrink-0 rounded-xl bg-pine px-3 py-1.5 text-[11px] font-semibold text-pine-ink disabled:opacity-50"
          >
            Genindlæs nu
          </button>
        </div>
      )}
      {st.activeBundleVersion > 0 && (
        <p class="tnum text-[11px] text-ink-subtle">
          Aktiv web-pakke:{" "}
          <strong class="text-ink">
            {st.activeBundleLabel || `#${st.activeBundleVersion}`}
          </strong>
        </p>
      )}
      <p class="text-[11px] leading-relaxed text-ink-subtle">
        Små opdateringer (ca. 0,3 MB) hentes automatisk i baggrunden og virker
        direkte i appen uden Chrome eller geninstallation.
      </p>
    </>
  );
}
