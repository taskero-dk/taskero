const CPH_DATE_FMT = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Copenhagen",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const CPH_TIME_FMT = new Intl.DateTimeFormat("da-DK", {
  timeZone: "Europe/Copenhagen",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function parseJsonObject(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function parseJsonUnknown(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function toCopenhagenDateIso(
  isoInput: string | null | undefined,
): string | null {
  if (!isoInput) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoInput.trim())) return isoInput.trim();
  const d = new Date(isoInput);
  if (Number.isNaN(d.getTime())) return null;
  return CPH_DATE_FMT.format(d);
}

export function toCopenhagenTime(
  isoInput: string | null | undefined,
): string | null {
  if (!isoInput) return null;
  const trimmed = isoInput.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return null;
  if (/^\d{2}:\d{2}(?::\d{2})?$/.test(trimmed)) return trimmed.slice(0, 5);
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return CPH_TIME_FMT.format(d).replace(".", ":");
}

/** Returns true for date-only inputs or >=23h / 00:00–23:xx all-day timestamp spans. */
export function isAllDayTimeSpan(startRaw: string, endRaw?: string): boolean {
  const sTrim = startRaw.trim();
  if (!sTrim) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(sTrim)) return true;
  const eTrim = (endRaw ?? "").trim();
  if (!eTrim) return false;
  const st = toCopenhagenTime(sTrim);
  const et = toCopenhagenTime(eTrim);
  if (st === "00:00" && et && et >= "23:00") return true;
  const sMs = new Date(sTrim).getTime();
  const eMs = new Date(eTrim).getTime();
  if (Number.isNaN(sMs) || Number.isNaN(eMs)) return false;
  return eMs - sMs >= 23 * 3_600_000;
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  ldquo: "“",
  rdquo: "”",
  bdquo: "„",
  lsquo: "‘",
  rsquo: "’",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  bull: "•",
  aelig: "æ",
  AElig: "Æ",
  oslash: "ø",
  Oslash: "Ø",
  aring: "å",
  Aring: "Å",
};

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&([a-zA-Z]+);/g, (full, name: string) => {
      const exact = NAMED_HTML_ENTITIES[name];
      if (exact) return exact;
      const lower = NAMED_HTML_ENTITIES[name.toLowerCase()];
      return lower ?? full;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#(\d+);/g, (_, num: string) => {
      const code = Number(num);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    });
}

export function stripHtmlToText(input: unknown): string {
  if (typeof input !== "string" || !input.trim()) return "";
  const stripped = input
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>|<\/(?:p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractGoogleDocLinks(text: string): string[] {
  const matches = text.match(
    /https:\/\/docs\.google\.com\/document\/d\/[a-zA-Z0-9_-]+[^\s"'<>)]*/g,
  );
  return matches ? [...new Set(matches)] : [];
}

export function decodeMuDeeplink(url: string): string | null {
  if (!url) return null;
  try {
    const encoded = url.split("/").pop() ?? "";
    const padded = encoded + "=".repeat((4 - (encoded.length % 4)) % 4);
    const b64 = padded.replace(/-/g, "+").replace(/_/g, "/");
    const decoded =
      typeof atob === "function"
        ? atob(b64)
        : Buffer.from(b64, "base64").toString("utf-8");
    return decodeURIComponent(decoded) || null;
  } catch {
    return null;
  }
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const part = jwt.split(".")[1];
    if (!part) return null;
    const padded = part + "=".repeat((4 - (part.length % 4)) % 4);
    const b64 = padded.replace(/-/g, "+").replace(/_/g, "/");
    const txt =
      typeof atob === "function"
        ? atob(b64)
        : Buffer.from(b64, "base64").toString("utf-8");
    return parseJsonObject(txt);
  } catch {
    return null;
  }
}

export function decodeJwtSub(jwt: string): string | null {
  const parsed = decodeJwtPayload(jwt);
  return typeof parsed?.sub === "string" && parsed.sub ? parsed.sub : null;
}

/** Returns remaining JWT lifetime in seconds from `exp` claim, or null when absent/non-JWT. */
export function decodeJwtTtlSec(
  jwt: string,
  nowMs = Date.now(),
): number | null {
  const parsed = decodeJwtPayload(jwt);
  if (typeof parsed?.exp !== "number" || !Number.isFinite(parsed.exp)) {
    return null;
  }
  return Math.round(parsed.exp - nowMs / 1000);
}

export function getIsoWeekString(date: Date): string {
  const d = new Date(
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()),
  );
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(
    ((d.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7,
  );
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

export function getMondayOfIsoWeek(isoWeek: string): string {
  const m = /^(\d{4})-W(\d{2})$/.exec(isoWeek);
  if (!m?.[1] || !m[2]) {
    return toCopenhagenDateIso(new Date().toISOString()) ?? "2026-11-26";
  }
  const year = Number(m[1]);
  const week = Number(m[2]);
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const jan4Dow = jan4.getUTCDay() || 7;
  const week1Monday = new Date(jan4.getTime() - (jan4Dow - 1) * 86_400_000);
  const target = new Date(week1Monday.getTime() + (week - 1) * 7 * 86_400_000);
  return target.toISOString().slice(0, 10);
}

/** Normalizes naive ISO timestamps to UTC (`Z`) while keeping offset-qualified strings intact. */
export function normalizeUtcIso(raw: unknown): string {
  const str = typeof raw === "string" ? raw.trim() : "";
  if (!str) return "";
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return `${str}Z`;
  return str;
}

/** Parses EasyIQ ISO/Danish dates while preserving local wall-clock YYYY-MM-DDTHH:MM:SS dates. */
export function parseEasyIqDateIso(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const s = raw.trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
    return /Z$|[+-]\d{2}:?\d{2}$/.test(s)
      ? (toCopenhagenDateIso(s) ?? s.slice(0, 10))
      : s.slice(0, 10);
  }
  const dm = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(s);
  if (dm?.[1] && dm[2] && dm[3]) {
    const [d, m] = [Number(dm[1]), Number(dm[2])];
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${dm[3]}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    }
  }
  return toCopenhagenDateIso(s) ?? "";
}
