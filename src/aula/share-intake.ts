import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaAttachment, TaskeroAppState } from "../types.ts";
import { processManualIntake } from "./sync-engine.ts";

export interface IncomingSharePayload {
  uri?: string;
  mimeType?: string;
  fileName?: string;
  text?: string;
}

export async function resolveIncomingShareText(
  bridge: TaskeroBridge,
  payload: IncomingSharePayload,
): Promise<string | null> {
  if (payload.uri) {
    const res = await bridge.extractImageOrPdfText({
      sourceUri: payload.uri,
      mimeType: payload.mimeType || "image/jpeg",
      fileName: payload.fileName,
    });
    return res.ok ? res.text : (payload.text ?? "");
  }
  return payload.text ?? null;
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
