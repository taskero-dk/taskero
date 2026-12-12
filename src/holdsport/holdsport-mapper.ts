import {
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "../aula/aula-text-utils.ts";
import type { AulaChild } from "../types.ts";
import {
  hasPositionalActivityUsers,
  mapNumericAttendanceStatus,
  normalizeHoldsportActions,
  normalizeHoldsportEndtime,
} from "./holdsport-quirks.ts";
import type {
  HoldsportActivity,
  HoldsportActivityCategory,
  HoldsportNote,
  HoldsportProfileLink,
  HoldsportTask,
  RawHoldsportActivity,
  RawHoldsportNote,
  RawHoldsportProfile,
  RawHoldsportTask,
} from "./holdsport-types.ts";

export {
  type ChildUpcomingSportGroup,
  getChildrenWithUpcomingSport7Days,
  mapHoldsportToActions,
  mapHoldsportToCalendarEvents,
  mapHoldsportToPhoneCalendarUpserts,
  shouldPromoteActivityToOverblik,
} from "./holdsport-projections.ts";

const SEASON_PREFIX_RE = /^\d{2}\/\d{2}\s+/;
const GENERIC_TRAINING_RE =
  /^(?:træning|traening|fodboldtræning|håndboldtræning|svømmetræning|gymnastiktræning|badmintontræning|training|holdtræning)$/i;
const CANCELLED_RE = /\b(?:aflyst|udgår|udgaar|cancelled|canceled)\b/i;
const STAEVNE_RE =
  /\b(?:stævne|staevne|cup|turnering|pokalstævne|indendørsstævne|weekendstævne)\b/i;
const KAMP_RE =
  /\b(?:kamp|match|træningskamp|udekamp|hjemmekamp|pokalkamp|opvisningskamp|mod\s+\S)\b/i;
const SOCIAL_RE =
  /\b(?:afslutning|sommerafslutning|juleafslutning|sæsonafslutning|tur|træningslejr|lejr|udflugt|forældremøde|generalforsamling|holdfest)\b/i;
const GEAR_KEYWORDS_RE =
  /\b(benskinner|fodboldstøvler|støvler|kampdragt|spilletøj|trøje|drikkedunk|vandflaske|håndklæde|badetøj|svømmebriller|indendørssko|hallsko|sportstøj|regnjakke|madpakke|frugt|kage|overtrækstøj|varmt tøj|skiftetøj)\b/gi;

/** Removes leading season prefix like `"26/27 "` from Holdsport team names. */
export function cleanHoldsportTeamName(raw: string | null | undefined): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "Hold";
  const cleaned = trimmed.replace(SEASON_PREFIX_RE, "").trim();
  return cleaned || trimmed;
}

/** Picks a clear display title, enriching generic names like `"Træning"` with the clean team name. */
export function resolveHoldsportDisplayTitle(
  rawActivityName: string | null | undefined,
  rawTeamName: string | null | undefined,
): string {
  const act = (rawActivityName ?? "").trim();
  const team = cleanHoldsportTeamName(rawTeamName);
  if (!act || GENERIC_TRAINING_RE.test(act)) {
    return `${act || "Træning"} · ${team}`;
  }
  return act;
}

/** Classifies a Holdsport activity into cancelled, tournament, match, social, or routine training. */
export function classifyHoldsportCategory(input: {
  name?: string | null;
  eventType?: string | null;
  cancelled?: boolean | string | null;
  comment?: string | null;
}): HoldsportActivityCategory {
  const isFlagCancelled =
    input.cancelled === true ||
    (typeof input.cancelled === "string" &&
      input.cancelled.trim().toLowerCase() === "true");
  const hay = `${input.name ?? ""} ${input.eventType ?? ""}`;
  if (isFlagCancelled || CANCELLED_RE.test(hay)) return "aflyst";
  if (STAEVNE_RE.test(hay)) return "staevne";
  if (KAMP_RE.test(hay)) return "kamp";
  if (SOCIAL_RE.test(hay)) return "social";
  return "traening";
}

/** Extracts concise packing/gear cues from a Holdsport activity comment. */
export function extractHoldsportGearHint(
  comment: string | null | undefined,
): string | null {
  if (!comment) return null;
  const matches = new Set<string>();
  for (const m of comment.matchAll(GEAR_KEYWORDS_RE)) {
    const word = m[1]?.trim().toLowerCase();
    if (word) matches.add(word);
  }
  if (matches.size === 0) return null;
  return `Medbring: ${[...matches].slice(0, 4).join(", ")}`;
}

/** Strips HTML tags, scripts, and styles safely so team notes are treated strictly as plain data. */
export function sanitizeHoldsportHtml(
  rawHtml: string | null | undefined,
): string {
  if (!rawHtml) return "";
  return rawHtml
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(?:br|\/p|\/div|\/li|\/h[1-6])\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/[ \t]+([.,;:!?])/g, "$1")
    .trim();
}

function resolveProfileFullName(p: RawHoldsportProfile): string {
  const joined = [p.firstname, p.lastname]
    .map((s) => (s ?? "").trim())
    .filter(Boolean)
    .join(" ");
  return joined || (p.name ?? "").trim() || `Profil ${p.id}`;
}

