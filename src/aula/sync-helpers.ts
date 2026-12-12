import {
  addDaysIso,
  buildImageExtractionPrompt,
  buildTomorrowSummary,
  dedupeActions,
  type ExtractedAction,
  extractHeuristicActions,
  isLlmNoiseAction,
  isPlausibleDotTimeRange,
  normalizeLlmOutput,
} from "skole-parser";
import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import { withProjectedManualReminders } from "../manual/manual-reminders-projector.ts";
import type { CalendarUpsertItem, TaskeroAppState } from "../types.ts";
import {
  expandDualDateMilestones,
  formatMilestoneShortTitle,
  isMilestoneChecked,
  resolveMilestoneCompletionKind,
} from "./action-milestones.ts";
import {
  getCopenhagenClockParts,
  resolveFocusDayIso,
} from "./circadian-rhythm.ts";
import {
  isDueParentAction,
  matchesActionDateWindow,
  resolveHeroFocusSummary,
} from "./hero-card-helpers.ts";
import { filterActionsWithNoiseProfile } from "./noise-learning.ts";
import {
  savePersistedState,
  todayInCopenhagen,
} from "./sync-state-persistence.ts";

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
export { resolveHeroFocusSummary };

const LEADING_TIME_ONLY_RE =
  /^(?:heldags|kl\.?\s*\d{1,2}(?:[:.]\d{2})?(?:\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?\d{1,2}(?:[:.]\d{2})?)?|\d{1,2}[:.]\d{2}(?:\s*(?:[-–—]|til)\s*\d{1,2}[:.]\d{2})?)/i;
const EXPLICIT_MM_RANGE_RE =
  /(?<![\p{L}\d.])(kl\.?\s*)?(2[0-3]|[01]?\d)([:.])(\d{2})\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?(2[0-3]|[01]?\d)([:.])(\d{2})(?![\d./])/giu;
const KL_HOUR_RANGE_RE =
  /(?<![\p{L}\d.])kl\.?\s*(2[0-3]|[01]?\d)(?:[:.](\d{2}))?\s*(?:[-–—]|til)\s*(?:kl\.?\s*)?(2[0-3]|[01]?\d)(?:[:.](\d{2}))?(?![\d./:])/iu;

function parseTimeRangeFromPlace(
  timePlace: string | null | undefined,
): { startHHMM: string; endHHMM: string } | null {
  const raw = timePlace?.trim();
  if (!raw) return null;
  const toPair = (h1: string, m1: string, h2: string, m2: string) => {
    const [aH, aM, bH, bM] = [Number(h1), Number(m1), Number(h2), Number(m2)];
    if (
      aH > 23 ||
      bH > 23 ||
      aM > 59 ||
      bM > 59 ||
      bH * 60 + bM <= aH * 60 + aM
    )
      return null;
    const p = (n: number) => String(n).padStart(2, "0");
    return { startHHMM: `${p(aH)}:${p(aM)}`, endHHMM: `${p(bH)}:${p(bM)}` };
  };
  EXPLICIT_MM_RANGE_RE.lastIndex = 0;
  for (const m of raw.matchAll(EXPLICIT_MM_RANGE_RE)) {
    const idx = m.index ?? 0;
    const [, kl, h1 = "", s1, m1 = "", h2 = "", s2, m2 = ""] = m;
    if (!kl && s1 === "." && s2 === ".") {
      const bef = raw.slice(Math.max(0, idx - 12), idx);
      const aft = raw.slice(idx + m[0].length, idx + m[0].length + 6);
      if (!isPlausibleDotTimeRange(h1, m1, h2, m2, bef, aft)) continue;
    }
    const parsed = toPair(h1, m1, h2, m2);
    if (parsed) return parsed;
  }
  const klM = KL_HOUR_RANGE_RE.exec(raw);
  return klM
    ? toPair(klM[1] ?? "", klM[2] ?? "00", klM[3] ?? "", klM[4] ?? "00")
    : null;
}

