import { useEffect, useRef, useState } from "preact/hooks";
import {
  type AttachmentLinkItem,
  extractExtraDocumentLinks,
  getAttachmentMeta,
  inferAttachmentMimeType,
  isAulaAuthenticatedMediaUrl,
  openAulaAttachmentWithRefresh,
} from "../aula/open-attachment-helper.ts";
import { shareSourceWithParent } from "../aula/share-summary.ts";
import {
  type AulaJumpTarget,
  normalizeSourceBodyText,
  type SourceMessageView,
} from "../aula/source-message-lookup.ts";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaAttachment } from "../types.ts";
import { useLiveSourceDetail } from "../useSourceMessage.ts";
import {
  ArrowRightIcon,
  CheckIcon,
  FileTextIcon,
  InboxIcon,
  RefreshIcon,
} from "./Icons.tsx";
import {
  SourceHighlightedBody,
  SourceOcrNotes,
} from "./SourceHighlightedBody.tsx";
import {
  buildSourceHeaderMetaParts,
  SourceMessageHeader,
} from "./SourceMessageHeader.tsx";

export interface SourceMessageModalProps {
  source: SourceMessageView | null;
  bridge: TaskeroBridge;
  mode: "demo" | "live";
  sessionConnected: boolean;
  apiVersion: number;
  onClose: () => void;
  onJumpToAula: (target: AulaJumpTarget) => void;
  onOpenUrl: (url: string) => void;
  onScanAttachment?: (att: AulaAttachment, child?: string) => Promise<void>;
  onThreadDetailLoaded?: Parameters<
    typeof useLiveSourceDetail
  >[0]["onThreadDetailLoaded"];
}

