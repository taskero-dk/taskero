import {
  TASKERO_PRIVACY_URL,
  TASKERO_TERMS_URL,
} from "../auth/taskero-account-api.ts";

/** Footer privacy note + policy/terms links for AccountGateScreen. */
export function AccountGateFooter(p: {
  onOpenExternalUrl: (url: string) => void;
}) {
  return (
    <div class="space-y-1 text-center text-[11px] leading-relaxed text-ink-subtle">
      <p>
        Taskero-kontoen styrer kun din beta- og husstandsadgang. 0 bytes
        Aula-data i skyen ved almindelig brug — kun valgfri anonymiseret
        fejlrapportering, hvis du selv sender den.
      </p>
      <p class="flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => p.onOpenExternalUrl(TASKERO_PRIVACY_URL)}
          class="font-semibold text-ink-muted underline underline-offset-2"
        >
          Privatlivspolitik
        </button>
        <button
          type="button"
          onClick={() => p.onOpenExternalUrl(TASKERO_TERMS_URL)}
          class="font-semibold text-ink-muted underline underline-offset-2"
        >
          Vilkår
        </button>
      </p>
    </div>
  );
}
