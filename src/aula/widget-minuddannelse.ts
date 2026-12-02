import type { TaskeroBridge } from "../bridge/native-bridge.ts";
import type { AulaChild, UgeplanDocument } from "../types.ts";
import {
  decodeMuDeeplink,
  parseJsonObject,
  stripHtmlToText,
  toCopenhagenDateIso,
} from "./aula-text-utils.ts";
import { makeUgeplanDoc } from "./widget-easyiq-docendo.ts";

const MIN_UDDANNELSE_API = "https://api.minuddannelse.net/aula";
const MU_WEB_API =
  "https://www.minuddannelse.net/api/forloebsafvikling/opgaver/getOpgaveliste";
const MU_ALLOWED_HOSTS = new Set([
  "api.minuddannelse.net",
  "www.minuddannelse.net",
  "minuddannelse.net",
]);

function findMatchingChild(
  children: AulaChild[],
  rawName: string,
): AulaChild | undefined {
  const full = rawName.trim().toLowerCase();
  if (!full) return undefined;
  const exact = children.find((c) => c.name.trim().toLowerCase() === full);
  if (exact) return exact;
  const first = full.split(/\s+/)[0] ?? full;
  return children.find((c) => c.firstName.trim().toLowerCase() === first);
}

function parseMuAssignmentContent(opgave: Record<string, unknown>): string {
  const indholdsType = String(opgave.indholdsType ?? "text").trim();
  if (indholdsType && indholdsType !== "text") return "";
  const raw = opgave.indhold;
  if (!raw) return "";
  const obj =
    typeof raw === "string"
      ? parseJsonObject(raw)
      : raw && typeof raw === "object"
        ? (raw as Record<string, unknown>)
        : null;
  const html = typeof obj?.text === "string" ? obj.text : "";
  return html.trim() ? stripHtmlToText(html) : "";
}

function validateMuUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    if (!MU_ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== "443") return null;
    return parsed;
  } catch {
    return null;
  }
}

async function openMuWebSession(params: {
  bridge: TaskeroBridge;
  loginUrl: string;
  jwt: string;
  guardianUserId: string;
  childFilter: string;
}): Promise<boolean> {
  const qs =
    `assuranceLevel=2&childFilter=${params.childFilter}` +
    `&isMobileApp=false&placement=narrow&sessionUUID=${encodeURIComponent(params.guardianUserId)}&userProfile=guardian`;
  let url = params.loginUrl.includes("?")
    ? `${params.loginUrl}&${qs}`
    : `${params.loginUrl}?${qs}`;

  for (let hop = 0; hop < 7; hop += 1) {
    if (!validateMuUrl(url)) return false;
    const res = await params.bridge.aulaHttpRequest({
      url,
      method: "GET",
      followRedirects: false,
      sessionKey: "mu-web",
      ...(hop === 0
        ? { headers: { Authorization: `Bearer ${params.jwt}` } }
        : {}),
    });
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers?.location ?? res.headers?.Location ?? "";
      if (!loc) return false;
      url = new URL(loc, url).toString();
      continue;
    }
    return res.status >= 200 && res.status < 300;
  }
  return false;
}

async function fetchMuWebAssignments(
  bridge: TaskeroBridge,
  pupilId: string,
  isoWeek: string,
): Promise<Array<Record<string, unknown>> | null> {
  const res = await bridge.aulaHttpRequest({
    url: `${MU_WEB_API}?tidspunkt=${encodeURIComponent(isoWeek)}&elevId=${encodeURIComponent(pupilId)}`,
    method: "GET",
    followRedirects: false,
    sessionKey: "mu-web",
    headers: {
      Accept: "application/json",
      "X-Requested-With": "XMLHttpRequest",
    },
  });
  if (
    res.status < 200 ||
    res.status >= 300 ||
    res.body.trim().replace(/^"|"$/g, "") === "Unauthorized" ||
    /^\s*<(?:!doctype\s+html|html)\b/i.test(res.body)
  ) {
    return null;
  }
  const json = parseJsonObject(res.body);
  return Array.isArray(json?.opgaver)
    ? (json.opgaver as Array<Record<string, unknown>>)
    : null;
}

