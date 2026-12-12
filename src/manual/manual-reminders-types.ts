import type { ExtractedAction, ItemType } from "skole-parser";

export type ManualReminderCategory =
  | "medbring"
  | "huskeliste"
  | "betaling"
  | "svar"
  | "skema";

export type ManualReminderKind = "one_off" | "recurring";

export type RecurrenceCadence =
  | "daily"
  | "weekdays"
  | "weekly"
  | "biweekly_even"
  | "biweekly_odd";

/** ISO-8601 weekday: 1 = Mandag ... 7 = Søndag. */
export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type ManualChildScope =
  | { mode: "all" }
  | { mode: "children"; childNames: string[] };

export interface ManualRecurrenceConfig {
  cadence: RecurrenceCadence;
  /** Selected ISO weekdays (1=Man..7=Søn) for weekly / even / odd week rules. */
  weekdays: IsoWeekday[];
  /** Inclusive start date (YYYY-MM-DD). */
  startDateIso: string;
  /** Optional inclusive end date (YYYY-MM-DD). */
  endDateIso?: string | null;
}

export interface ManualReminderRule {
  id: string;
  kind: ManualReminderKind;
  title: string;
  note?: string | null;
  category: ManualReminderCategory;
  scope: ManualChildScope;
  /** Due date (YYYY-MM-DD) for one-off reminders. */
  dueDateIso?: string | null;
  /** Optional wall-clock time (HH:MM). */
  timeHHMM?: string | null;
  /** Recurrence configuration for recurring rules. */
  recurrence?: ManualRecurrenceConfig | null;
  /** Paused rules retain settings without projecting new occurrences. */
  paused: boolean;
  /** When true, respects 7/7 samvær week schedules for targeted child(ren). */
  respectSamvaer: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ManualReminderDraft {
  id?: string;
  kind: ManualReminderKind;
  title: string;
  note?: string | null;
  category: ManualReminderCategory;
  scope: ManualChildScope;
  dueDateIso?: string | null;
  timeHHMM?: string | null;
  recurrence?: ManualRecurrenceConfig | null;
  paused?: boolean;
  respectSamvaer?: boolean;
}

export interface ManualProjectedAction extends ExtractedAction {
  manualReminderRuleId: string;
  manualReminderKind: ManualReminderKind;
  manualReminderCategory: ManualReminderCategory;
  manualOccurrenceDate: string;
  manualRecurrenceSummary: string | null;
  ignoreSamvaer?: boolean;
}

export interface ManualReminderPreset {
  id: string;
  label: string;
  title: string;
  note: string;
  category: ManualReminderCategory;
  kind: ManualReminderKind;
  cadence: RecurrenceCadence;
  weekdays: IsoWeekday[];
}

export const MANUAL_OCCURRENCE_PREFIX = "manual:";

export const MANUAL_CATEGORY_OPTIONS: ReadonlyArray<{
  id: ManualReminderCategory;
  label: string;
  itemType: ItemType;
}> = [
  { id: "medbring", label: "Medbring", itemType: "husk" },
  { id: "huskeliste", label: "Huskeliste", itemType: "husk" },
  { id: "betaling", label: "Betaling", itemType: "betaling" },
  { id: "svar", label: "Svar", itemType: "svarfrist" },
  { id: "skema", label: "Skema", itemType: "aendring" },
];

export const MANUAL_CATEGORY_MAP: Record<
  ManualReminderCategory,
  { label: string; itemType: ItemType }
> = {
  medbring: { label: "Medbring", itemType: "husk" },
  huskeliste: { label: "Huskeliste", itemType: "husk" },
  betaling: { label: "Betaling", itemType: "betaling" },
  svar: { label: "Svar", itemType: "svarfrist" },
  skema: { label: "Skema", itemType: "aendring" },
};

export const RECURRENCE_CADENCE_OPTIONS: ReadonlyArray<{
  id: RecurrenceCadence;
  label: string;
  needsWeekdays: boolean;
}> = [
  { id: "daily", label: "Hver dag", needsWeekdays: false },
  { id: "weekdays", label: "Hverdage", needsWeekdays: false },
  { id: "weekly", label: "Fast ugedag", needsWeekdays: true },
  { id: "biweekly_even", label: "Lige uger", needsWeekdays: true },
  { id: "biweekly_odd", label: "Ulige uger", needsWeekdays: true },
];

export const ISO_WEEKDAY_LABELS: ReadonlyArray<{
  day: IsoWeekday;
  short: string;
  full: string;
}> = [
  { day: 1, short: "Man", full: "mandag" },
  { day: 2, short: "Tir", full: "tirsdag" },
  { day: 3, short: "Ons", full: "onsdag" },
  { day: 4, short: "Tor", full: "torsdag" },
  { day: 5, short: "Fre", full: "fredag" },
  { day: 6, short: "Lør", full: "lørdag" },
  { day: 7, short: "Søn", full: "søndag" },
];

export const MANUAL_REMINDER_PRESETS: readonly ManualReminderPreset[] = [
  {
    id: "idraet",
    label: "Idrætstøj",
    title: "Husk idrætstøj",
    note: "Sportstøj, sko og drikkedunk",
    category: "medbring",
    kind: "recurring",
    cadence: "weekly",
    weekdays: [2],
  },
  {
    id: "svoemning",
    label: "Svømmetøj",
    title: "Husk svømmetøj",
    note: "Badetøj, håndklæde og evt. svømmebriller",
    category: "medbring",
    kind: "recurring",
    cadence: "weekly",
    weekdays: [4],
  },
  {
    id: "bibliotek",
    label: "Biblioteksbøger",
    title: "Aflevér biblioteksbøger",
    note: "Læg lånebøger i skoletasken",
    category: "medbring",
    kind: "recurring",
    cadence: "weekly",
    weekdays: [3],
  },
  {
    id: "madpakke",
    label: "Madpakke / frugt",
    title: "Husk madpakke og frugt",
    note: "Ekstra frugt og fyldt drikkedunk",
    category: "medbring",
    kind: "recurring",
    cadence: "weekdays",
    weekdays: [1, 2, 3, 4, 5],
  },
  {
    id: "skiftetoej",
    label: "Skiftetøj",
    title: "Tjek skiftetøj i garderoben",
    note: "Ekstra sokker, bukser og regntøj",
    category: "medbring",
    kind: "recurring",
    cadence: "weekly",
    weekdays: [1],
  },
  {
    id: "chromebook",
    label: "Oplad Chromebook",
    title: "Oplad Chromebook / iPad",
    note: "Sæt til opladning inden sengetid",
    category: "huskeliste",
    kind: "recurring",
    cadence: "weekdays",
    weekdays: [1, 2, 3, 4, 5],
  },
];

/** Builds a deterministic per-occurrence action ID (`manual:<ruleId>:<YYYY-MM-DD>`). */
export function buildManualOccurrenceId(
  ruleId: string,
  dateIso: string,
): string {
  return `${MANUAL_OCCURRENCE_PREFIX}${ruleId}:${dateIso}`;
}

/** Parses a manual occurrence action ID back into `{ ruleId, dateIso }`. */
export function parseManualOccurrenceId(
  actionId: string,
): { ruleId: string; dateIso: string } | null {
  if (!actionId.startsWith(MANUAL_OCCURRENCE_PREFIX)) return null;
  const match = /^manual:([^:]+):(\d{4}-\d{2}-\d{2})$/.exec(actionId);
  if (!match?.[1] || !match[2]) return null;
  return { ruleId: match[1], dateIso: match[2] };
}

export function isManualReminderActionId(
  id: string | null | undefined,
): boolean {
  return typeof id === "string" && id.startsWith(MANUAL_OCCURRENCE_PREFIX);
}

export function isManualReminderAction(
  action: Pick<ExtractedAction, "id"> | null | undefined,
): action is ManualProjectedAction {
  return Boolean(action && isManualReminderActionId(action.id));
}

/** Returns subtle badge label ("Fast" for recurring, "Egen" for one-off) or null for Aula items. */
export function getManualReminderBadge(
  action: ExtractedAction,
): "Fast" | "Egen" | null {
  if (!isManualReminderAction(action)) return null;
  return (action as ManualProjectedAction).manualReminderKind === "recurring"
    ? "Fast"
    : "Egen";
}

/** Formats child scope cleanly in Danish ("Alle børn" or joined child names). */
export function formatManualChildScopeDa(scope: ManualChildScope): string {
  if (scope.mode === "all" || scope.childNames.length === 0) {
    return "Alle børn";
  }
  return scope.childNames.join(" & ");
}

export interface ManualModalFormState {
  kind: ManualReminderKind;
  title: string;
  note: string;
  category: ManualReminderCategory;
  scope: ManualChildScope;
  dueDateIso: string;
  timeHHMM: string;
  cadence: RecurrenceCadence;
  weekdays: IsoWeekday[];
  startDateIso: string;
  endDateIso: string;
  respectSamvaer: boolean;
}

/** Builds initial modal form state from an existing rule or create defaults. */
export function buildInitialManualForm(
  editingRule: ManualReminderRule | null | undefined,
  defaultChild: string | null | undefined,
  todayIso: string,
  defaultDay: IsoWeekday,
): ManualModalFormState {
  return {
    kind: editingRule?.kind ?? "one_off",
    title: editingRule?.title ?? "",
    note: editingRule?.note ?? "",
    category: editingRule?.category ?? "medbring",
    scope:
      editingRule?.scope ??
      (defaultChild && defaultChild !== "ALL"
        ? { mode: "children", childNames: [defaultChild] }
        : { mode: "all" }),
    dueDateIso: editingRule?.dueDateIso ?? todayIso,
    timeHHMM: editingRule?.timeHHMM ?? "",
    cadence: editingRule?.recurrence?.cadence ?? "weekly",
    weekdays: editingRule?.recurrence?.weekdays?.length
      ? [...editingRule.recurrence.weekdays]
      : [defaultDay],
    startDateIso: editingRule?.recurrence?.startDateIso ?? todayIso,
    endDateIso: editingRule?.recurrence?.endDateIso ?? "",
    respectSamvaer: editingRule?.respectSamvaer ?? true,
  };
}
