import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type {
  AulaChild,
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
} from "../types.ts";
import {
  isAbsentPresenceStatus,
  parsePresenceClock,
} from "./aula-presence-bday-parser.ts";
import { parseJsonObject, toCopenhagenDateIso } from "./aula-text-utils.ts";
import {
  getSfoWeekWindows,
  mergeSfoHistoryMaps,
  mergeSfoPresenceSnapshot,
  stripDemoSfoHistory,
} from "./sfo-timeline.ts";

async function queryPresenceRegsForIds(
  bridge: TaskeroBridge,
  apiUrl: string,
  ids: string[],
  fromDate: string,
  toDate: string,
): Promise<{ status: number; records: Array<Record<string, unknown>> }> {
  const idQs = ids
    .map((id) => `institutionProfileIds[]=${encodeURIComponent(id)}`)
    .join("&");
  const res = await bridge.aulaHttpRequest({
    url: `${apiUrl}/?method=presence.getPresenceRegistrations&${idQs}&fromDate=${fromDate}&toDate=${toDate}`,
    method: "GET",
    attachAulaToken: true,
  });
  if (res.status !== 200) return { status: res.status, records: [] };
  const json = parseJsonObject(res.body);
  const data = Array.isArray(json?.data)
    ? (json.data as Array<Record<string, unknown>>)
    : [];
  return { status: res.status, records: data };
}

export async function fetchAndBackfillPresenceRegistrations(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  children: AulaChild[];
  todayIso: string;
  history: SfoHistoryMap;
}): Promise<SfoHistoryMap> {
  if (params.children.length === 0) return params.history;
  const fromDate =
    getSfoWeekWindows(params.todayIso).prevWeek.days[0]?.iso ?? params.todayIso;
  const ids = params.children.map((c) => c.id);
  const incoming: SfoHistoryMap = {};

  try {
    let records: Array<Record<string, unknown>> = [];
    const batch = await queryPresenceRegsForIds(
      params.bridge,
      params.apiUrl,
      ids,
      fromDate,
      params.todayIso,
    );
    if (batch.status === 200) {
      records = batch.records;
    } else if (ids.length > 1) {
      for (const id of ids) {
        const single = await queryPresenceRegsForIds(
          params.bridge,
          params.apiUrl,
          [id],
          fromDate,
          params.todayIso,
        );
        records.push(...single.records);
      }
    }

    for (const rec of records) {
      if (
        (rec.status !== undefined &&
          rec.status !== null &&
          String(rec.status).trim() !== "" &&
          isAbsentPresenceStatus(Number(rec.status))) ||
        rec.isSick === true ||
        rec.sick === true
      ) {
        continue;
      }
      const childId = String(
        rec.institutionProfileId ?? rec.childId ?? "",
      ).trim();
      const dateIso = toCopenhagenDateIso(String(rec.date ?? ""));
      if (!childId || !dateIso) continue;
      const checkIn = parsePresenceClock(rec.checkInTime, dateIso);
      const checkOut = parsePresenceClock(rec.checkOutTime, dateIso);
      const exitWith =
        typeof rec.exitWith === "string" && rec.exitWith.trim()
          ? rec.exitWith.trim()
          : null;
      if (!checkIn && !checkOut) continue;

      incoming[childId] ??= {};
      const entries: SfoTimelineEntry[] = incoming[childId][dateIso] ?? [];
      if (checkIn) {
        entries.push({ time: checkIn, kind: "checkin", label: "Tjekket ind" });
      }
      if (checkOut) {
        entries.push({
          time: checkOut,
          kind: "checkout",
          label: exitWith ? `Hentet · ${exitWith}` : "Hentet",
        });
      }
      incoming[childId][dateIso] = entries;
    }
  } catch {
    return params.history;
  }

  return mergeSfoHistoryMaps(params.history, incoming, params.todayIso);
}

export async function syncAndBackfillSfoHistory(params: {
  bridge: TaskeroBridge;
  apiUrl: string;
  children: AulaChild[];
  presence: ChildPresence[];
  todayIso: string;
  prevHistory: SfoHistoryMap | undefined;
  isBackground?: boolean;
}): Promise<SfoHistoryMap> {
  const nativeRaw = await params.bridge.readNativeSfoLog?.();
  const nativeMap = nativeRaw
    ? (parseJsonObject(nativeRaw) as SfoHistoryMap | null)
    : null;
  const cleanPrev = stripDemoSfoHistory(params.prevHistory, params.children);
  const cleanNative = nativeMap
    ? stripDemoSfoHistory(nativeMap, params.children)
    : undefined;
  const withSnap = mergeSfoPresenceSnapshot(
    mergeSfoHistoryMaps(cleanPrev, cleanNative, params.todayIso),
    params.presence,
    params.todayIso,
  );
  if (params.isBackground) return withSnap;
  return fetchAndBackfillPresenceRegistrations({
    bridge: params.bridge,
    apiUrl: params.apiUrl,
    children: params.children,
    todayIso: params.todayIso,
    history: withSnap,
  });
}

export function buildDemoSfoHistory(todayIso: string): SfoHistoryMap {
  const { thisWeek, prevWeek } = getSfoWeekWindows(todayIso);
  const emilDays: Record<string, SfoTimelineEntry[]> = {};
  const frejaDays: Record<string, SfoTimelineEntry[]> = {};

  const w0 = prevWeek.days[0]?.iso;
  const w2 = prevWeek.days[2]?.iso;
  const c0 = thisWeek.days[0]?.iso;
  const c1 = thisWeek.days[1]?.iso;

  if (w0 && w0 < todayIso) {
    emilDays[w0] = [
      { time: "07:54", kind: "checkin", label: "Tjekket ind" },
      { time: "12:30", kind: "location", label: "Krea-værksted" },
      { time: "15:25", kind: "checkout", label: "Hentet · Mor" },
    ];
  }
  if (w2 && w2 < todayIso) {
    emilDays[w2] = [
      { time: "07:50", kind: "checkin", label: "Tjekket ind" },
      { time: "14:10", kind: "location", label: "Stor legeplads" },
      { time: "15:40", kind: "checkout", label: "Hentet · Far" },
    ];
  }
  if (c0 && c0 <= todayIso) {
    emilDays[c0] = [
      { time: "07:55", kind: "checkin", label: "Tjekket ind" },
      { time: "12:30", kind: "location", label: "Bålmad i skoven" },
      { time: "14:15", kind: "location", label: "Stor legeplads" },
      { time: "15:30", kind: "checkout", label: "Hentet · Mor" },
    ];
    frejaDays[c0] = [
      { time: "08:02", kind: "checkin", label: "Tjekket ind" },
      { time: "13:15", kind: "location", label: "Gymnastiksalen" },
      { time: "15:10", kind: "checkout", label: "Hentet" },
    ];
  }
  if (c1 && c1 <= todayIso) {
    emilDays[c1] = [
      { time: "07:52", kind: "checkin", label: "Tjekket ind" },
      { time: "13:45", kind: "location", label: "Solstuen" },
      { time: "15:45", kind: "checkout", label: "Hentet · Mor" },
    ];
  }
  return { "c-emil": emilDays, "c-freja": frejaDays };
}
