import { APP_VERSION } from "../auth/beta-feedback-api.ts";
import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../auth/taskero-account-api.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";

export function PrivacyAgplFooter({ bridge }: { bridge: TaskeroBridge }) {
  return (
    <div class="space-y-2 border-t border-hairline pt-2.5 text-[11px] leading-relaxed text-ink-muted">
      <p>
        © 2026 Taskero · Åben app-kode (AGPLv3) + MIT-parser (skole-parser) -
        leveres uden garanti.
      </p>
      <div class="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void bridge.openExternalUrl(TASKERO_PRIVACY_URL)}
          class="rounded-lg border border-hairline bg-tinted px-2.5 py-1 font-semibold text-ink transition active:opacity-80"
        >
          Privatlivspolitik
        </button>
        <button
          type="button"
          onClick={() => void bridge.openExternalUrl(TASKERO_TERMS_URL)}
          class="rounded-lg border border-hairline bg-tinted px-2.5 py-1 font-semibold text-ink transition active:opacity-80"
        >
          Vilkår
        </button>
        <button
          type="button"
          onClick={() =>
            void bridge.openExternalUrl("https://github.com/taskero-dk/taskero")
          }
          class="rounded-lg border border-hairline bg-tinted px-2.5 py-1 font-semibold text-ink transition active:opacity-80"
        >
          Kildekode &amp; AGPLv3-licens
        </button>
        <button
          type="button"
          onClick={() =>
            void bridge.openExternalUrl(
              "https://github.com/taskero-dk/skole-parser",
            )
          }
          class="rounded-lg border border-hairline bg-tinted px-2.5 py-1 font-semibold text-ink transition active:opacity-80"
        >
          skole-parser (MIT)
        </button>
      </div>
      <div class="flex flex-wrap items-center justify-between gap-2">
        <span>
          Taskero er et selvstændigt udviklet open source-forældreværktøj
          (AGPLv3 / MIT) og er hverken godkendt af, udviklet i samarbejde med
          eller tilknyttet KOMBIT A/S, Netcompany, Aula, MitID eller andre
          tredjepartstjenester.
        </span>
        <span class="tnum rounded-md border border-hairline bg-tinted px-2 py-0.5 text-[11px] font-semibold text-ink-muted">
          v{APP_VERSION}
        </span>
      </div>
    </div>
  );
}
