import { toCopenhagenDateIso, toCopenhagenTime } from "./aula-text-utils.ts";

export const FUTURE_CLOCK_TOLERANCE_MIN = 10;

const REJECT_CLOCKS = new Set(" null 00:00 00:00:00 23:59 23:59:00".split(" "));

export function parsePresenceClock(
  raw: unknown,
  todayIso?: string,
): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (REJECT_CLOCKS.has(trimmed.toLowerCase())) return null;
  if (
    /^\d{4}-\d{2}-\d{2}/.test(trimmed) &&
    todayIso &&
    toCopenhagenDateIso(trimmed) !== todayIso
  ) {
    return null;
  }
  const hhmm = toCopenhagenTime(trimmed);
  return hhmm && hhmm !== "00:00" && hhmm !== "23:59" ? hhmm : null;
}

export function toClockMins(hhmm: string | null): number | null {
  const m = hhmm ? /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim()) : null;
  if (!m?.[1] || !m[2]) return null;
  const [h, min] = [Number(m[1]), Number(m[2])];
  return h >= 0 && h <= 23 && min >= 0 && min <= 59 ? h * 60 + min : null;
}

export function isSleepIntervalConsistent(
  sM: number,
  eM: number | null,
  inM: number | null,
  outM: number | null,
  nowM: number | null,
): boolean {
  if (outM !== null && (sM >= outM || (eM !== null && eM > outM + 10)))
    return false;
  if (inM !== null && (sM < inM - 10 || (eM !== null && eM <= inM)))
    return false;
  if (nowM !== null && (sM > nowM + 10 || (eM !== null && eM > nowM + 10)))
    return false;
  return true;
}

export const hasMismatchedDate = (
  values: unknown[],
  todayIso?: string,
): boolean =>
  Boolean(todayIso) &&
  values.some(
    (v) =>
      typeof v === "string" &&
      /^\d{4}-\d{2}-\d{2}/.test(v.trim()) &&
      toCopenhagenDateIso(v.trim()) !== todayIso,
  );

/** Returns true when a parsed HH:MM clock time lies beyond nowTimeHHMM + toleranceMin. */
export function isFutureClock(
  hhmm: string | null | undefined,
  nowTimeHHMM?: string | null,
  toleranceMin = FUTURE_CLOCK_TOLERANCE_MIN,
): boolean {
  const tM = toClockMins(hhmm ?? null);
  const nowM = toClockMins(nowTimeHHMM ?? null);
  return tM !== null && nowM !== null && tM > nowM + toleranceMin;
}

/** Detects stale yesterday presence records carried over by Aula before morning rollover. */
export function assessPresenceClockStaleness(
  raw: Record<string, unknown>,
  statusCode: number,
  todayIso?: string,
  nowTimeHHMM?: string,
): {
  staleWholeRecord: boolean;
  checkInTime: string | null;
  checkOutTime: string | null;
} {
  const staleDate = hasMismatchedDate(
    [raw.date, raw.byDate, raw.day],
    todayIso,
  );
  const checkInWrongDate = hasMismatchedDate([raw.checkInTime], todayIso);
  const checkOutWrongDate = hasMismatchedDate([raw.checkOutTime], todayIso);
  const rawCheckIn = parsePresenceClock(raw.checkInTime, todayIso);
  const rawCheckOut = parsePresenceClock(raw.checkOutTime, todayIso);
  const checkInFuture = isFutureClock(rawCheckIn, nowTimeHHMM);
  const checkOutFuture = isFutureClock(rawCheckOut, nowTimeHHMM);
  const staleWholeRecord =
    staleDate ||
    checkInWrongDate ||
    checkInFuture ||
    (statusCode === 8 && (checkOutWrongDate || checkOutFuture));
  if (staleWholeRecord) {
    return { staleWholeRecord: true, checkInTime: null, checkOutTime: null };
  }
  return {
    staleWholeRecord: false,
    checkInTime: rawCheckIn,
    checkOutTime: checkOutFuture ? null : rawCheckOut,
  };
}
