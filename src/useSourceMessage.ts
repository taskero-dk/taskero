import type { ExtractedAction } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  resolveHighlightSource,
  type SchoolDayHighlight,
} from "./aula/school-highlights.ts";
import {
  type AulaFocusRequest,
  type AulaJumpTarget,
  fetchLiveThreadExpansion,
  resolveActionSource,
  resolveJumpTargetForSelection,
  resolveLunchMenuSource,
  type SourceMessageView,
} from "./aula/source-message-lookup.ts";
import type { TaskeroBridge } from "./bridge/native-bridge.ts";
import type { AulaSubTabId } from "./components/AulaChannelsTab.tsx";
import type {
  AulaAttachment,
  LunchMenuNote,
  TaskeroAppState,
} from "./types.ts";

export function useLiveSourceDetail(params: {
  source: SourceMessageView | null;
  bridge: TaskeroBridge;
  mode: "demo" | "live";
  sessionConnected: boolean;
  apiVersion: number;
  onThreadDetailLoaded?: (
    threadId: string,
    detail: {
      bodyText: string;
      attachments: AulaAttachment[];
      isSensitive403: boolean;
    },
  ) => void;
}) {
  const { source, bridge, mode, sessionConnected, apiVersion } = params;
  const [bodyText, setBodyText] = useState("");
  const [attachments, setAttachments] = useState<AulaAttachment[]>([]);
  const [isSensitive403, setIsSensitive403] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailNote, setDetailNote] = useState<string | null>(null);

  useEffect(() => {
    if (!source) return;
    setBodyText(source.bodyText);
    setAttachments(source.attachments);
    setIsSensitive403(Boolean(source.isSensitive403));
    setDetailNote(null);

    const canFetchLive =
      source.kind === "thread" &&
      Boolean(source.threadItem) &&
      mode === "live" &&
      sessionConnected &&
      !source.isSensitive403;
    if (!canFetchLive || !source.threadItem) {
      setLoadingDetail(false);
      return;
    }

    let cancelled = false;
    setLoadingDetail(true);
    void fetchLiveThreadExpansion({ bridge, source, apiVersion }).then(
      (res) => {
        if (cancelled) return;
        setLoadingDetail(false);
        const err403 = Boolean(
          res.error && /\b403\b|forbidden|adgang/i.test(res.error),
        );
        const sensitive403 = res.isSensitive403 || err403;
        setBodyText(res.bodyText);
        setAttachments(res.attachments);
        setIsSensitive403(sensitive403);
        if (res.error) {
          setDetailNote(
            err403
              ? "Beskeden kan ikke hentes (403) - åbn i Aula for at læse den."
              : "Viser gemt besked — kunne ikke hente hele tråden.",
          );
        } else if (res.fetchedLive && source.threadItem) {
          params.onThreadDetailLoaded?.(source.threadItem.threadId, {
            bodyText: res.bodyText,
            attachments: res.attachments,
            isSensitive403: sensitive403,
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [source?.sourceKey, mode, sessionConnected, apiVersion]);

  return { bodyText, attachments, isSensitive403, loadingDetail, detailNote };
}

export function useSourceMessage(params: {
  state: TaskeroAppState;
  selectedChild: string;
  setSelectedChild: (child: string) => void;
  setTab: (tab: "overblik" | "aula" | "kalender" | "privatliv") => void;
  updateState: (updater: (prev: TaskeroAppState) => TaskeroAppState) => void;
}) {
  const { state, selectedChild, setSelectedChild, setTab, updateState } =
    params;
  const [sourceView, setSourceView] = useState<SourceMessageView | null>(null);
  const [childFilterNotice, setChildFilterNotice] = useState<string | null>(
    null,
  );
  const [aulaSubTab, setAulaSubTab] = useState<AulaSubTabId>("ugeplaner");
  const [aulaFocusRequest, setAulaFocusRequest] =
    useState<AulaFocusRequest | null>(null);
  const focusSeqRef = useRef(0);

  function applyChildFilter(nextChild: string) {
    if (nextChild === selectedChild) return;
    setSelectedChild(nextChild);
    setChildFilterNotice(
      nextChild === "ALL"
        ? "Børnefilter blev skiftet til Alle børn for at vise kilden."
        : `Børnefilter blev skiftet til ${nextChild}.`,
    );
  }

  function jumpToAula(target: AulaJumpTarget) {
    const resolved =
      (sourceView
        ? resolveJumpTargetForSelection(sourceView, selectedChild)
        : null) ?? target;
    focusSeqRef.current += 1;
    setSourceView(null);
    setAulaFocusRequest({ ...resolved, seq: focusSeqRef.current });
    setAulaSubTab(resolved.subTab);
    if (resolved.nextSelectedChild) {
      applyChildFilter(resolved.nextSelectedChild);
    } else {
      setChildFilterNotice(null);
    }
    setTab("aula");
  }

  function handleThreadDetailLoaded(
    threadId: string,
    detail: {
      bodyText: string;
      attachments: AulaAttachment[];
      isSensitive403: boolean;
    },
  ) {
    updateState((prev) => {
      const existing = prev.threads.find((t) => t.threadId === threadId);
      if (!existing) return prev;
      const sameUrls =
        existing.attachments.map((a) => a.url).join("|") ===
        detail.attachments.map((a) => a.url).join("|");
      if (
        existing.bodyText === detail.bodyText &&
        existing.attachments.length === detail.attachments.length &&
        sameUrls &&
        existing.isSensitive403 === detail.isSensitive403
      ) {
        return prev;
      }
      return {
        ...prev,
        threads: prev.threads.map((t) =>
          t.threadId === threadId
            ? {
                ...t,
                bodyText: detail.bodyText,
                attachments: detail.attachments,
                isSensitive403: detail.isSensitive403,
              }
            : t,
        ),
      };
    });
  }

  return {
    sourceView,
    childFilterNotice,
    dismissChildFilterNotice: () => setChildFilterNotice(null),
    openDirectSource: (source: SourceMessageView) => setSourceView(source),
    closeSourceView: () => setSourceView(null),
    aulaSubTab,
    aulaFocusRequest,
    clearAulaFocus: () => setAulaFocusRequest(null),
    handleChangeAulaSubTab: (next: AulaSubTabId) => {
      setAulaFocusRequest((prev) => (prev?.subTab === next ? prev : null));
      setAulaSubTab(next);
    },
    openSfoForChild: (childName: string) => {
      applyChildFilter(childName);
      setAulaFocusRequest(null);
      setAulaSubTab("sfo");
      setTab("aula");
    },
    openMenuSource: (menu: LunchMenuNote) => {
      setSourceView(resolveLunchMenuSource(state, menu, selectedChild));
    },
    openActionSource: (action: ExtractedAction) => {
      const resolved = resolveActionSource(state, action, selectedChild);
      if (resolved) setSourceView(resolved);
    },
    canOpenActionSource: (action: ExtractedAction) =>
      resolveActionSource(state, action, selectedChild) !== null,
    openHighlightSource: (highlight: SchoolDayHighlight) => {
      const resolved = resolveHighlightSource(state, highlight, selectedChild);
      if (resolved) {
        setSourceView(resolved);
        return;
      }
      if (highlight.child?.trim()) {
        applyChildFilter(highlight.child);
      }
      setAulaFocusRequest(null);
      setAulaSubTab(highlight.source === "skema" ? "skema" : "ugeplaner");
      setTab("aula");
    },
    jumpToAula,
    handleThreadDetailLoaded,
  };
}
