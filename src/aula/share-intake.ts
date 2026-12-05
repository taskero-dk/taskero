import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaAttachment, TaskeroAppState } from "../types.ts";
import { processManualIntake } from "./sync-engine.ts";

export interface IncomingSharePayload {
  uri?: string;
  mimeType?: string;
  fileName?: string;
  text?: string;
}

export interface IncomingShareResolution {
  text: string;
  error?: string;
}

const SHARE_ERROR_TAG = "\n__TASKERO_SHARE_ERR__:";

/** Encodes a share OCR error onto sourceLabel so AppModalsHost passes it unchanged. */
export function encodeShareSourceLabel(label: string, error?: string): string {
  return error?.trim() ? `${label}${SHARE_ERROR_TAG}${error.trim()}` : label;
}

/** Decodes an optional encoded share OCR error from IntakeModal's sourceLabel. */
export function decodeShareSourceLabel(raw?: string): {
  label: string;
  error: string | null;
} {
  if (!raw) return { label: "", error: null };
  const idx = raw.indexOf(SHARE_ERROR_TAG);
  if (idx < 0) return { label: raw, error: null };
  return {
    label: raw.slice(0, idx),
    error: raw.slice(idx + SHARE_ERROR_TAG.length).trim() || null,
  };
}

/** Resolves initial error/status banner when IntakeModal opens. */
export function resolveIntakeInitialBanner(
  initialText: string,
  sourceLabel?: string,
  initialError?: string,
): { error: string | null; statusMsg: string | null } {
  const decoded = decodeShareSourceLabel(sourceLabel);
  const shareErr = initialError?.trim() || decoded.error;
  if (shareErr) return { error: shareErr, statusMsg: null };
  if (decoded.label && !initialText.trim()) {
    return {
      error: `${decoded.label} - Ingen læsbar tekst fundet. Prøv et nyt foto eller skriv teksten her.`,
      statusMsg: null,
    };
  }
  return {
    error: null,
    statusMsg: decoded.label ? `${decoded.label} · Klar til gennemgang` : null,
  };
}

/** Reads a picked File into a raw base64 string (without data-URL prefix). */
export function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const raw = typeof reader.result === "string" ? reader.result : "";
      const comma = raw.indexOf(",");
      resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
    };
    reader.onerror = () => reject(new Error("Kunne ikke læse fil"));
    reader.readAsDataURL(file);
  });
}

export type OcrOutcome =
  | { ok: true; text: string; statusMsg: string }
  | { ok: false; cancelled?: boolean; error: string };

/** Captures a camera photo and extracts OCR text via the native bridge. */
export async function capturePhotoOcr(
  bridge: TaskeroBridge,
): Promise<OcrOutcome> {
  try {
    const shot = await bridge.capturePhotoFromCamera?.();
    if (!shot?.ok || shot.cancelled || !shot.uri) {
      return shot?.cancelled
        ? { ok: false, cancelled: true, error: "" }
        : { ok: false, error: shot?.error ?? "Kamera kunne ikke åbnes" };
    }
    const res = await bridge.extractImageOrPdfText({
      sourceUri: shot.uri,
      mimeType: shot.mimeType ?? "image/jpeg",
      fileName: shot.fileName ?? "seddel.jpg",
    });
    if (!res.ok || !res.text.trim()) {
      return {
        ok: false,
        error: res.error ?? "Ingen læsbar tekst fundet på billedet",
      };
    }
    return {
      ok: true,
      text: res.text,
      statusMsg: `Foto scannet med ${res.engine}`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Foto-OCR fejlede",
    };
  }
}

/** Reads a picked image/PDF file and extracts OCR text via the native bridge. */
export async function pickFileOcr(
  bridge: TaskeroBridge,
  file: File,
): Promise<OcrOutcome> {
  try {
    const res = await bridge.extractImageOrPdfText({
      base64Data: await readFileAsBase64(file),
      mimeType: file.type || "image/jpeg",
      fileName: file.name,
    });
    if (!res.ok || !res.text.trim()) {
      return {
        ok: false,
        error: res.error ?? "Kunne ikke udtrække tekst fra filen",
      };
    }
    return {
      ok: true,
      text: res.text,
      statusMsg: `Scannet med ${res.engine} (${res.pages} ${res.pages === 1 ? "side" : "sider"})`,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "OCR fejlede",
    };
  }
}

export async function resolveIncomingShareText(
  bridge: TaskeroBridge,
  payload: IncomingSharePayload,
): Promise<IncomingShareResolution | null> {
  if (payload.uri) {
    try {
      const res = await bridge.extractImageOrPdfText({
        sourceUri: payload.uri,
        mimeType: payload.mimeType || "image/jpeg",
        fileName: payload.fileName,
      });
      if (res.ok && res.text.trim()) return { text: res.text };
      if (payload.text?.trim()) return { text: payload.text };
      return {
        text: "",
        error:
          res.error?.trim() ||
          "Ingen læsbar tekst fundet på det delte billede eller PDF.",
      };
    } catch (err) {
      if (payload.text?.trim()) return { text: payload.text };
      return {
        text: "",
        error:
          err instanceof Error
            ? err.message
            : "Kunne ikke aflæse tekst fra det delte billede.",
      };
    }
  }
  return payload.text !== undefined ? { text: payload.text } : null;
}

export async function extractAttachmentOcrText(
  bridge: TaskeroBridge,
  att: AulaAttachment,
): Promise<{ ok: true; text: string } | { ok: false; error: string }> {
  if (att.ocrText?.trim()) {
    return { ok: true, text: att.ocrText.trim() };
  }
  const ocr = await bridge.extractImageOrPdfText({
    remoteUrl: att.url,
    mimeType: att.kind === "pdf" ? "application/pdf" : "image/jpeg",
    fileName: att.name,
  });
  if (!ocr.ok || !ocr.text.trim()) {
    return {
      ok: false,
      error: ocr.error ?? `Kunne ikke læse ${att.name}`,
    };
  }
  return { ok: true, text: ocr.text.trim() };
}

export async function scanAulaAttachmentToState(params: {
  bridge: TaskeroBridge;
  state: TaskeroAppState;
  att: AulaAttachment;
  child?: string;
  todayIso: string;
}): Promise<
  { ok: true; nextState: TaskeroAppState } | { ok: false; error: string }
> {
  const ocr = await extractAttachmentOcrText(params.bridge, params.att);
  if (!ocr.ok) {
    return ocr;
  }
  const { nextState } = await processManualIntake({
    state: params.state,
    bridge: params.bridge,
    text: ocr.text,
    child: params.child,
    todayIso: params.todayIso,
  });
  return { ok: true, nextState };
}
