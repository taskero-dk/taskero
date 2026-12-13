import { APP_VERSION, APP_VERSION_CODE } from "../auth/beta-feedback-api.ts";
import { type AppUpdateController, formatApkMb } from "../useAppUpdate.ts";
import { triggerWebBundleCheckNow } from "../useWebBundleUpdate.ts";
import { ExternalLinkIcon, RefreshIcon, XIcon } from "./Icons.tsx";
import { WebBundleStatusSection } from "./WebBundleUpdateBanner.tsx";

const BANNER_STATES = new Set(["available", "browser_opened"]);

/** Format clean version + build label (e.g. `v0.3.14-beta · build 34`), stripping duplicate leading `v`. */
export function formatUpdateBuildLabel(
  versionName: string | null,
  versionCode: number | null,
): string {
  const cleanName = versionName?.trim().replace(/^[vV]+/, "") || "";
  const hasCode =
    versionCode != null && Number.isFinite(versionCode) && versionCode > 0;
  if (cleanName && hasCode) {
    return `v${cleanName} · build ${Math.floor(versionCode)}`;
  }
  if (hasCode) return `build ${Math.floor(versionCode)}`;
  if (cleanName) return `v${cleanName}`;
  return "ny version";
}

/** Format unique build-numbered APK filename (e.g. `taskero-v0.3.14-beta-build34.apk`). */
export function formatExpectedApkFilename(
  versionName: string | null,
  versionCode: number | null,
): string {
  const safeVer =
    versionName
      ?.trim()
      .replace(/^[vV]+/, "")
      .replace(/[^A-Za-z0-9._-]/g, "-")
      .replace(/^-+|-+$/g, "") || "mvp";
  if (versionCode != null && Number.isFinite(versionCode) && versionCode > 0) {
    return `taskero-v${safeVer}-build${Math.floor(versionCode)}.apk`;
  }
  return `taskero-v${safeVer}.apk`;
}