/** Links Holdsport profiles to Aula children by first name; adult parent profile defaults OFF. */
export function autoLinkProfilesToAulaChildren(
  rawProfiles: RawHoldsportProfile[],
  aulaChildren: AulaChild[],
  existingLinks: HoldsportProfileLink[] = [],
  includeAdultProfile = false,
): HoldsportProfileLink[] {
  const prevById = new Map(existingLinks.map((l) => [l.profileId, l]));
  return rawProfiles.map((raw, idx) => {
    const profileId = String(raw.id);
    const fullName = resolveProfileFullName(raw);
    const firstName = fullName.split(/\s+/)[0] || fullName;
    const prev = prevById.get(profileId);
    const isAdult =
      raw.primary === true ||
      raw.primary === "true" ||
      raw.is_parent === true ||
      raw.is_parent === "true" ||
      (rawProfiles.length > 1 && idx === 0);
    const matchedAula = aulaChildren.find(
      (c) => c.firstName.trim().toLowerCase() === firstName.toLowerCase(),
    );
    const linkedAulaChildId = prev
      ? prev.linkedAulaChildId
      : isAdult
        ? null
        : (matchedAula?.id ?? null);
    const linkedChildName = prev
      ? prev.linkedChildName
      : isAdult
        ? null
        : (matchedAula?.firstName ?? firstName);
    const enabled = prev ? prev.enabled : isAdult ? includeAdultProfile : true;
    const clubName =
      typeof raw.club === "string" &&
      raw.club !== "true" &&
      raw.club !== "false"
        ? raw.club
        : null;
    return {
      profileId,
      fullName,
      firstName,
      isAdult,
      enabled,
      linkedAulaChildId,
      linkedChildName,
      clubName,
    };
  });
}

/** Normalizes a raw Holdsport activity + optional tasks into Taskero's internal HoldsportActivity. */
export function normalizeHoldsportActivity(params: {
  raw: RawHoldsportActivity;
  profile: HoldsportProfileLink;
  teamNameFallback?: string | null;
  rawTasks?: RawHoldsportTask[];
}): HoldsportActivity | null {
  const { raw, profile } = params;
  const activityId = Number(raw.id);
  if (!Number.isFinite(activityId)) return null;
  const dateIso =
    toCopenhagenDateIso(raw.starttime ?? "") ??
    (raw.starttime ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateIso)) return null;

  const rawTeamName = (raw.team_name ?? params.teamNameFallback ?? "").trim();
  const teamName = cleanHoldsportTeamName(rawTeamName);
  const rawName = (raw.name ?? "Træning").trim();
  const category = classifyHoldsportCategory({
    name: rawName,
    eventType: raw.event_type,
    cancelled: raw.cancelled,
    comment: raw.comment,
  });
  const endRaw = normalizeHoldsportEndtime(raw.endtime);
  const startTime = toCopenhagenTime(raw.starttime ?? "");
  const endTime = endRaw ? toCopenhagenTime(endRaw) : null;
  const comment = raw.comment ? sanitizeHoldsportHtml(raw.comment) : null;
  const pickupTime = raw.pickup_time?.trim() || null;
  const place =
    [raw.place?.trim(), raw.place_address?.trim()].filter(Boolean).join(", ") ||
    null;

  const myUser = (raw.activities_users ?? []).find(
    (u) => String(u.user_id ?? u.id ?? "") === profile.profileId,
  );
  const statusCode =
    raw.user_status ??
    myUser?.status_code ??
    myUser?.joined_status ??
    myUser?.status ??
    raw.status ??
    0;
  const attendanceStatus = mapNumericAttendanceStatus(statusCode);
  const actions = normalizeHoldsportActions(raw.actions);
  const canRespond =
    raw.can_respond !== false && actions.length > 0 && category !== "aflyst";

  const tasks: HoldsportTask[] = (params.rawTasks ?? []).map((t) => {
    const assigneeId = t.assigned_user_id ?? t.user_id;
    return {
      id: `hstask:${activityId}:${t.id}`,
      activityId,
      title: (t.title ?? t.name ?? "Opgave").trim(),
      assignedToProfile:
        assigneeId != null && String(assigneeId) === profile.profileId,
      assigneeName: t.assigned_user_name?.trim() || null,
    };
  });

  const childName = profile.linkedChildName?.trim() || profile.firstName;
  return {
    id: `hs:${profile.profileId}:${activityId}`,
    activityId,
    profileId: profile.profileId,
    childName,
    teamId: Number(raw.team_id ?? 0),
    teamName,
    rawTeamName: rawTeamName || teamName,
    title: resolveHoldsportDisplayTitle(rawName, rawTeamName),
    rawName,
    category,
    dateIso,
    startTime,
    endTime,
    pickupTime,
    place,
    gearHint: extractHoldsportGearHint(comment),
    comment,
    cancelled: category === "aflyst",
    attendanceStatus,
    canRespond,
    hasPaymentAction: actions.some((a) => a.isPayment),
    hasPositionalUsers: hasPositionalActivityUsers(raw.activities_users),
    actions,
    tasks,
  };
}

/** Sanitizes raw Holdsport team note into plain text data. */
export function normalizeHoldsportNote(
  raw: RawHoldsportNote,
  profile: HoldsportProfileLink,
  teamId: number,
): HoldsportNote | null {
  const cleanText = sanitizeHoldsportHtml(raw.body);
  const title = sanitizeHoldsportHtml(raw.title) || "Holdnote";
  if (!cleanText && !title) return null;
  return {
    id: `hsnote:${profile.profileId}:${teamId}:${raw.id}`,
    teamId,
    profileId: profile.profileId,
    childName: profile.linkedChildName?.trim() || profile.firstName,
    title,
    cleanText,
    publishedAt: raw.created_at ?? raw.updated_at ?? null,
  };
}
