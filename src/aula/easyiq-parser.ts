import {
  parseJsonObject,
  parseJsonUnknown,
  stripHtmlToText,
  toCopenhagenDateIso,
} from "./aula-text-utils.ts";

export function isEasyIqVisible(val: unknown): boolean {
  if (val === undefined || val === null) return true;
  if (typeof val === "boolean") return val;
  const s = String(val).trim().toLowerCase();
  return s !== "false" && s !== "0" && s !== "no";
}

export function findJsonString(data: unknown, keys: string[]): string {
  const lowered = keys.map((k) => k.toLowerCase());
  if (Array.isArray(data)) {
    for (const item of data) {
      const found = findJsonString(item, keys);
      if (found) return found;
    }
    return "";
  }
  if (!data || typeof data !== "object") return "";
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (lowered.includes(k.toLowerCase()) && v !== undefined && v !== null) {
      const str = String(v).trim();
      if (str) return str;
    }
    const nested = findJsonString(v, keys);
    if (nested) return nested;
  }
  return "";
}

export function normalizeUtcIso(raw: unknown): string {
  const str = typeof raw === "string" ? raw.trim() : "";
  if (!str) return "";
  if (/Z$|[+-]\d{2}:?\d{2}$/.test(str)) return str;
  if (/^\d{4}-\d{2}-\d{2}T/.test(str)) return `${str}Z`;
  return str;
}

const SKEMA_SIGNAL_TITLE_RE =
  /(?<![\p{L}\d])(?:idræt\w*|idr|gymnastik\w*|svøm\w*|udeskole\w*|bibliotek\w*|mini-?bib\w*|lejrskole\w*|skovtur\w*|udflugt\w*|ekskursion\w*|fagdag\w*|temadag\w*|temauge\w*|emnedag\w*|emneuge\w*|motionsdag\w*|juleklip\w*|aflyst|fri|ferie|lukket|syg|bio(?:graf\w*)?|teater\w*|museum\w*)(?![\p{L}\d])|\d{1,2}[:.]\d{2}\s*[-–]\s*\d{1,2}[:.]\d{2}/iu;

const BARE_BHK_RE = /^(?:børnehaveklassen?|bh\.?\s*klasse|bhk)$/i;

function cleanEasyIqField(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  const stripped =
    typeof raw === "string"
      ? stripHtmlToText(raw)
      : typeof raw === "number" || typeof raw === "boolean"
        ? String(raw).trim()
        : "";
  const cleaned = stripped
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "")
    .replace(/(?:\r?\n[ \t]*børnehaveklassen?[ \t]*)+$/iu, "")
    .trim();
  return /^(?:null|undefined)$/i.test(cleaned) ? "" : cleaned;
}

function firstCleanField(
  item: Record<string, unknown>,
  keys: string[],
): string {
  for (const key of keys) {
    const val = cleanEasyIqField(item[key]);
    if (val) return val;
  }
  return "";
}

export function appendSkoleportalSections(
  sections: Array<{ heading: string; body: string }>,
  letterBody: string,
  eventsBody: string,
): void {
  const letterJson = parseJsonObject(letterBody);
  const topText =
    isEasyIqVisible(letterJson?.IsVisible) &&
    typeof letterJson?.Text === "string"
      ? cleanEasyIqField(letterJson.Text)
      : "";
  if (topText) sections.push({ heading: "Ugebrev", body: topText });
  const plans = Array.isArray(letterJson?.WeekPlans)
    ? (letterJson.WeekPlans as Array<Record<string, unknown>>)
    : [];
  for (const wp of plans) {
    if (!isEasyIqVisible(wp.IsVisible)) continue;
    const txt = cleanEasyIqField(wp.Text);
    if (txt && !BARE_BHK_RE.test(txt)) {
      sections.push({
        heading: cleanEasyIqField(wp.ActivityName) || "Klasseugebrev",
        body: txt,
      });
    }
  }

  const rawEvents = parseJsonUnknown(eventsBody);
  const list = Array.isArray(rawEvents)
    ? rawEvents
    : rawEvents && typeof rawEvents === "object"
      ? ((rawEvents as Record<string, unknown>).Events ??
        (rawEvents as Record<string, unknown>).events ??
        (rawEvents as Record<string, unknown>).data ??
        [])
      : [];
  if (!Array.isArray(list)) return;
  for (const item of list as Array<Record<string, unknown>>) {
    if (!isEasyIqVisible(item.IsVisible ?? item.isVisible)) continue;
    const title = firstCleanField(item, [
      "Title",
      "title",
      "subject",
      "Subject",
      "name",
      "Name",
      "CoursesDisplay",
    ]);
    const rawDesc = firstCleanField(item, [
      "Description",
      "description",
      "text",
      "Text",
      "content",
      "Content",
    ]);
    const desc =
      BARE_BHK_RE.test(title) && rawDesc.toLowerCase() === title.toLowerCase()
        ? ""
        : rawDesc;
    const hasRealTitle =
      Boolean(title) && !/^(?:ugeplan|[\p{P}\p{S}\s]+)$/iu.test(title);
    if (!hasRealTitle && !desc) continue;
    if (!desc && (!hasRealTitle || !SKEMA_SIGNAL_TITLE_RE.test(title))) {
      continue;
    }
    const start =
      toCopenhagenDateIso(
        String(
          item.StartTime ??
            item.start ??
            item.Start ??
            item.startDate ??
            item.startDateTime ??
            "",
        ),
      ) ?? "";
    sections.push({
      heading: `${start ? `${start} · ` : ""}${title || "Ugeplan"}`,
      body: desc,
    });
  }
}
