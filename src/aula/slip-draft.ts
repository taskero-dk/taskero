import {
  type ActionSource,
  buildImageExtractionPrompt,
  buildSmsRsvpHref,
  dedupeActions,
  type ExtractedAction,
  extractHeuristicActions,
  hashContent,
  isLlmNoiseAction,
  LEAD_DAYS_BY_TYPE,
  normalizeLlmOutput,
  normalizeOcrText,
} from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, TaskeroAppState } from "../types.ts";
import { getIsoWeekString } from "./aula-text-utils.ts";
import {
  actionToDraft,
  combineTimeAndAddress,
  createBlankSlipDraft,
  inferSlipChild,
  type SlipDraftItem,
  splitTimeAndAddress,
} from "./slip-draft-helpers.ts";
import {
  buildCalendarEventsFromState,
  savePersistedStateAsync,
  syncWidgetAndNotifications,
} from "./sync-engine.ts";

export {
  combineTimeAndAddress,
  createBlankSlipDraft,
  type SlipDraftItem,
  splitTimeAndAddress,
};

export interface ExtractSlipDraftsParams {
  bridge: TaskeroBridge;
  text: string;
  child?: string;
  children?: AulaChild[];
  todayIso: string;
  useGemma?: boolean;
  source?: ActionSource;
}

export interface ExtractSlipDraftsResult {
  drafts: SlipDraftItem[];
  normalizedOcrText: string;
  engineLabel: string;
  fallbackBlankUsed: boolean;
}

export async function extractSlipDrafts(
  params: ExtractSlipDraftsParams,
): Promise<ExtractSlipDraftsResult> {
  const trimmed = params.text.trim();
  const source: ActionSource = params.source ?? "photo";
  const includePast = source === "photo";
  if (!trimmed) {
    return {
      drafts: [],
      normalizedOcrText: "",
      engineLabel: "Ingen tekst",
      fallbackBlankUsed: false,
    };
  }

  let canUseGemma = params.useGemma;
  if (canUseGemma === undefined) {
    const info = await params.bridge.getDeviceInfo();
    canUseGemma = Boolean(info.modelPath);
  }

  const weekIso = getIsoWeekString(new Date(`${params.todayIso}T12:00:00Z`));
  const weekNum = weekIso.split("-W")[1] ?? "";
  const weekLabel = weekNum ? `uge ${Number(weekNum)}` : weekIso;

  let normalizedOcrText =
    source === "photo" ? normalizeOcrText(trimmed) : trimmed;
  const slipChild =
    !params.child?.trim() && params.children?.length
      ? inferSlipChild(normalizedOcrText, params.children)
      : undefined;
  const effectiveChild = params.child?.trim() || slipChild || undefined;

  let llmActions: ExtractedAction[] = [];
  let engineLabel = "Dansk Hybrid-motor";

  if (canUseGemma) {
    try {
      const prompt = `${buildImageExtractionPrompt({
        today: params.todayIso,
        weekLabel,
      })}\n\nSEDLENS OCR-TEKST:\n${normalizedOcrText.slice(0, 2400)}`;
      const llmRes = await params.bridge.runLocalGemmaPrompt(prompt);
      if (llmRes.available && llmRes.output) {
        const normalized = normalizeLlmOutput(llmRes.output, {
          today: params.todayIso,
          child: effectiveChild,
          source,
          sourceText: source === "photo" ? normalizedOcrText : undefined,
          includePast,
        });
        if (!normalizedOcrText && normalized.ocrText?.trim()) {
          normalizedOcrText =
            source === "photo"
              ? normalizeOcrText(normalized.ocrText.trim())
              : normalized.ocrText.trim();
        }
        llmActions = normalized.actions.filter(
          (item) => !isLlmNoiseAction(item),
        );
        engineLabel = llmRes.modelName
          ? `Lokal AI (${llmRes.modelName})`
          : "Lokal AI + Dansk Hybrid";
      }
    } catch {
      // Fall back to deterministic Danish heuristic parser on local AI timeout/error
    }
  }

  const heuristicActions = extractHeuristicActions(normalizedOcrText, {
    today: params.todayIso,
    child: effectiveChild,
    source,
    includePast,
  });

  const combined = dedupeActions([...heuristicActions, ...llmActions]);

  if (combined.length === 0) {
    return {
      drafts: [
        createBlankSlipDraft({
          child: effectiveChild,
          text: normalizedOcrText,
          source,
        }),
      ],
      normalizedOcrText,
      engineLabel,
      fallbackBlankUsed: true,
    };
  }

  const distinctDates = new Set(combined.map((a) => a.date).filter(Boolean));
  const allowTextFallback = combined.length === 1 || distinctDates.size <= 1;

  return {
    drafts: combined.map((action, idx) => {
      const perDraftChild =
        action.child ||
        effectiveChild ||
        (params.children?.length
          ? inferSlipChild(`${action.title}\n${action.quote}`, params.children)
          : undefined);
      return actionToDraft(
        action,
        idx,
        normalizedOcrText,
        allowTextFallback,
        perDraftChild,
      );
    }),
    normalizedOcrText,
    engineLabel,
    fallbackBlankUsed: false,
  };
}

