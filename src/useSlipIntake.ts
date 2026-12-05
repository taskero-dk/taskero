import { useRef, useState } from "preact/hooks";
import {
  encodeShareSourceLabel,
  extractAttachmentOcrText,
  type IncomingSharePayload,
  resolveIncomingShareText,
} from "./aula/share-intake.ts";
import {
  commitConfirmedSlipActions,
  type ExtractSlipDraftsResult,
  extractSlipDrafts,
  type SlipDraftItem,
} from "./aula/slip-draft.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import type { AulaAttachment, TaskeroAppState } from "./types.ts";

export interface UseSlipIntakeParams {
  bridge: TaskeroBridge;
  getState: () => TaskeroAppState;
  todayIso: string;
  isEntitled?: () => boolean;
  isDemoPreview?: () => boolean;
  requireEntitlement: () => boolean;
  applyState: (next: TaskeroAppState) => void;
  setBannerError: (msg: string | null) => void;
  onConfirmed?: () => void;
}

export function resolveSlipAccess(
  p: Pick<
    UseSlipIntakeParams,
    "isEntitled" | "isDemoPreview" | "requireEntitlement"
  >,
): { allowed: boolean; demoOnly: boolean } {
  if (p.isEntitled?.()) {
    return { allowed: true, demoOnly: false };
  }
  if (p.isDemoPreview?.()) {
    return { allowed: true, demoOnly: true };
  }
  return { allowed: p.requireEntitlement(), demoOnly: false };
}

export function useSlipIntake(params: UseSlipIntakeParams) {
  const [intakeOpen, setIntakeOpen] = useState(false);
  const [intakeInitialText, setIntakeInitialText] = useState("");
  const [intakeSourceLabel, setIntakeSourceLabel] = useState("");
  const [intakeDefaultChild, setIntakeDefaultChild] = useState("");
  const [intakeAutoExtract, setIntakeAutoExtract] = useState(false);
  const [intakeError, setIntakeError] = useState<string | null>(null);
  const [intakeRequestNonce, setIntakeRequestNonce] = useState(0);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  function bumpOpen(opts: {
    text: string;
    sourceLabel: string;
    child?: string;
    autoExtract: boolean;
    error?: string;
  }) {
    setIntakeInitialText(opts.text);
    setIntakeSourceLabel(encodeShareSourceLabel(opts.sourceLabel, opts.error));
    setIntakeDefaultChild(opts.child ?? "");
    setIntakeAutoExtract(opts.autoExtract);
    setIntakeError(opts.error ?? null);
    setIntakeRequestNonce((n) => n + 1);
    setIntakeOpen(true);
  }

  return {
    intakeOpen,
    intakeInitialText,
    intakeSourceLabel,
    intakeDefaultChild,
    intakeAutoExtract,
    intakeError,
    intakeRequestNonce,
    openBlankIntake() {
      bumpOpen({
        text: "",
        sourceLabel: "",
        child: "",
        autoExtract: false,
      });
    },
    closeIntake() {
      setIntakeOpen(false);
    },
    async handleIncomingShare(payload: IncomingSharePayload) {
      const p = paramsRef.current;
      const resolved = await resolveIncomingShareText(p.bridge, payload);
      if (resolved === null) return;
      const label = payload.fileName
        ? `Delt fil: ${payload.fileName}`
        : "Delt til Taskero";
      bumpOpen({
        text: resolved.text,
        sourceLabel: label,
        autoExtract: Boolean(resolved.text.trim()),
        error: resolved.error,
      });
    },
    async handleScanAttachment(att: AulaAttachment, child?: string) {
      const p = paramsRef.current;
      if (!p.requireEntitlement()) return;
      p.setBannerError(null);
      const ocr = await extractAttachmentOcrText(p.bridge, att);
      if (!ocr.ok) {
        p.setBannerError(ocr.error);
        return;
      }
      bumpOpen({
        text: ocr.text,
        sourceLabel: `Bilag: ${att.name}`,
        child,
        autoExtract: true,
      });
    },
    async handleExtractSlipDrafts(
      text: string,
      childName?: string,
    ): Promise<ExtractSlipDraftsResult> {
      const p = paramsRef.current;
      const access = resolveSlipAccess(p);
      if (!access.allowed) {
        throw new Error(
          "Log ind med en aktiv Taskero-konto for at bruge seddel-skanning.",
        );
      }
      const info = await p.bridge.getDeviceInfo();
      return extractSlipDrafts({
        bridge: p.bridge,
        text,
        child: childName || undefined,
        children: p.getState().children,
        todayIso: p.todayIso,
        useGemma: Boolean(info.modelPath),
        source: "photo",
      });
    },
    async handleConfirmSlipDrafts(drafts: SlipDraftItem[]): Promise<number> {
      const p = paramsRef.current;
      const access = resolveSlipAccess(p);
      if (!access.allowed) return 0;
      const { nextState, added } = await commitConfirmedSlipActions({
        state: p.getState(),
        bridge: p.bridge,
        drafts,
        todayIso: p.todayIso,
        demoOnly: access.demoOnly,
      });
      if (added.length > 0) {
        p.applyState(nextState);
        p.onConfirmed?.();
      }
      return added.length;
    },
  };
}
