import type { AttachmentLinkItem } from "../aula/open-attachment-helper.ts";
import { ExternalLinkIcon, FileTextIcon } from "./Icons.tsx";

export const AULA_MESSAGES_WEB_URL = "https://www.aula.dk/portal/#/beskeder";

/** Direct fallback CTA shown when Aula restricts a thread with HTTP 403 / sensitive permissions. */
export function Sensitive403FallbackCard(p: { onOpenAula: () => void }) {
  return (
    <div class="space-y-2.5 rounded-xl border border-ochre-border bg-ochre-tint p-3.5 text-sm text-ochre-ink">
      <p class="font-medium leading-snug">
        Beskeden er begrænset i Aula (403) og kan ikke hentes direkte i Taskero.
        Åbn den i Aula med MitID for at læse hele tråden.
      </p>
      <button
        type="button"
        onClick={p.onOpenAula}
        class="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-pine px-4 py-2.5 text-sm font-semibold text-pine-ink transition active:scale-[0.99]"
      >
        <ExternalLinkIcon class="h-4 w-4 shrink-0" />
        <span>Åbn i Aula</span>
      </button>
    </div>
  );
}

/** Tap card button for attachments and external document links in SourceMessageModal. */
export function AttachmentCardButton(
  p: AttachmentLinkItem & { onClick?: () => void },
) {
  const cls = `flex w-full items-center justify-between gap-3 rounded-xl border p-3.5 min-h-[52px] text-left ${p.onClick ? "border-pine-border bg-pine-soft transition active:scale-[0.99]" : "border-hairline bg-tinted"}`;
  const inner = (
    <>
      <span class="flex min-w-0 flex-1 items-center gap-3">
        <span class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-pine-soft text-pine-soft-ink">
          <FileTextIcon class="h-5 w-5 shrink-0" />
        </span>
        <span class="min-w-0 flex-1 text-left">
          <span class="line-clamp-2 break-words text-sm font-semibold leading-snug tracking-normal text-ink">
            {p.label}
          </span>
          <span class="mt-0.5 block text-xs font-medium text-ink-muted">
            {p.subtitle}
          </span>
        </span>
      </span>
      {p.onClick && (
        <span class="inline-flex shrink-0 items-center rounded-lg bg-pine px-3 py-1.5 text-sm font-semibold text-pine-ink">
          {p.ctaLabel}
        </span>
      )}
    </>
  );
  return p.onClick ? (
    <button type="button" onClick={p.onClick} class={cls}>
      {inner}
    </button>
  ) : (
    <div class={cls}>{inner}</div>
  );
}