export function draftsToConfirmedActions(
  drafts: SlipDraftItem[],
): ExtractedAction[] {
  const confirmed: ExtractedAction[] = [];
  for (const draft of drafts) {
    const title = draft.title.trim();
    if (!title) continue;
    const date = draft.date?.trim() || null;
    const deadline = draft.deadline?.trim() || null;
    const child = draft.child.trim() || undefined;
    const timePlace = combineTimeAndAddress(draft.timeText, draft.address);
    const rsvpPhone = draft.rsvpPhone.trim() || null;
    const mobilePayBox = draft.mobilePayBox.trim() || null;
    const parsedNum = Number(
      draft.amountDkk.replace(",", ".").replace(/[^\d.]/g, ""),
    );
    const amountDkk =
      draft.amountDkk.trim() && Number.isFinite(parsedNum) && parsedNum > 0
        ? Math.round(parsedNum)
        : null;
    const url = draft.url.trim() || null;
    const quote = draft.quote.trim() || title;

    const action: ExtractedAction = {
      id: hashContent(
        `${child ?? ""}|${draft.source}|${date ?? ""}|${deadline ?? ""}|${title}|${timePlace ?? ""}`,
      ),
      source: draft.source,
      date,
      deadline,
      type: draft.type,
      title,
      timePlace,
      rsvpPhone,
      mobilePayBox,
      amountDkk,
      url,
      quote,
      prepLeadDays: LEAD_DAYS_BY_TYPE[draft.type],
      smsRsvpHref: buildSmsRsvpHref(rsvpPhone, title, date),
    };
    if (child) action.child = child;
    confirmed.push(action);
  }
  return confirmed;
}

export async function commitConfirmedSlipActions(params: {
  state: TaskeroAppState;
  bridge: TaskeroBridge;
  drafts: SlipDraftItem[];
  todayIso: string;
  demoOnly?: boolean;
}): Promise<{ nextState: TaskeroAppState; added: ExtractedAction[] }> {
  const confirmed = draftsToConfirmedActions(params.drafts);
  if (confirmed.length === 0) {
    return { nextState: params.state, added: [] };
  }

  const confirmedIds = new Set(confirmed.map((a) => a.id));
  const nextManual = [
    ...confirmed,
    ...params.state.manualActions.filter((m) => !confirmedIds.has(m.id)),
  ];
  const nextActions = dedupeActions([
    ...confirmed,
    ...params.state.actions.filter((a) => !confirmedIds.has(a.id)),
  ]);

  let calendarNote = params.state.lastCalendarSyncResult;
  const nextState: TaskeroAppState = {
    ...params.state,
    manualActions: nextManual,
    actions: nextActions,
    diagnostics: {
      ...params.state.diagnostics,
      logLines: [
        `[${params.todayIso}] Bekræftede seddel: ${confirmed.length} handlinger tilføjet`,
        ...params.state.diagnostics.logLines,
      ].slice(0, 20),
    },
  };

  if (params.demoOnly) {
    return { nextState, added: confirmed };
  }

  if (nextState.autoCalendarSync && nextState.selectedCalendarId) {
    const calRes = await params.bridge.syncActionsToCalendar({
      calendarId: nextState.selectedCalendarId,
      events: buildCalendarEventsFromState(nextState),
    });
    if (calRes.ok) {
      calendarNote = `Synkroniseret ${calRes.upserted} kalenderposter`;
    } else if (calRes.error) {
      calendarNote = calRes.error;
    }
    nextState.lastCalendarSyncResult = calendarNote;
  }

  nextState.notifiedActionKeys = await syncWidgetAndNotifications(
    nextState,
    params.bridge,
    params.todayIso,
    false,
  );
  await savePersistedStateAsync(nextState);
  return { nextState, added: confirmed };
}