function AttachmentCardButton(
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

export function SourceMessageModal(props: SourceMessageModalProps) {
  const { source, onClose } = props;
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [openingKey, setOpeningKey] = useState<string | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [syncedSourceKey, setSyncedSourceKey] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const shareTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { bodyText, attachments, isSensitive403, loadingDetail, detailNote } =
    useLiveSourceDetail(props);

  useEffect(() => {
    setSyncedSourceKey(source?.sourceKey ?? null);
    setShareFeedback(null);
    setOpeningKey(null);
    setOpenError(null);
  }, [source?.sourceKey]);
  useEffect(() => {
    if (!source) return;
    const onKeyDown = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (shareTimerRef.current !== null) clearTimeout(shareTimerRef.current);
    };
  }, [source, onClose]);
  if (!source) return null;

  const liveSynced = syncedSourceKey === source.sourceKey;
  const activeBodyText = liveSynced ? bodyText : source.bodyText;
  const activeAttachments = liveSynced ? attachments : source.attachments;
  const activeSensitive403 = liveSynced
    ? isSensitive403
    : Boolean(source.isSensitive403);
  const jumpTarget = source.aulaTarget;
  const normalizedTitle = normalizeSourceBodyText(source.title) || source.title;
  const normalizedBody = normalizeSourceBodyText(activeBodyText);
  const ocrNotes = activeAttachments.flatMap((att) => {
    const cleanOcr = normalizeSourceBodyText(att.ocrText ?? "");
    return cleanOcr ? [{ ...att, cleanOcr }] : [];
  });
  const externalLinks = extractExtraDocumentLinks(
    normalizedBody,
    [...activeAttachments.map((a) => a.url), ...source.googleDocLinks],
    source.googleDocLinks,
  );
  const hasLinks = activeAttachments.length > 0 || externalLinks.length > 0;
  const showAttachmentsFirst =
    hasLinks && (source.kind === "menu_note" || !normalizedBody);
  const openLink = (u?: string) => (u ? () => props.onOpenUrl(u) : undefined);

  async function handleOpenAttachment(opt: {
    url: string;
    key: string;
    attId?: string;
    fileName?: string;
    kind?: AulaAttachment["kind"];
  }) {
    if (!source || openingKey === opt.key) return;
    setOpeningKey(opt.key);
    setOpenError(null);
    try {
      const mimeType =
        opt.fileName && opt.kind
          ? inferAttachmentMimeType({ name: opt.fileName, kind: opt.kind })
          : undefined;
      const res = await openAulaAttachmentWithRefresh({
        ...opt,
        mimeType,
        bridge: props.bridge,
        source,
        mode: props.mode,
        sessionConnected: props.sessionConnected,
        apiVersion: props.apiVersion,
        onOpenExternalUrl: props.onOpenUrl,
        onThreadDetailLoaded: props.onThreadDetailLoaded,
      });
      if (!res.ok) setOpenError(res.error ?? "Kunne ikke åbne filen.");
    } finally {
      setOpeningKey(null);
    }
  }
  const linkClick = (
    url: string | undefined,
    key: string,
    attId?: string,
    fileName?: string,
    kind?: AulaAttachment["kind"],
  ) =>
    url
      ? () => void handleOpenAttachment({ url, key, attId, fileName, kind })
      : undefined;

  async function handleShareSource() {
    if (!source) return;
    const res = await shareSourceWithParent({
      title: normalizedTitle,
      childName: source.childName,
      metaLine: buildSourceHeaderMetaParts(source).join(" · "),
      bodyText: normalizedBody || ocrNotes.map((a) => a.cleanOcr).join("\n\n"),
    });
    if (!res.ok) return;
    if (shareTimerRef.current !== null) clearTimeout(shareTimerRef.current);
    setShareFeedback(res.method === "clipboard" ? "Kopieret ✓" : "Delt ✓");
    shareTimerRef.current = setTimeout(() => setShareFeedback(null), 2200);
  }
  async function handleScan(att: AulaAttachment) {
    if (!props.onScanAttachment) return;
    setScanningId(att.id);
    try {
      await props.onScanAttachment(att, source?.childName);
      onClose();
    } finally {
      setScanningId(null);
    }
  }
  const attachmentsSection = hasLinks ? (
    <div class="space-y-2.5">
      {activeAttachments.map((att) => {
        const meta = getAttachmentMeta(att);
        return (
          <div key={`${att.id}-${att.url}`} class="space-y-2">
            <AttachmentCardButton
              {...meta}
              ctaLabel={openingKey === att.id ? "Åbner…" : meta.ctaLabel}
              onClick={linkClick(att.url, att.id, att.id, att.name, att.kind)}
            />
            {props.onScanAttachment && att.kind !== "other" && (
              <button
                type="button"
                disabled={scanningId === att.id}
                onClick={() => void handleScan(att)}
                class="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-hairline bg-card px-3.5 py-2 text-sm font-semibold text-ink transition hover:bg-tinted disabled:opacity-50"
              >
                {scanningId === att.id
                  ? "Scanner…"
                  : `Scan tekst i ${meta.label}`}
              </button>
            )}
          </div>
        );
      })}
      {externalLinks.map((item) => {
        const key = item.url ?? item.label;
        const isMedia = Boolean(
          item.url && isAulaAuthenticatedMediaUrl(item.url),
        );
        return (
          <AttachmentCardButton
            key={key}
            {...item}
            ctaLabel={openingKey === key ? "Åbner…" : item.ctaLabel}
            onClick={
              isMedia
                ? linkClick(item.url, key, undefined, item.label)
                : openLink(item.url)
            }
          />
        );
      })}
    </div>
  ) : null;
  return (
    <div class="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center">
      <button
        type="button"
        aria-label="Luk besked"
        onClick={onClose}
        class="fixed inset-0 cursor-default bg-ink/45 backdrop-blur-xs"
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={normalizedTitle}
        class="paper-card relative z-10 max-h-[90dvh] w-full max-w-lg min-w-0 space-y-3.5 overflow-y-auto overflow-x-hidden rounded-[22px] border border-hairline bg-card p-4 text-left text-ink shadow-xl"
      >
        <SourceMessageHeader
          source={source}
          normalizedTitle={normalizedTitle}
          activeSensitive403={activeSensitive403}
          onClose={onClose}
        />

        {loadingDetail && (
          <p class="flex items-center gap-2 rounded-xl border border-pine-border bg-pine-soft px-3.5 py-2.5 text-sm font-semibold text-pine-soft-ink">
            <RefreshIcon class="h-4 w-4 shrink-0 animate-spin" />
            <span>Henter hele tråden fra Aula…</span>
          </p>
        )}
        {detailNote && (
          <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3.5 py-2.5 text-sm font-medium text-ochre-ink">
            {detailNote}
          </p>
        )}
        {openError && (
          <p class="rounded-xl border border-ochre-border bg-ochre-tint px-3.5 py-2.5 text-sm font-medium text-ochre-ink">
            {openError}
          </p>
        )}

        {showAttachmentsFirst && attachmentsSection}
        {(normalizedBody || (!hasLinks && ocrNotes.length === 0)) && (
          <SourceHighlightedBody
            key={source.sourceKey}
            bodyText={normalizedBody}
            focusQuote={source.focusQuote}
            focusTitle={source.focusTitle}
            focusDate={source.focusDate}
            sourceKind={source.kind}
          />
        )}
        {!showAttachmentsFirst && attachmentsSection}

        <SourceOcrNotes
          notes={ocrNotes}
          focusQuote={source.focusQuote}
          focusTitle={source.focusTitle}
          focusDate={source.focusDate}
        />

        {jumpTarget?.nextSelectedChild && (
          <p class="rounded-xl border border-hairline bg-tinted px-3 py-2 text-xs font-medium text-ink-muted">
            Skifter børnefilter til Alle børn for at vise beskeden i Aula-fanen.
          </p>
        )}

        <div class="flex flex-wrap gap-2 pt-1">
          {jumpTarget && (
            <button
              type="button"
              onClick={() => props.onJumpToAula(jumpTarget)}
              class="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-[13px] bg-pine px-4 py-2.5 text-sm font-semibold text-pine-ink transition active:scale-[0.99]"
            >
              <InboxIcon class="h-4 w-4 shrink-0" />
              <span>Gå til Aula-fanen</span>
              <ArrowRightIcon class="h-4 w-4 shrink-0" />
            </button>
          )}
          <button
            type="button"
            aria-label="Del besked med medforælder"
            onClick={() => void handleShareSource()}
            class={`inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-[13px] border border-pine-border bg-pine-soft px-3.5 py-2.5 text-sm font-semibold text-pine-soft-ink transition active:scale-[0.99] ${jumpTarget ? "" : "flex-1"}`}
          >
            {shareFeedback ? (
              <CheckIcon class="h-4 w-4 shrink-0" />
            ) : (
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                class="h-4 w-4 shrink-0"
              >
                <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8M16 6l-4-4-4 4M12 2v13" />
              </svg>
            )}
            <span>{shareFeedback ?? "Del"}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            class={`min-h-[48px] rounded-[13px] border border-hairline bg-tinted px-4 py-2.5 text-sm font-semibold text-ink ${jumpTarget ? "" : "flex-1"}`}
          >
            Luk
          </button>
        </div>
      </div>
    </div>
  );
}
