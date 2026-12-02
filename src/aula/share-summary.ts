import { type ExtractedAction, parseIsoParts } from "skole-parser";
import { normalizeSourceBodyText } from "./source-message-types.ts";

export type ShareMethod = "share" | "clipboard";

export type ShareResult =
  | { ok: true; method: ShareMethod; text: string }
  | { ok: false; cancelled?: boolean };

export interface SourceShareInput {
  title: string;
  childName?: string;
  metaLine?: string;
  bodyText?: string;
}

const DA_DAYS = ["Søn", "Man", "Tir", "Ons", "Tor", "Fre", "Lør"] as const;

function formatShareDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const p = parseIsoParts(iso);
  if (!p) return iso;
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return `${DA_DAYS[dow] ?? ""} ${p.day}/${p.month}`.trim();
}

function buildShareTitle(title: string, childName?: string): string {
  const clean = normalizeSourceBodyText(title) || title.trim();
  return childName?.trim() ? `${childName.trim()}: ${clean}` : clean;
}

/** Formats an Overblik action into a concise Danish text ready to send to a co-parent. */
export function formatActionShareText(action: ExtractedAction): string {
  const lines = [`${action.child?.trim() || "Fælles"}: ${action.title.trim()}`];
  const dateLabel = formatShareDate(action.date);
  const deadlineLabel = formatShareDate(action.deadline);
  const tp = action.timePlace?.trim() || "";
  const tpSuffix = tp ? ` · ${tp}` : "";
  if (deadlineLabel && action.date && action.deadline !== action.date) {
    lines.push(`Frist: ${deadlineLabel}`);
  }
  if (dateLabel) lines.push(`Dato: ${dateLabel}${tpSuffix}`);
  else if (deadlineLabel) lines.push(`Frist: ${deadlineLabel}${tpSuffix}`);
  else if (tp) lines.push(`Tid/sted: ${tp}`);
  if (action.mobilePayBox?.trim()) {
    const amt = action.amountDkk ? ` (${action.amountDkk} kr.)` : "";
    lines.push(`MobilePay: ${action.mobilePayBox.trim()}${amt}`);
  } else if (action.amountDkk) lines.push(`Beløb: ${action.amountDkk} kr.`);
  if (action.rsvpPhone?.trim())
    lines.push(`S.U. pr. SMS: ${action.rsvpPhone.trim()}`);
  if (action.url?.trim()) lines.push(`Link: ${action.url.trim()}`);
  return lines.join("\n");
}

/** Formats a source message modal payload into a concise shareable summary. */
export function formatSourceShareText(input: SourceShareInput): string {
  const parts = [buildShareTitle(input.title, input.childName)];
  if (input.metaLine?.trim()) parts.push(input.metaLine.trim());
  const body = normalizeSourceBodyText(input.bodyText ?? "");
  if (body) {
    parts.push(
      "",
      body.length > 500 ? `${body.slice(0, 499).trimEnd()}…` : body,
    );
  }
  return parts.join("\n");
}

/** Shares text via Web Share API when available, falling back to clipboard copy. */
export async function shareTextWithParent(
  title: string,
  text: string,
): Promise<ShareResult> {
  const nav = typeof navigator !== "undefined" ? navigator : undefined;
  if (nav && typeof nav.share === "function") {
    try {
      await nav.share({ title, text });
      return { ok: true, method: "share", text };
    } catch (err) {
      if ((err as { name?: string } | null)?.name === "AbortError") {
        return { ok: false, cancelled: true };
      }
    }
  }
  if (nav?.clipboard && typeof nav.clipboard.writeText === "function") {
    try {
      await nav.clipboard.writeText(text);
      return { ok: true, method: "clipboard", text };
    } catch {
      return { ok: false };
    }
  }
  return { ok: false };
}

/** Shares an action card summary with a co-parent using native share or clipboard. */
export const shareActionWithParent = (
  action: ExtractedAction,
): Promise<ShareResult> =>
  shareTextWithParent(
    buildShareTitle(action.title, action.child),
    formatActionShareText(action),
  );

/** Shares a concise source message summary with a co-parent. */
export const shareSourceWithParent = (
  input: SourceShareInput,
): Promise<ShareResult> =>
  shareTextWithParent(
    buildShareTitle(input.title, input.childName),
    formatSourceShareText(input),
  );
