import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaAttachment } from "../types.ts";
import {
  fetchLiveThreadExpansion,
  formatAttachmentLabel,
  type SourceMessageView,
} from "./source-message-lookup.ts";

export interface AttachmentLinkItem {
  url?: string;
  label: string;
  subtitle: string;
  ctaLabel: string;
}

const FILE_EXT_RE = /\.(?:pdf|png|jpe?g|webp|gif|csv)$/i;
const DOC_EXT_RE = /\.(?:docx?|odt|rtf|txt|pages|xlsx?|pptx?)$/i;
const KIND_LABEL: Record<string, string> = { pdf: "PDF-fil", image: "Billede" };
const GOOGLE_HOSTS: Record<string, string> = {
  "docs.google.com": "Google Dokument",
  "drive.google.com": "Google Drive-dokument",
};

const EXT_MIME: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  txt: "text/plain",
  csv: "text/csv",
};

export function getAttachmentMeta(att: AulaAttachment): AttachmentLinkItem {
  const label = formatAttachmentLabel(att.name);
  const isDoc = DOC_EXT_RE.test(label);
  return {
    url: att.url,
    label,
    subtitle: KIND_LABEL[att.kind] ?? (isDoc ? "Dokument" : "Vedhæftet fil"),
    ctaLabel: isDoc ? "Åbn dokument →" : "Åbn fil →",
  };
}

export function extractExtraDocumentLinks(
  bodyText: string,
  existingUrls: string[],
  googleDocLinks: string[],
): AttachmentLinkItem[] {
  const out: AttachmentLinkItem[] = [...new Set(googleDocLinks)].map(
    (url, i, a) => ({
      url,
      label: a.length > 1 ? `Google Dokument ${i + 1}` : "Google Dokument",
      subtitle: "docs.google.com",
      ctaLabel: "Åbn dokument →",
    }),
  );
  const matches = bodyText.match(/https?:\/\/[^\s"'<>()]+/gi);
  if (!matches) return out;
  const norm = (u: string) => u.trim().replace(/\/+$/, "").toLowerCase();
  const seen = new Set(existingUrls.filter(Boolean).map(norm));
  for (const raw of matches) {
    const url = raw.replace(/[.,;:!?)\]]+$/, "");
    if (!url || seen.has(norm(url))) continue;
    seen.add(norm(url));
    try {
      const { hostname, pathname } = new URL(url);
      const host = hostname.replace(/^www\./, "");
      const tail = decodeURIComponent(
        pathname.split("/").filter(Boolean).pop() ?? "",
      );
      const isFile = FILE_EXT_RE.test(pathname);
      const isDoc = DOC_EXT_RE.test(pathname);
      const gLabel = GOOGLE_HOSTS[host];
      out.push({
        url,
        label:
          gLabel ??
          (isFile || isDoc ? formatAttachmentLabel(tail, host) : host),
        subtitle: gLabel || isFile || isDoc ? host : "Eksternt link",
        ctaLabel: isFile ? "Åbn fil →" : "Åbn dokument →",
      });
    } catch {
      // Ignore malformed URLs.
    }
  }
  return out;
}

/** Returns true for authenticated *.aula.dk attachment/media URLs (excluding login & web portal views). */
export function isAulaAuthenticatedMediaUrl(rawUrl: string): boolean {
  let u: URL;
  try {
    u = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  if (host !== "aula.dk" && !host.endsWith(".aula.dk")) return false;
  if (host === "login.aula.dk") return false;
  if (/^\/portal(?:\/|$)/i.test(u.pathname)) return false;
  return true;
}

/** Infers MIME type from attachment name or classified kind. */
export function inferAttachmentMimeType(
  att: Pick<AulaAttachment, "name" | "kind">,
): string {
  const ext = att.name.trim().toLowerCase().split(".").pop() ?? "";
  if (EXT_MIME[ext]) return EXT_MIME[ext];
  if (att.kind === "pdf") return "application/pdf";
  if (att.kind === "image") return "image/jpeg";
  return "application/octet-stream";
}

/** Opens Aula attachments natively with session cookies + 1x fresh thread URL retry on 401/403/404. */
export async function openAulaAttachmentWithRefresh(params: {
  url: string;
  attId?: string;
  fileName?: string;
  mimeType?: string;
  bridge: TaskeroBridge;
  source: SourceMessageView;
  mode: "demo" | "live";
  sessionConnected: boolean;
  apiVersion: number;
  onOpenExternalUrl: (url: string) => void;
  onThreadDetailLoaded?: (
    threadId: string,
    detail: {
      bodyText: string;
      attachments: AulaAttachment[];
      isSensitive403: boolean;
    },
  ) => void;
}): Promise<{ ok: boolean; refreshed?: boolean; error?: string }> {
  const cleanUrl = params.url.trim();
  if (!cleanUrl) {
    return { ok: false, error: "Mangler link til filen." };
  }
  if (
    !isAulaAuthenticatedMediaUrl(cleanUrl) ||
    !params.bridge.openAulaAttachment ||
    params.mode === "demo"
  ) {
    params.onOpenExternalUrl(cleanUrl);
    return { ok: true };
  }

  const reqBase = {
    fileName: params.fileName,
    mimeType: params.mimeType,
  };
  let res = await params.bridge.openAulaAttachment({
    url: cleanUrl,
    ...reqBase,
  });
  if (res.ok) return { ok: true };

  const shouldRetry =
    (res.status === 401 || res.status === 403 || res.status === 404) &&
    params.source.kind === "thread" &&
    Boolean(params.source.threadItem) &&
    params.sessionConnected;

  if (shouldRetry && params.source.threadItem) {
    const fresh = await fetchLiveThreadExpansion({
      bridge: params.bridge,
      source: params.source,
      apiVersion: params.apiVersion,
    });
    if (fresh.fetchedLive) {
      params.onThreadDetailLoaded?.(params.source.threadItem.threadId, {
        bodyText: fresh.bodyText,
        attachments: fresh.attachments,
        isSensitive403: fresh.isSensitive403,
      });
    }
    const matched = fresh.attachments.find(
      (a) =>
        (params.attId && a.id === params.attId) ||
        (params.fileName && a.name === params.fileName),
    );
    const retryUrl = matched?.url?.trim() || cleanUrl;
    res = await params.bridge.openAulaAttachment({
      url: retryUrl,
      ...reqBase,
    });
    if (res.ok) return { ok: true, refreshed: true };
  }

  return {
    ok: false,
    error:
      res.error || "Kunne ikke åbne filen fra Aula. Prøv at synkronisere igen.",
  };
}
