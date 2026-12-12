import type {
  HoldsportActionButton,
  HoldsportAttendanceStatus,
  RawHoldsportActivityAction,
  RawHoldsportActivityUser,
} from "./holdsport-types.ts";

export const HOLDSPORT_API_BASE = "https://api.holdsport.dk/v1";

/** Normalizes Holdsport `endtime` quirk where empty string `""` means no end time. */
export function normalizeHoldsportEndtime(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Normalizes Holdsport `club` quirk where boolean may arrive as `"true"` / `"false"`. */
export function normalizeHoldsportClubFlag(
  raw: string | boolean | null | undefined,
): boolean {
  if (typeof raw === "boolean") return raw;
  if (typeof raw === "string") return raw.trim().toLowerCase() === "true";
  return false;
}

/** Normalizes Holdsport `email` quirk where missing email arrives as boolean `false`. */
export function normalizeHoldsportEmail(
  raw: string | false | null | undefined,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.includes("@") ? trimmed : null;
}

/** Maps numeric Holdsport status codes strictly (never translated string labels). */
export function mapNumericAttendanceStatus(
  code: number | null | undefined,
): HoldsportAttendanceStatus {
  switch (code) {
    case 1:
      return "attending";
    case 2:
      return "declined";
    case 3:
      return "available";
    case 4:
      return "picked_unanswered";
    default:
      return "unknown";
  }
}

/** Detects synthetic positional `id` values (`1, 2, 3...`) on "everyone attends" activities. */
export function hasPositionalActivityUsers(
  users: RawHoldsportActivityUser[] | null | undefined,
): boolean {
  if (!Array.isArray(users) || users.length < 2) return false;
  const ids = users.map((u) => Number(u.id));
  if (ids.some((n) => !Number.isInteger(n) || n <= 0)) return false;
  return ids.every((n, idx) => n === idx + 1);
}

/** Parses Retry-After header (seconds or HTTP-date) into delay milliseconds. */
export function parseRetryAfterMs(
  retryAfter: string | null | undefined,
  nowMs = Date.now(),
): number | null {
  if (!retryAfter) return null;
  const trimmed = retryAfter.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const secs = Number(trimmed);
    return Number.isFinite(secs) && secs >= 0 ? secs * 1000 : null;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isFinite(dateMs)) return null;
  return Math.max(0, dateMs - nowMs);
}

/** Normalizes a Holdsport API path to a safe `/v1/...` relative path (never external host). */
export function normalizeHoldsportApiPath(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith(`${HOLDSPORT_API_BASE}/`)) {
    return trimmed.slice("https://api.holdsport.dk".length);
  }
  if (trimmed.startsWith("/v1/")) return trimmed;
  if (trimmed.startsWith("v1/")) return `/${trimmed}`;
  return null;
}

/** Maps raw API action objects; strips payment action_path so login tokens never persist. */
export function normalizeHoldsportActions(
  rawActions: RawHoldsportActivityAction[] | null | undefined,
): HoldsportActionButton[] {
  if (!Array.isArray(rawActions)) return [];
  const buttons: HoldsportActionButton[] = [];
  for (const act of rawActions) {
    const rawMethod = (act.action_method ?? "").toUpperCase();
    const method: "GET" | "POST" | "PUT" =
      rawMethod === "GET" ? "GET" : rawMethod === "PUT" ? "PUT" : "POST";
    const isPayment = method === "GET";
    const joined =
      typeof act.joined_status === "number" ? act.joined_status : null;
    const picked = typeof act.picked === "number" ? act.picked : null;
    let kind: HoldsportActionButton["kind"] = "attend";
    let label = "Tilmeld";
    if (isPayment) {
      kind = "pay";
      label = "Betal i Holdsport";
    } else if (joined === 2) {
      kind = "decline";
      label = "Kan ikke";
    } else if (joined === 3) {
      kind = "available";
      label = "Til rådighed";
    } else if (joined === 1) {
      kind = "attend";
      label = "Tilmeld";
    }
    const safePath = isPayment
      ? ""
      : (normalizeHoldsportApiPath(act.action_path ?? "") ?? "");
    if (!isPayment && !safePath) continue;
    buttons.push({
      kind,
      label,
      method,
      path: safePath,
      joinedStatus: joined,
      picked,
      isPayment,
    });
  }
  return buttons;
}

/** Builds clean RSVP body without `name` per SPEC §2.4. */
export function buildRsvpPayload(
  joinedStatus: number,
  picked?: number | null,
): { activities_user: { joined_status: number; picked?: number } } {
  return {
    activities_user: {
      joined_status: joinedStatus,
      ...(typeof picked === "number" ? { picked } : {}),
    },
  };
}