async function enrichMuOpgaver(params: {
  bridge: TaskeroBridge;
  opgaver: Array<Record<string, unknown>>;
  isoWeek: string;
  jwt: string;
  guardianUserId: string;
  childFilter: string;
}): Promise<void> {
  const pupils = new Map<
    string,
    { loginUrl: string; items: Array<Record<string, unknown>> }
  >();
  for (const opg of params.opgaver) {
    const redirectUrl = typeof opg.url === "string" ? opg.url : "";
    const parsedRedirect = validateMuUrl(redirectUrl);
    if (
      parsedRedirect?.hostname !== "api.minuddannelse.net" ||
      !parsedRedirect.pathname.startsWith("/aula/redirect/") ||
      parsedRedirect.search ||
      parsedRedirect.hash
    ) {
      continue;
    }
    const target = decodeMuDeeplink(redirectUrl);
    const parsedTarget = target ? validateMuUrl(target) : null;
    const match = parsedTarget
      ? /^\/Node\/minuge\/(\d+)\/?$/.exec(parsedTarget.pathname)
      : null;
    if (parsedTarget?.hostname !== "www.minuddannelse.net" || !match?.[1]) {
      continue;
    }
    const bucket = pupils.get(match[1]) ?? { loginUrl: redirectUrl, items: [] };
    bucket.items.push(opg);
    pupils.set(match[1], bucket);
  }

  let loginAttempted = false;
  for (const [pupilId, { loginUrl, items }] of pupils.entries()) {
    try {
      let details = await fetchMuWebAssignments(
        params.bridge,
        pupilId,
        params.isoWeek,
      );
      if (!details && !loginAttempted) {
        loginAttempted = true;
        const loggedIn = await openMuWebSession({
          bridge: params.bridge,
          loginUrl,
          jwt: params.jwt,
          guardianUserId: params.guardianUserId,
          childFilter: params.childFilter,
        });
        if (loggedIn) {
          details = await fetchMuWebAssignments(
            params.bridge,
            pupilId,
            params.isoWeek,
          );
        }
      }
      if (!details) continue;
      const byId = new Map<string, Record<string, unknown>>();
      for (const d of details) {
        if (typeof d.id === "string") {
          byId.set(d.id.replace(/-/g, "").toLowerCase(), d);
        }
      }
      for (const item of items) {
        if (typeof item.id !== "string") continue;
        const match = byId.get(item.id.replace(/-/g, "").toLowerCase());
        if (match && match.indhold !== undefined) {
          item.indhold = match.indhold;
          item.indholdsType = match.indholdsType ?? "text";
        }
      }
    } catch {
      // Keep metadata when optional MU web enrichment fails
    }
  }
}

