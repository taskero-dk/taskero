import { isManualReminderActionId } from "../manual/manual-reminders-types.ts";
import type { BetaReportTarget } from "../types.ts";
import { scrubSensitiveCredentials } from "./bundle-anonymizer.ts";

export const MANUAL_REMINDER_REDACTED = "[lokal påmindelse udeladt]";

const MANUAL_REDACT_FIELDS = new Set([
  "title",
  "quote",
  "note",
  "timePlace",
  "bodyText",
  "plainText",
  "text",
  "subject",
]);

export function isManualReportRecord(obj: Record<string, unknown>): boolean {
  return (
    (typeof obj.id === "string" && isManualReminderActionId(obj.id)) ||
    obj.sourceChannel === "manual_reminder" ||
    typeof obj.manualReminderRuleId === "string"
  );
}

export function sanitizeManualReportRecord(
  rec: Record<string, unknown>,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (k === "debugMeta" || k === "scope") continue;
    if (MANUAL_REDACT_FIELDS.has(k) || k === "manualRecurrenceSummary") {
      sanitized[k] = MANUAL_REMINDER_REDACTED;
    } else if (k === "child" || k === "assignedChild") {
      sanitized[k] = null;
    } else if (k === "id" || k === "manualReminderRuleId") {
      sanitized[k] = "manual:[redacted]";
    } else {
      sanitized[k] = typeof v === "string" ? scrubSensitiveCredentials(v) : v;
    }
  }
  return sanitized;
}

/** Returns a fully redacted BetaReportTarget for local manual reminders (zero PII/note leakage). */
export function buildRedactedManualReportTarget(action: {
  source: string;
  type: string;
  date: string | null;
  deadline: string | null;
}): BetaReportTarget {
  return {
    itemKind: "action",
    title: MANUAL_REMINDER_REDACTED,
    assignedChild: null,
    itemData: {
      id: "manual:[redacted]",
      title: MANUAL_REMINDER_REDACTED,
      source: action.source,
      sourceChannel: "manual_reminder",
      type: action.type,
      date: action.date,
      deadline: action.deadline,
      timePlace: null,
      quote: MANUAL_REMINDER_REDACTED,
    },
    debugMeta: null,
  };
}