function formatCopenhagenIso(dateIso: string, hhmm: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso) || !/^\d{2}:\d{2}$/.test(hhmm))
    return null;
  const p = (n: number) => String(n).padStart(2, "0");
  const [y = 2026, m = 1, d = 1] = dateIso.split("-").map(Number);
  const [h = 0, min = 0] = hhmm.split(":").map(Number);
  const targetMs = Date.UTC(y, m - 1, d, h, min);
  const offAt = (ms: number) => {
    const { todayIso, minutesOfDay } = getCopenhagenClockParts(ms);
    const [cy = 2026, cm = 1, cd = 1] = todayIso.split("-").map(Number);
    return Math.round(
      (Date.UTC(cy, cm - 1, cd, 0, minutesOfDay) - ms) / 60_000,
    );
  };
  const off = offAt(targetMs - offAt(targetMs) * 60_000);
  const abs = Math.abs(off);
  return `${dateIso}T${hhmm}:00${off >= 0 ? "+" : "-"}${p(Math.floor(abs / 60))}:${p(abs % 60)}`;
}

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
    withProjectedManualReminders(state, todayInCopenhagen()),
    state.noiseProfile,
  );
  for (const action of visible) {
    const prefix = action.child ? `${action.child}: ` : "";
    const description = [
      action.quote,
      action.amountDkk !== null ? `Beløb: ${action.amountDkk} kr.` : "",
      action.mobilePayBox ? `MobilePay: ${action.mobilePayBox}` : "",
      action.rsvpPhone ? `SU tlf: ${action.rsvpPhone}` : "",
      action.url ? `Link: ${action.url}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const safeLocation = sanitizeCalendarLocation(action.timePlace);

    if (action.date) {
      const range = parseTimeRangeFromPlace(action.timePlace);
      const startTimed = range
        ? formatCopenhagenIso(action.date, range.startHHMM)
        : null;
      const endTimed = range
        ? formatCopenhagenIso(action.date, range.endHHMM)
        : null;
      const isTimed = Boolean(startTimed && endTimed);
      items.push({
        externalId: `taskero:${action.id}`,
        title: `${prefix}${action.title}`,
        description,
        location: safeLocation,
        startIso: startTimed ?? action.date,
        endIso: endTimed ?? null,
        allDay: !isTimed,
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

function selectWindowPending(
  pending: ExtractedAction[],
  startIso: string,
  endIso: string,
  todayIso: string,
  includeFutureParent: boolean,
): ExtractedAction[] {
  return pending.filter(
    (a) =>
      matchesActionDateWindow(a, startIso, endIso) ||
      (includeFutureParent &&
        isDueParentAction(a) &&
        matchesActionDateWindow(a, todayIso, endIso)),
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
    withProjectedManualReminders(state, todayIso),
    state.noiseProfile,
  );
  const expanded = expandDualDateMilestones(visible, todayIso);
  const pending = expanded.filter((a) => !isMilestoneChecked(a, checked));
  const hour = Math.floor(getCopenhagenClockParts().minutesOfDay / 60);
  const focusIso = resolveFocusDayIso(todayIso, hour, {
    eveningWindowEnabled: state.eveningWindowEnabled,
  });
  const tomorrowIso = addDaysIso(todayIso, 1);
  const isFutureFocus = focusIso > todayIso;
  const isMultiDayFocus = focusIso > tomorrowIso;
  const focusStartIso = isFutureFocus ? tomorrowIso : todayIso;
  const pickWin = (start: string, end: string) =>
    selectWindowPending(pending, start, end, todayIso, isFutureFocus);
  const focusPending = pickWin(focusStartIso, focusIso);
  const widgetItems = (focusPending.length > 0 ? focusPending : pending)
    .slice(0, 4)
    .map((a) => ({
      id: a.id,
      label: `${a.child ? `${a.child}: ` : ""}${formatMilestoneShortTitle(a)}`,
      done: isMilestoneChecked(a, checked),
    }));

  const presenceLine =
    state.presence
      .filter(
        (p) => p.statusCode !== 0 && p.statusCode !== 2 && p.statusCode !== 9,
      )
      .map((p) => `${p.childName}: ${p.statusLabel}`)
      .join(" · ") || "Klar til skoletaske";
  const onlyNonPackingVisible =
    expanded.length > 0 &&
    expanded.every((a) => resolveMilestoneCompletionKind(a) !== "pakket");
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
  const notifyPending = pickWin(notifyStartIso, notifyTargetIso);
  const daySuffix = notifyTargetIso > tomorrowIso ? "mandag" : "i morgen";
  const notified = new Set(state.notifiedActionKeys);
  for (const item of notifyPending.slice(0, 2)) {
    const nKey = `${notifyTargetIso}|${item.id}`;
    if (notified.has(nKey)) continue;
    const kind = resolveMilestoneCompletionKind(item);
    const shortTitle = formatMilestoneShortTitle(item);
    const childTag = item.child ? ` (${item.child})` : "";
    const title =
      kind === "pakket"
        ? `🎒 Forbered til ${daySuffix}${childTag}`
        : kind === "set"
          ? `📌 Godt at vide til ${daySuffix}${childTag}`
          : `📋 Husk inden ${daySuffix}${childTag}`;
    const body =
      kind === "pakket" && item.child
        ? `${shortTitle} i ${item.child}s taske`
        : shortTitle;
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
  if (typeof localStorage !== "undefined")
    localStorage.setItem("taskero-mobile-theme-v2", mode);
}