export async function fetchMinUddannelse(params: {
  bridge: TaskeroBridge;
  apiUrl?: string;
  opgWidgetId?: string | null;
  ugeJwt: string | null;
  opgJwt: string | null;
  guardianUserId: string;
  children: AulaChild[];
  isoWeek: string;
  weekKey: "denne_uge" | "naeste_uge";
  onWarning?: (warning: string) => void;
}): Promise<UgeplanDocument[]> {
  const docs: UgeplanDocument[] = [];
  const childFilter = encodeURIComponent(
    params.children.map((c) => c.userId).join(","),
  );
  const sectionsByChild = new Map<
    string,
    Array<{ heading: string; body: string }>
  >();

  if (params.ugeJwt) {
    const res = await params.bridge.aulaHttpRequest({
      url:
        `${MIN_UDDANNELSE_API}/ugebrev?assuranceLevel=2&childFilter=${childFilter}` +
        `&currentWeekNumber=${encodeURIComponent(params.isoWeek)}&isMobileApp=false` +
        `&placement=narrow&sessionUUID=${encodeURIComponent(params.guardianUserId)}&userProfile=guardian`,
      method: "GET",
      headers: {
        Authorization: `Bearer ${params.ugeJwt}`,
        accept: "application/json",
      },
    });
    if (res.status !== 200) {
      params.onWarning?.(`MinUddannelse: ugebrev HTTP ${res.status}`);
    } else {
      const json = parseJsonObject(res.body);
      const personer = Array.isArray(json?.personer)
        ? (json.personer as Array<Record<string, unknown>>)
        : [];
      for (const person of personer) {
        const child = findMatchingChild(
          params.children,
          String(person.navn ?? ""),
        );
        if (!child) continue;
        const insts = Array.isArray(person.institutioner)
          ? (person.institutioner as Array<Record<string, unknown>>)
          : [];
        for (const inst of insts) {
          const breve = Array.isArray(inst.ugebreve)
            ? (inst.ugebreve as Array<Record<string, unknown>>)
            : [];
          for (const brev of breve) {
            const text = stripHtmlToText(brev.indhold);
            if (text) {
              const arr = sectionsByChild.get(child.id) ?? [];
              arr.push({ heading: "Ugebrev (Min Uddannelse)", body: text });
              sectionsByChild.set(child.id, arr);
            }
          }
        }
      }
    }
  }

  if (params.opgJwt) {
    const res = await params.bridge.aulaHttpRequest({
      url:
        `${MIN_UDDANNELSE_API}/opgaveliste?assuranceLevel=2&childFilter=${childFilter}` +
        `&currentWeekNumber=${encodeURIComponent(params.isoWeek)}&isMobileApp=false` +
        `&placement=narrow&sessionUUID=${encodeURIComponent(params.guardianUserId)}&userProfile=guardian`,
      method: "GET",
      headers: {
        Authorization: `Bearer ${params.opgJwt}`,
        accept: "application/json",
      },
    });
    if (res.status !== 200) {
      params.onWarning?.(`MinUddannelse: opgaveliste HTTP ${res.status}`);
    } else {
      const json = parseJsonObject(res.body);
      const opgaver = Array.isArray(json?.opgaver)
        ? (json.opgaver as Array<Record<string, unknown>>)
        : [];
      await enrichMuOpgaver({
        bridge: params.bridge,
        opgaver,
        isoWeek: params.isoWeek,
        jwt: params.opgJwt,
        guardianUserId: params.guardianUserId,
        childFilter,
      });

      for (const opg of opgaver) {
        const child = findMatchingChild(
          params.children,
          String(opg.kuvertnavn ?? ""),
        );
        if (!child) continue;
        const hold = Array.isArray(opg.hold)
          ? (opg.hold as Array<Record<string, unknown>>)
          : [];
        const subjects = hold
          .map((h) => String(h.fagNavn ?? h.navn ?? "").trim())
          .filter(Boolean)
          .join(", ");
        const deadlineIso = toCopenhagenDateIso(
          String(opg.afleveringsdato ?? ""),
        );
        const fristPhrase =
          !opg.erFaerdig && deadlineIso
            ? `Afleveres senest ${Number(deadlineIso.slice(8, 10))}/${Number(deadlineIso.slice(5, 7))}`
            : opg.erFaerdig
              ? "Færdig"
              : "Ikke færdig";
        const contentText = parseMuAssignmentContent(opg);
        const link = decodeMuDeeplink(String(opg.url ?? ""));
        const parts = [
          subjects ? `${subjects}` : "",
          String(opg.opgaveType ?? "").trim(),
          fristPhrase,
          contentText,
          link ?? "",
        ].filter(Boolean);
        const arr = sectionsByChild.get(child.id) ?? [];
        arr.push({
          heading:
            `${String(opg.ugedag ?? "")} · ${String(opg.title ?? "Opgave")}`.trim(),
          body: parts.join(" · "),
        });
        sectionsByChild.set(child.id, arr);
      }
    }
  }

  for (const child of params.children) {
    const sec = sectionsByChild.get(child.id) ?? [];
    const doc = makeUgeplanDoc({
      child,
      weekKey: params.weekKey,
      isoWeek: params.isoWeek,
      provider: "MinUddannelse",
      sections: sec,
    });
    if (doc) docs.push(doc);
  }
  return docs;
}