/** Compact dismissible banner shown when a newer Taskero APK is available or opened in browser. */
export function AppUpdateBanner({
  appUpdate,
}: {
  appUpdate: AppUpdateController;
}) {
  const { isAndroid, status, busy, bannerDismissed } = appUpdate;
  if (
    !isAndroid ||
    !status ||
    status.otaEnabled === false ||
    !BANNER_STATES.has(status.state)
  )
    return null;
  if (bannerDismissed) return null;

  const curCode = status.currentVersionCode;
  const availCode = status.availableVersionCode;
  const ver = status.availableVersionName?.trim().replace(/^[vV]+/, "") || "ny";
  const mb = formatApkMb(status.sizeBytes);
  const availLabel = formatUpdateBuildLabel(
    status.availableVersionName,
    availCode,
  );
  const expectedFilename = formatExpectedApkFilename(
    status.availableVersionName,
    availCode,
  );
  const isOpened = status.state === "browser_opened";
  const hasAvailCode = availCode != null && availCode > 0;

  return (
    <div class="mb-3 rounded-2xl border border-pine-border bg-pine-soft px-3.5 py-2.5 text-xs text-ink">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0 flex-1">
          <p class="font-semibold leading-snug text-ink">
            {isOpened
              ? hasAvailCode
                ? `Opdatering åbnet i browser: build ${availCode}`
                : `Opdatering åbnet i browser: ${availLabel}`
              : hasAvailCode
                ? `Ny opdatering klar: v${ver} · build ${availCode}`
                : `Ny opdatering klar: ${availLabel}`}
          </p>
          <p class="tnum mt-0.5 text-[11px] leading-snug text-ink-muted">
            {isOpened
              ? `Åbn filen ${expectedFilename} i Overførsler. Viser Play Protect en advarsel, tryk 'Install anyway' / 'Installer alligevel' (ikke OK).`
              : curCode > 0
                ? `Du har build ${curCode} · Henter ${expectedFilename} (${mb}) i Chrome - lokale Aula-data bevares.`
                : `Henter ${expectedFilename} (${mb}) i Chrome - lokale Aula-data bevares.`}
          </p>
        </div>

        <div class="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void appUpdate.downloadAndInstall()}
            class="rounded-xl bg-pine px-3 py-1.5 text-[11px] font-semibold text-pine-ink disabled:opacity-50"
          >
            {isOpened ? "Åbn igen" : "Opdatér i browser"}
          </button>
          <button
            type="button"
            onClick={appUpdate.dismissBanner}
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

/** Settings card inside Indstillinger for checking and opening verified updates in the browser. */
export function AppUpdateCard({
  appUpdate,
}: {
  appUpdate?: AppUpdateController;
}) {
  if (!appUpdate || appUpdate.isIos || appUpdate.status?.otaEnabled === false) {
    return null;
  }
  const { isAndroid, status, busy } = appUpdate;
  const checkAllUpdates = () => {
    void appUpdate.checkNow();
    void triggerWebBundleCheckNow();
  };
  const curName = status?.currentVersionName ?? APP_VERSION;
  const curCode = status?.currentVersionCode ?? APP_VERSION_CODE;
  const state = status?.state ?? "idle";
  const availName = status?.availableVersionName ?? "ny";
  const availCode = status?.availableVersionCode ?? null;
  const hasAvailCode = availCode != null && availCode > 0;
  const availLabel = formatUpdateBuildLabel(availName, availCode);
  const expectedFilename = formatExpectedApkFilename(availName, availCode);
  const mb = formatApkMb(status?.sizeBytes ?? 0);
  const hasUpdateAction = state === "available" || state === "browser_opened";

  return (
    <section class="paper-card space-y-3 rounded-[20px] border border-hairline bg-card p-4 text-ink">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p class="tnum text-[11px] font-semibold tracking-[0.03em] text-ink-subtle">
            App-opdatering
          </p>
          <h2 class="font-display text-base font-semibold tracking-[-0.012em] text-ink">
            {formatUpdateBuildLabel(curName, curCode)}
          </h2>
        </div>
        <span
          class={`tnum shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
            hasUpdateAction
              ? "border border-pine-border bg-pine-soft text-pine-soft-ink"
              : state === "up_to_date"
                ? "bg-ok-tint text-ok-ink"
                : state === "error"
                  ? "border border-clay-border bg-clay-tint text-clay-ink"
                  : "border border-hairline bg-tinted text-ink-muted"
          }`}
        >
          {state === "available"
            ? hasAvailCode
              ? `build ${availCode} klar`
              : `v${availName} klar`
            : state === "browser_opened"
              ? hasAvailCode
                ? `Åbnet i browser · build ${availCode}`
                : "Åbnet i browser"
              : state === "up_to_date"
                ? "Opdateret ✓"
                : state === "checking"
                  ? "Tjekker…"
                  : state === "error"
                    ? "Fejl"
                    : "Klar"}
        </span>
      </div>

      {!isAndroid ? (
        <p class="text-xs text-ink-muted">
          In-app opdatering er kun aktiv i Android-appen på telefonen.
        </p>
      ) : (
        <div class="space-y-2.5 text-xs text-ink-muted">
          {state === "up_to_date" && (
            <p>Du bruger den nyeste Taskero-version.</p>
          )}
          {state === "available" && (
            <p>
              Ny version <strong class="text-ink">{availLabel}</strong> ({mb})
              er klar (du har <strong class="text-ink">build {curCode}</strong>)
              - henter{" "}
              <code class="tnum rounded bg-tinted px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                {expectedFilename}
              </code>{" "}
              direkte i Chrome uden konto.
            </p>
          )}
          {state === "browser_opened" && (
            <p>
              Opdateringen <strong class="text-ink">{availLabel}</strong> er
              åbnet i din browser. Åbn filen{" "}
              <code class="tnum rounded bg-tinted px-1.5 py-0.5 text-[11px] font-semibold text-ink">
                {expectedFilename}
              </code>{" "}
              i Overførsler for at installere den ovenpå.
            </p>
          )}
          {state === "error" && status?.error && (
            <p class="rounded-xl border border-clay-border bg-clay-tint px-3 py-2 text-clay-ink">
              {status.error}
            </p>
          )}

          <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3 py-2 text-[11px] leading-relaxed text-ink">
            Opdateringen åbnes i din browser direkte fra taskero.dk (uden konto
            og uden Play Butik - alle lokale Aula-data bevares). Slå evt.
            &apos;Tillad fra denne kilde&apos; til, og hvis Play Protect
            advarer, tryk &apos;Install anyway&apos; / &apos;Installer
            alligevel&apos; (ikke OK).
          </p>
          <p class="text-[11px] leading-relaxed text-ink-subtle">
            App-opdateringer virker automatisk uden konto ved app-start og
            lokalt i baggrunden med én låseskærm-besked pr. ny build - 0 Google
            push eller sporing.
          </p>

          <WebBundleStatusSection
            enabled={isAndroid && status?.otaEnabled !== false}
          />

          {hasUpdateAction ? (
            <div class="grid grid-cols-1 gap-2 min-[340px]:grid-cols-2">
              <button
                type="button"
                disabled={busy}
                onClick={() => void appUpdate.downloadAndInstall()}
                class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] bg-pine px-3 py-2 text-xs font-semibold text-pine-ink disabled:opacity-50"
              >
                <ExternalLinkIcon class="h-4 w-4 shrink-0" />
                <span>
                  {state === "browser_opened"
                    ? "Åbn i browser igen"
                    : `Opdatér i browser (${mb})`}
                </span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={checkAllUpdates}
                class="flex min-h-[42px] items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink disabled:opacity-50"
              >
                <RefreshIcon
                  class={`h-4 w-4 shrink-0 ${busy ? "animate-spin" : ""}`}
                />
                <span>Tjek igen</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={checkAllUpdates}
              class="flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-[13px] border border-hairline bg-tinted px-3 py-2 text-xs font-semibold text-ink disabled:opacity-50"
            >
              <RefreshIcon
                class={`h-4 w-4 shrink-0 ${busy || state === "checking" ? "animate-spin" : ""}`}
              />
              <span>
                {busy || state === "checking"
                  ? "Tjekker…"
                  : "Tjek for opdatering"}
              </span>
            </button>
          )}
        </div>
      )}
    </section>
  );
}
