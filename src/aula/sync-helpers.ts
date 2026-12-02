import {
  addDaysIso,
  buildImageExtractionPrompt,
  buildTomorrowSummary,
  dedupeActions,
  type ExtractedAction,
  extractHeuristicActions,
  isLlmNoiseAction,
  normalizeLlmOutput,
  resolveActionCompletionKind,
} from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { CalendarUpsertItem, TaskeroAppState } from "../types.ts";
import {
  getCopenhagenClockParts,
  resolveFocusDayIso,
} from "./circadian-rhythm.ts";
import { filterActionsWithNoiseProfile } from "./noise-learning.ts";
import { savePersistedState } from "./sync-state-persistence.ts";

export {
  CURRENT_ATTRIBUTION_SCHEMA_VERSION,
  consumePendingSchemaResync,
  loadPersistedState,
  parseHydratedState,
  saveLocalStateOnly,
  savePersistedState,
  savePersistedStateAsync,
  stripDemoManualActions,
  todayInCopenhagen,
} from "./sync-state-persistence.ts";

const LEADING_TIME_ONLY_RE =
  /^(?:heldags|kl\.?\s*\d{1,2}(?:[:.]\d{2})?(?:\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?\d{1,2}(?:[:.]\d{2})?)?|\d{1,2}[:.]\d{2}(?:\s*(?:[-–—]|til)\s*\d{1,2}[:.]\d{2})?)/i;

function sanitizeCalendarLocation(
  timePlace: string | null | undefined,
): string | null {
  const trimmed = timePlace?.trim() ?? "";
  if (!trimmed) return null;
  const remainder = trimmed
    .replace(LEADING_TIME_ONLY_RE, "")
    .replace(/^[\s,·|–—-]+|[\s,·|–—-]+$/g, "");
  return remainder ? trimmed : null;
}

export function buildCalendarEventsFromState(
  state: TaskeroAppState,
): CalendarUpsertItem[] {
  const items: CalendarUpsertItem[] = [];
  const { visible } = filterActionsWithNoiseProfile(
    state.actions,
    state.noiseProfile,
  );
  for (const action of visible) {
    const prefix = action.child ? `${action.child}: ` : "";
    const descParts = [action.quote];
    if (action.amountDkk !== null)
      descParts.push(`Beløb: ${action.amountDkk} kr.`);
    if (action.mobilePayBox)
      descParts.push(`MobilePay: ${action.mobilePayBox}`);
    if (action.rsvpPhone) descParts.push(`SU tlf: ${action.rsvpPhone}`);
    if (action.url) descParts.push(`Link: ${action.url}`);
    const description = descParts.join("\n");
    const safeLocation = sanitizeCalendarLocation(action.timePlace);

    if (action.date) {
      items.push({
        externalId: `taskero:${action.id}`,
        title: `${prefix}${action.title}`,
        description,
        location: safeLocation,
        startIso: action.date,
        endIso: null,
        allDay: true,
        reminderDaysBefore: action.prepLeadDays,
      });
    }
    if (action.deadline && action.deadline !== action.date) {
      items.push({
        externalId: `taskero:${action.id}:deadline`,
        title: `Frist: ${prefix}${action.title}`,
        description,
        location: safeLocation,
        startIso: action.deadline,
        endIso: null,
        allDay: true,
        reminderDaysBefore: 1,
      });
    }
  }

  for (const m of state.meetings.filter((x) => x.booked)) {
    items.push({
      externalId: `taskero:meeting:${m.id}`,
      title: `${m.childName}: ${m.title}`,
      description: m.teacher ? `Lærer: ${m.teacher}` : "Skole-hjem-samtale",
      location: m.location,
      startIso: m.startIso,
      endIso: m.endIso,
      allDay: false,
      reminderDaysBefore: 1,
    });
  }

  return items;
}

const isDueParentType = (a: ExtractedAction) =>
  a.type === "betaling" || a.type === "svarfrist" || a.type === "foedselsdag";

function matchesDateWindow(
  a: ExtractedAction,
  startIso: string,
  endIso: string,
): boolean {
  return (
    (a.date !== null && a.date >= startIso && a.date <= endIso) ||
    (a.deadline !== null && a.deadline >= startIso && a.deadline <= endIso)
  );
}

