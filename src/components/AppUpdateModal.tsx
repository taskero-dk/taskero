import { APP_VERSION_CODE } from "../auth/beta-feedback-api.ts";
import { type AppUpdateController, formatApkMb } from "../useAppUpdate.ts";
import { formatExpectedApkFilename } from "./AppUpdateCard.tsx";
import { ExternalLinkIcon } from "./Icons.tsx";

/** One-shot mobile pop-up modal shown once per newer Android OTA build (never rendered on iOS). */
export function AppUpdateModal({
  appUpdate,
}: {
  appUpdate: AppUpdateController;
}) {
  const { isAndroid, isIos, modalOpen, status, busy } = appUpdate;
  if (!isAndroid || isIos || !modalOpen || !status) return null;

  const curCode =
    status.currentVersionCode > 0
      ? status.currentVersionCode
      : APP_VERSION_CODE;
  const availCode = status.availableVersionCode;
  const ver = status.availableVersionName?.trim().replace(/^[vV]+/, "") || "ny";
  const mb = formatApkMb(status.sizeBytes);
  const expectedFilename = formatExpectedApkFilename(
    status.availableVersionName,
    availCode,
  );

  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center bg-ink/45 p-3 backdrop-blur-xs sm:items-center">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ota-update-modal-title"
        class="paper-card max-h-[90dvh] w-full max-w-md space-y-3.5 overflow-y-auto rounded-[22px] border border-hairline bg-card p-4 text-ink shadow-xl"
      >
        <div class="space-y-1.5">
          {availCode != null && availCode > 0 && (
            <span class="tnum inline-flex items-center rounded-full border border-pine-border bg-pine-soft px-2.5 py-0.5 text-[11px] font-semibold text-pine-soft-ink">
              build {curCode} → build {availCode}
            </span>
          )}
          <h2
            id="ota-update-modal-title"
            class="font-display text-base font-semibold tracking-[-0.012em] text-ink"
          >
            📲 Ny Taskero-opdatering klar
          </h2>
          <p class="tnum text-xs font-semibold text-ink-muted">
            v{ver} ({mb})
          </p>
        </div>

        <div class="space-y-2 rounded-2xl border border-ochre-border bg-ochre-tint p-3 text-xs leading-relaxed text-ink">
          <p>
            Henter filen{" "}
            <code class="tnum rounded bg-card px-1.5 py-0.5 text-[11px] font-semibold text-ink">
              {expectedFilename}
            </code>{" "}
            i Chrome. Alle dine lokale MitID- og Aula-data bevares.
          </p>
          <div class="space-y-1.5 rounded-xl border border-hairline bg-card/85 p-2.5 text-[11px] leading-relaxed text-ink-muted">
            <p class="font-semibold text-ink">
              Hvorfor spørger Android under opdatering?
            </p>
            <p>
              Denne Android-udgave hentes direkte fra taskero.dk (helt uden
              konto) og ikke via Google Play Butik. Derfor kan telefonen vise to
              standardtrin, når du åbner filen i Overførsler / Filer:
            </p>
            <ul class="space-y-1 pl-2">
              <li>
                • <strong>Tillad fra denne kilde:</strong> Slå til for din
                browser/filhåndtering, hvis Android beder om lov første gang.
              </li>
              <li>
                • <strong>Play Protect-advarsel:</strong> Tryk{" "}
                <strong>Flere oplysninger</strong> -&gt;{" "}
                <strong>Install anyway</strong> /{" "}
                <strong>Installer alligevel</strong> (tryk ikke OK, da det
                afbryder installationen).
              </li>
            </ul>
          </div>
        </div>

        <div class="flex flex-col gap-2 pt-0.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void appUpdate.downloadAndInstall()}
            class="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-[13px] bg-pine px-4 py-2.5 text-xs font-semibold text-pine-ink disabled:opacity-50"
          >
            <ExternalLinkIcon class="h-4 w-4 shrink-0" />
            <span>Hent og opdatér i browser</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={appUpdate.dismissModal}
            class="flex min-h-[40px] w-full items-center justify-center rounded-[13px] border border-hairline bg-tinted px-4 py-2 text-xs font-semibold text-ink disabled:opacity-50"
          >
            Senere
          </button>
        </div>
      </div>
    </div>
  );
}
