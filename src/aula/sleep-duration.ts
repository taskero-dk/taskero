const SLEEP_CONTEXT_RE = /\b(?:lur\w*|sov\w*)\b/i;
const TIME_SPAN_RE =
  /(\d{1,2}[:.]\d{2})\s*(?:[-–—]|til)\s*(\d{1,2}[:.]\d{2})/gi;
const ALREADY_ANNOTATED_RE = /^\s*\(\d+\s*(?:t|min)\b/i;
const HAS_TOTAL_RE = /\bi\s+alt\b/i;
const ONGOING_SOVER_NU_RE =
  /Sover\s+nu\s*\(startet\s+(\d{1,2}[:.]\d{2})(?:\s*·[^)]*)?\)/gi;
const ONGOING_FRA_RE =
  /(?:Lur\s+)?fra\s+(\d{1,2}[:.]\d{2})(?!\s*(?:[-–—]|til)\s*\d)/gi;

function parseClockMinutes(raw: string): number | null {
  const m = /^\s*(\d{1,2})[:.](\d{2})\s*$/.exec(raw);
  if (!m?.[1] || !m[2]) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return hour * 60 + minute;
}

/** Formats a minute count in concise Danish (`45 min`, `2 t`, `1 t 30 min`). */
export function formatDanishDurationMinutes(mins: number): string {
  const safe = Math.max(0, Math.round(mins));
  if (safe < 60) return `${safe} min`;
  const hours = Math.floor(safe / 60);
  const rem = safe % 60;
  return rem === 0 ? `${hours} t` : `${hours} t ${rem} min`;
}

/** Computes positive duration minutes between two `HH:MM`/`HH.MM` timestamps (<= 10h). */
export function computeTimeSpanMinutes(
  start: string,
  end: string,
): number | null {
  const s = parseClockMinutes(start);
  const e = parseClockMinutes(end);
  if (s === null || e === null) return null;
  const diff = e - s;
  return diff > 0 && diff <= 600 ? diff : null;
}

/** Computes non-negative elapsed minutes for an ongoing nap (`0 <= diff <= 600`). */
function computeOngoingNapMinutes(
  start: string,
  nowTimeHHMM?: string | null,
): number | null {
  if (!nowTimeHHMM) return null;
  const s = parseClockMinutes(start);
  const n = parseClockMinutes(nowTimeHHMM);
  if (s === null || n === null) return null;
  const diff = n - s;
  return diff >= 0 && diff <= 600 ? diff : null;
}

/** Formats an ongoing nap in Danish: `Sover nu (startet 12:15 · X min indtil nu)`. */
export function formatOngoingNapLabel(
  start: string,
  nowTimeHHMM?: string | null,
): string {
  const cleanStart = start.trim().replace(".", ":");
  const mins = computeOngoingNapMinutes(cleanStart, nowTimeHHMM);
  return mins !== null
    ? `Sover nu (startet ${cleanStart} · ${formatDanishDurationMinutes(mins)} indtil nu)`
    : `Sover nu (startet ${cleanStart})`;
}

/** Formats past-day unclosed sleep text without claiming the child is sleeping right now. */
export function formatPastOngoingNapLabel(text: string): string {
  return text
    .replace(ONGOING_SOVER_NU_RE, (_, start: string) => `Lur startet ${start}`)
    .replace(/^Lur\s+fra\s+(\d{1,2}[:.]\d{2})$/i, "Lur startet $1");
}

/** Formats Aula sleep intervals with per-nap duration, ongoing elapsed time, and multi-nap total. */
export function formatSleepIntervalsSummary(
  intervals: Array<{ start: string | null; end: string | null }>,
  nowTimeHHMM?: string | null,
): string | null {
  const parts: string[] = [];
  let totalMins = 0;
  let completedCount = 0;

  for (const item of intervals) {
    const start = item.start?.trim() || null;
    const end = item.end?.trim() || null;
    if (!start) continue;
    if (end) {
      const mins = computeTimeSpanMinutes(start, end);
      if (mins !== null) {
        parts.push(`${start}-${end} (${formatDanishDurationMinutes(mins)})`);
        totalMins += mins;
        completedCount += 1;
      } else {
        parts.push(`${start}-${end}`);
      }
    } else {
      parts.push(
        nowTimeHHMM
          ? formatOngoingNapLabel(start, nowTimeHHMM)
          : `fra ${start}`,
      );
    }
  }

  if (parts.length === 0) return null;
  const joined = parts.join(", ");
  return completedCount >= 2
    ? `${joined} · i alt ${formatDanishDurationMinutes(totalMins)}`
    : joined;
}

/** Idempotently appends Danish sleep durations to `lur`/`sov` ranges and ongoing naps. */
export function annotateLurTextWithDuration(
  text: string,
  forceSleepContext = false,
  nowTimeHHMM?: string | null,
): string {
  if (!text) return text;
  if (!forceSleepContext && !SLEEP_CONTEXT_RE.test(text)) return text;

  let totalMins = 0;
  let completedCount = 0;

  let annotated = text.replace(
    TIME_SPAN_RE,
    (match, start: string, end: string, offset: number, full: string) => {
      const mins = computeTimeSpanMinutes(start, end);
      if (mins === null) return match;
      totalMins += mins;
      completedCount += 1;
      const tail = full.slice(offset + match.length);
      if (ALREADY_ANNOTATED_RE.test(tail)) return match;
      return `${match} (${formatDanishDurationMinutes(mins)})`;
    },
  );

  if (nowTimeHHMM) {
    if (ONGOING_SOVER_NU_RE.test(annotated)) {
      ONGOING_SOVER_NU_RE.lastIndex = 0;
      annotated = annotated.replace(ONGOING_SOVER_NU_RE, (_, start: string) =>
        formatOngoingNapLabel(start, nowTimeHHMM),
      );
    } else if (ONGOING_FRA_RE.test(annotated)) {
      ONGOING_FRA_RE.lastIndex = 0;
      annotated = annotated.replace(ONGOING_FRA_RE, (_, start: string) =>
        formatOngoingNapLabel(start, nowTimeHHMM),
      );
    }
  }

  if (completedCount >= 2 && !HAS_TOTAL_RE.test(annotated)) {
    return `${annotated} · i alt ${formatDanishDurationMinutes(totalMins)}`;
  }
  return annotated;
}