export async function syncWidgetAndNotifications(
  state: TaskeroAppState,
  bridge: TaskeroBridge,
  todayIso: string,
  notifyNew: boolean,
): Promise<string[]> {
  const checked = new Set(state.checkedActionIds);
  const { visible } = filterActionsWithNoiseProfile(
    state.actions,
    state.noiseProfile,
  );
  const pending = visible.filter((a) => !checked.has(a.id));
  const hour = Math.floor(getCopenhagenClockParts().minutesOfDay / 60);
  const focusIso = resolveFocusDayIso(todayIso, hour, {
    eveningWindowEnabled: state.eveningWindowEnabled,
  });
  const tomorrowIso = addDaysIso(todayIso, 1);
  const isFutureFocus = focusIso > todayIso;
  const isMultiDayFocus = focusIso > tomorrowIso;
  const focusStartIso = isFutureFocus ? tomorrowIso : todayIso;
  const focusPending = pending.filter(
    (a) =>
      matchesDateWindow(a, focusStartIso, focusIso) ||
      (isFutureFocus &&
        isDueParentType(a) &&
        matchesDateWindow(a, todayIso, focusIso)),
  );
  const widgetItems = (focusPending.length > 0 ? focusPending : pending)
    .slice(0, 4)
    .map((a) => ({
      id: a.id,
      label: `${a.child ? `${a.child}: ` : ""}${a.title}`,
      done: checked.has(a.id),
    }));

  const presenceLine =
    state.presence
      .filter((p) => p.statusCode !== 0 && p.statusCode !== 2)
      .map((p) => `${p.childName}: ${p.statusLabel}`)
      .join(" · ") || "Klar til skoletaske";
  const onlyNonPackingVisible =
    visible.length > 0 &&
    visible.every((a) => resolveActionCompletionKind(a) !== "pakket");
  const rawSubline = buildTomorrowSummary(
    pending,
    isMultiDayFocus ? addDaysIso(focusIso, -1) : todayIso,
  );
  const subline = isMultiDayFocus
    ? rawSubline
        .replace(/^I morgen:/, "Mandag:")
        .replace(/til i morgen\.$/, "til mandag.")
    : rawSubline;

  await bridge.updateHomeWidget({
    headline:
      focusPending.length > 0
        ? isMultiDayFocus
          ? `Forbered til mandag (${focusPending.length})`
          : isFutureFocus
            ? `Forbered i morgen (${focusPending.length})`
            : `I dag (${focusPending.length})`
        : pending.length > 0
          ? `${pending.length} skole-opgaver`
          : onlyNonPackingVisible
            ? "Alt klaret ✓"
            : "Alt pakket ✓",
    subline,
    presenceLine,
    pendingCount: pending.length,
    items: widgetItems,
  });

  if (!notifyNew) return state.notifiedActionKeys;

  const notifyTargetIso = isFutureFocus
    ? focusIso
    : resolveFocusDayIso(todayIso, 20, { eveningWindowEnabled: true });
  const notifyStartIso = isFutureFocus ? tomorrowIso : notifyTargetIso;
  const notifyPending = pending.filter(
    (a) =>
      matchesDateWindow(a, notifyStartIso, notifyTargetIso) ||
      (isFutureFocus &&
        isDueParentType(a) &&
        matchesDateWindow(a, todayIso, notifyTargetIso)),
  );
  const daySuffix = notifyTargetIso > tomorrowIso ? "mandag" : "i morgen";
  const notified = new Set(state.notifiedActionKeys);
  for (const item of notifyPending.slice(0, 2)) {
    const nKey = `${notifyTargetIso}|${item.id}`;
    if (notified.has(nKey)) continue;
    const kind = resolveActionCompletionKind(item);
    const childTag = item.child ? ` (${item.child})` : "";
    const title =
      kind === "pakket"
        ? `🎒 Forbered til ${daySuffix}${childTag}`
        : kind === "set"
          ? `📌 Godt at vide til ${daySuffix}${childTag}`
          : `📋 Husk inden ${daySuffix}${childTag}`;
    const body =
      kind === "pakket" && item.child
        ? `${item.title} i ${item.child}s taske`
        : item.title;
    await bridge.postPackNotification({
      id: item.id,
      title,
      body,
      actionId: item.id,
    });
    notified.add(nKey);
  }
  return [...notified].slice(-80);
}

