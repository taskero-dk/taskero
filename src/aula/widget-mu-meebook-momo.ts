import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import {
  getMondayOfIsoWeek,
  parseJsonUnknown,
  stripHtmlToText,
  toCopenhagenDateIso,
} from "./aula-text-utils.ts";
import { makeUgeplanDoc } from "./widget-easyiq-docendo.ts";

export { fetchMeebook, fetchMeebookWeeklyBooks } from "./widget-meebook.ts";
export { fetchMinUddannelse } from "./widget-minuddannelse.ts";

const SYSTEMATIC_API = "https://systematic-momo.dk/api/aula";

function matchChildByIdentity(
  children: AulaChild[],
  userIdRaw?: unknown,
  nameRaw?: unknown,
): AulaChild | undefined {
  const uid = String(userIdRaw ?? "")
    .trim()
    .toLowerCase();
  if (uid) {
    const byUid = children.find((c) => c.userId.trim().toLowerCase() === uid);
    if (byUid) return byUid;
  }
  const full = String(nameRaw ?? "")
    .trim()
    .toLowerCase();
  if (!full) return undefined;
  const exact = children.find((c) => c.name.trim().toLowerCase() === full);
  if (exact) return exact;
  const first = full.split(/\s+/)[0] ?? full;
  return children.find((c) => c.firstName.trim().toLowerCase() === first);
}

function formatIsoDayMonth(iso: string): string {
  return `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}`;
}

export async function fetchSystematicMomo(params: {
  bridge: TaskeroBridge;
  jwt: string;
  guardianUserId: string;
  institutionCodes: string[];
  children: AulaChild[];
  isoWeek: string;
  onWarning?: (warning: string) => void;
}): Promise<UgeplanDocument[]> {
  const docs: UgeplanDocument[] = [];
  const from = getMondayOfIsoWeek(params.isoWeek);
  const due = new Date(`${from}T00:00:00Z`);
  due.setUTCDate(due.getUTCDate() + 14);
  const dueStr = due.toISOString().slice(0, 10);
  const childParams = params.children
    .map((c) => `children=${encodeURIComponent(c.userId)}`)
    .join("&");
  const instParams = params.institutionCodes
    .map((code) => `institutions=${encodeURIComponent(code)}`)
    .join("&");

  const res = await params.bridge.aulaHttpRequest({
    url:
      `${SYSTEMATIC_API}/reminders/v1?${childParams}&from=${from}&dueNoLaterThan=${dueStr}` +
      `&widgetVersion=1.10&userProfile=guardian&sessionId=${encodeURIComponent(params.guardianUserId)}&${instParams}`,
    method: "GET",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Aula-Authorization": `Bearer ${params.jwt}`,
      Origin: "https://www.aula.dk",
      Referer: "https://www.aula.dk/",
      zone: "Europe/Copenhagen",
    },
  });
  if (res.status !== 200) {
    params.onWarning?.(`Huskelisten: reminders HTTP ${res.status}`);
    return docs;
  }
  const list = parseJsonUnknown(res.body);
  if (!Array.isArray(list)) return docs;

  const sectionsByChild = new Map<
    string,
    Array<{ heading: string; body: string }>
  >();

  for (const rawItem of list as Array<Record<string, unknown>>) {
    const isPersonGrouped =
      "teamReminders" in rawItem ||
      "assignmentReminders" in rawItem ||
      "courseReminders" in rawItem;

    if (!isPersonGrouped) {
      const target =
        matchChildByIdentity(
          params.children,
          rawItem.childId,
          rawItem.childName,
        ) ?? (params.children.length === 1 ? params.children[0] : undefined);
      if (!target) continue;
      const body = stripHtmlToText(
        rawItem.description ??
          rawItem.title ??
          rawItem.text ??
          rawItem.reminderText,
      );
      const dIso = toCopenhagenDateIso(String(rawItem.dueDate ?? from)) ?? from;
      if (body) {
        const arr = sectionsByChild.get(target.id) ?? [];
        arr.push({ heading: `${dIso} · Huskelisten`, body });
        sectionsByChild.set(target.id, arr);
      }
      continue;
    }

    const child =
      matchChildByIdentity(params.children, rawItem.userId, rawItem.userName) ??
      (params.children.length === 1 ? params.children[0] : undefined);
    if (!child) continue;
    const arr = sectionsByChild.get(child.id) ?? [];

    for (const r of (Array.isArray(rawItem.teamReminders)
      ? rawItem.teamReminders
      : []) as Array<Record<string, unknown>>) {
      const body = stripHtmlToText(r.reminderText ?? r.description);
      const dIso = toCopenhagenDateIso(String(r.dueDate ?? from)) ?? from;
      const subj =
        String(r.subjectName ?? "Huskelisten").trim() || "Huskelisten";
      if (body) arr.push({ heading: `${dIso} · ${subj}`, body });
    }

    for (const r of (Array.isArray(rawItem.assignmentReminders)
      ? rawItem.assignmentReminders
      : []) as Array<Record<string, unknown>>) {
      const text = stripHtmlToText(
        r.assignmentText ?? r.title ?? r.description,
      );
      const dIso = toCopenhagenDateIso(String(r.dueDate ?? ""));
      const courses = Array.isArray(r.courseSubjects)
        ? (r.courseSubjects as unknown[]).map(String).filter(Boolean).join(", ")
        : "";
      const subj = courses || "Opgave";
      if (text) {
        const body = dIso
          ? `${text} (afleveres senest ${formatIsoDayMonth(dIso)})`
          : text;
        arr.push({ heading: `${dIso ?? from} · ${subj}`, body });
      }
    }

    for (const r of (Array.isArray(rawItem.courseReminders)
      ? rawItem.courseReminders
      : []) as Array<Record<string, unknown>>) {
      const body = stripHtmlToText(
        r.reminderText ?? r.courseText ?? r.description ?? r.title,
      );
      const dIso = toCopenhagenDateIso(String(r.dueDate ?? from)) ?? from;
      const subj = String(r.subjectName ?? "Kursus").trim() || "Kursus";
      if (body) arr.push({ heading: `${dIso} · ${subj}`, body });
    }

    sectionsByChild.set(child.id, arr);
  }

  for (const child of params.children) {
    const sections = sectionsByChild.get(child.id) ?? [];
    const doc = makeUgeplanDoc({
      child,
      weekKey: "denne_uge",
      isoWeek: params.isoWeek,
      provider: "Huskelisten",
      sections,
    });
    if (doc) docs.push(doc);
  }
  return docs;
}