export async function processManualIntake(params: {
  state: TaskeroAppState;
  bridge: TaskeroBridge;
  text: string;
  child?: string;
  todayIso: string;
  useGemma?: boolean;
}): Promise<{ nextState: TaskeroAppState; extracted: ExtractedAction[] }> {
  let extracted: ExtractedAction[] = [];

  if (params.useGemma && params.text.trim()) {
    const prompt = `${buildImageExtractionPrompt({
      today: params.todayIso,
      weekLabel: "aktuel uge",
    })}\n\nOCR:\n${params.text.slice(0, 2400)}`;
    try {
      const gemma = await params.bridge.runLocalGemmaPrompt(prompt);
      if (gemma.available && gemma.output) {
        const norm = normalizeLlmOutput(gemma.output, {
          today: params.todayIso,
          child: params.child,
          source: "photo",
        });
        if (!norm.parseError) {
          const clean = norm.actions.filter((a) => !isLlmNoiseAction(a));
          if (clean.length > 0) extracted = clean;
        }
      }
    } catch {
      // Fall back to deterministic Danish heuristic parser on local AI timeout/error
    }
  }

  if (extracted.length === 0) {
    extracted = extractHeuristicActions(params.text, {
      today: params.todayIso,
      child: params.child,
      source: "photo",
    });
  }

  const manualActions = dedupeActions([
    ...extracted,
    ...params.state.manualActions,
  ]);
  const actions = dedupeActions([...extracted, ...params.state.actions]);
  const nextState: TaskeroAppState = {
    ...params.state,
    manualActions,
    actions,
    diagnostics: {
      ...params.state.diagnostics,
      logLines: [
        `[${params.todayIso}] Scanned seddel/PDF: ${extracted.length} handlinger fundet`,
        ...params.state.diagnostics.logLines,
      ].slice(0, 20),
    },
  };

  nextState.notifiedActionKeys = await syncWidgetAndNotifications(
    nextState,
    params.bridge,
    params.todayIso,
    false,
  );
  savePersistedState(nextState);
  return { nextState, extracted };
}

/** Applies dark/light theme preference to DOM, color-scheme meta, and v2 localStorage. */
export function applyUiThemePreference(isDark: boolean): void {
  const mode = isDark ? "dark" : "light";
  if (typeof document !== "undefined") {
    document.documentElement.classList.toggle("dark", isDark);
    document.documentElement.style.colorScheme = mode;
    document
      .getElementById("taskero-color-scheme")
      ?.setAttribute("content", mode);
  }
  if (typeof localStorage !== "undefined") {
    localStorage.setItem("taskero-mobile-theme-v2", mode);
  }
}

const PARENT_HERO_LABELS = {
  betaling: ["betaling", "betalinger"],
  svarfrist: ["svarfrist", "svarfrister"],
  foedselsdag: ["fødselsdag", "fødselsdage"],
} as const;

/** Combines focus preview items with due parent tasks in `[todayIso..focusIso]` and formats Hero headline. */
export function resolveHeroFocusSummary({
  baseItems,
  pendingActions,
  doneActions,
  doneBaseCount,
  todayIso,
  focusIso,
  dayLabel,
}: {
  baseItems: ExtractedAction[];
  pendingActions: ExtractedAction[];
  doneActions?: ExtractedAction[];
  doneBaseCount: number;
  todayIso: string;
  focusIso: string;
  dayLabel: string;
}) {
  const isFuture = focusIso > todayIso;
  const baseIds = new Set(baseItems.map((a) => a.id));
  const isDueInWin = (a: ExtractedAction) =>
    isDueParentType(a) && matchesDateWindow(a, todayIso, focusIso);
  const combined = isFuture
    ? [
        ...baseItems,
        ...pendingActions.filter((a) => !baseIds.has(a.id) && isDueInWin(a)),
      ]
    : baseItems;
  const dueParents = combined.filter(isDueParentType);
  const doneForFocus =
    doneBaseCount > 0 || !isFuture
      ? doneBaseCount
      : (doneActions ?? []).filter(isDueInWin).length;
  const first = combined[0]?.type;
  const parentKey =
    first &&
    first in PARENT_HERO_LABELS &&
    combined.every((a) => a.type === first)
      ? (first as keyof typeof PARENT_HERO_LABELS)
      : null;
  const headline =
    combined.length === 0
      ? doneForFocus === 0
        ? `Intet særligt ${dayLabel}`
        : !isFuture
          ? "Alt til i dag er klaret 🎉"
          : focusIso === addDaysIso(todayIso, 1)
            ? "Alt er parat til i morgen 🎉"
            : "Alt er parat til næste skoledag 🎉"
      : dueParents.length === combined.length
        ? parentKey
          ? `${combined.length} ${combined.length === 1 ? PARENT_HERO_LABELS[parentKey][0] : PARENT_HERO_LABELS[parentKey][1]} ${dayLabel}`
          : `${combined.length} betaling / svarfrist ${dayLabel}`
        : `${combined.length} ${combined.length === 1 ? "vigtig" : "vigtige"} ${dayLabel}`;
  const mixedParentNote =
    dueParents.length > 0 && dueParents.length < combined.length
      ? ` · ${dueParents.length} betaling / svarfrist`
      : "";
  return {
    visible: combined.slice(0, 3),
    overflow: combined.slice(3),
    headline,
    mixedParentNote,
  };
}
