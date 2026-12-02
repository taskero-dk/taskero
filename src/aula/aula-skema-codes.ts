const pairsToRecord = (s: string): Record<string, string> =>
  Object.fromEntries(s.split("|").map((p) => p.split("=") as [string, string]));

export const SUBJECT_CODE_MAP: Record<string, string> = pairsToRecord(
  "DAN=Dansk|MAT=Matematik|ENG=Engelsk|IDR=Idræt|MUS=Musik|" +
    "NT=Natur/teknologi|N/T=Natur/teknologi|N&T=Natur/teknologi|" +
    "BIL=Billedkunst|BILL=Billedkunst|KR=Kristendom|KRI=Kristendom|HIS=Historie|" +
    "HÅV=Håndværk og design|HDS=Håndværk og design|H&D=Håndværk og design|H/D=Håndværk og design|" +
    "MINI SFO=Mini SFO|MINI-SFO=Mini SFO|MINISFO=Mini SFO|FAGDAG=Fagdag|" +
    "TYS=Tysk|SAM=Samfundsfag|GEO=Geografi|BIO=Biologi|" +
    "FYS=Fysik/kemi|F/K=Fysik/kemi|F&K=Fysik/kemi|" +
    "MAD=Madkundskab|M&H=Madkundskab|M/H=Madkundskab|KLA=Klassens tid|" +
    "USU=Understøttende undervisning|UUV=Understøttende undervisning|" +
    "SVØ=Svømning|SVØM=Svømning|FRA=Fransk|VAL=Valgfag|" +
    "PLC=Pædagogisk Læringscenter|BIB=Bibliotek|BEV=Bevægelse|FF=Faglig fordybelse",
);
const AUX_STAFF_MAP = pairsToRecord(
  "pæd=Pædagog|paed=Pædagog|pædagog=Pædagog|støt=Støtte|stot=Støtte|støtte=Støtte|tima=TIMA",
);
export const CORE_SUBJECTS = new Set(
  Object.entries(SUBJECT_CODE_MAP)
    .filter(([k]) => k !== "FAGDAG")
    .map(([, v]) => v.toLowerCase()),
);
const HARD_DROP = new Set(
  "tolk,tolketimer,akt,to-lærer,tolærer,2-lærer,to-laerer,tolaerer,co-teacher".split(
    ",",
  ),
);
const GENERIC_CLASS_RE = /^(?:bhk|børnehaveklassen?|bh\.?\s*klasse)$/i;
const ROOM_OR_META_RE =
  /^(?:hal|sal|salen|festsal(?:en)?|multihal(?:len)?|multisal(?:en)?|gymnastiksal(?:en)?|svømmehal(?:len)?|værksted(?:et)?|skolekøkken(?:et)?|bibliotek(?:et)?|skolebibliotek(?:et)?|normperiod|musik|bill|lokale?|lok\.?|[a-d]|(?:lok(?:ale)?\.?\s*)?[a-zæøå]?\d{1,3}[a-zæøå]?|\d{1,2}\.?[a-d])$/i;
const EXTRA_NAMES = [
  "Skolebibliotek",
  "Bevægelsesbånd",
  "Gymnastik",
  "Udeskole",
];
const KNOWN_NAMES = [
  ...new Set([...Object.values(SUBJECT_CODE_MAP), ...EXTRA_NAMES]),
].sort((a, b) => b.length - a.length);

export type SubjectKind = "drop" | "aux_fallback" | "takeover" | "subject";
export type ClassifiedSubject = { kind: SubjectKind; subject: string };

const normKey = (t: string) =>
  t
    .replace(/\s*([/&])\s*/g, "$1")
    .replace(/\.+$/g, "")
    .toUpperCase();
const normLow = (t: string) =>
  t
    .toLowerCase()
    .replace(/(?<![\p{L}\d])(?:to|2)\s+lærer(?![\p{L}\d])/giu, "to-lærer")
    .replace(/\.+$/g, "")
    .trim();
const isHardDrop = (low: string) =>
  HARD_DROP.has(low) || /^akt-(?:tid|støtte|vejleder)$/i.test(low);
const isRoomOrAlias = (tok: string, subj: string) =>
  ROOM_OR_META_RE.test(tok) ||
  SUBJECT_CODE_MAP[normKey(tok)] === subj ||
  tok.toLowerCase() === subj.toLowerCase();
export const resCode = (key: string, subject: string): ClassifiedSubject => ({
  kind: key === "FAGDAG" ? "takeover" : "subject",
  subject,
});
const stripClassTags = (raw: string) =>
  raw
    .replace(/\(\s*\d{1,2}\.?\s?[a-zæøå]\s*\)/gi, " ")
    .replace(/(?:^|[\s\-–:|])\d{1,2}\.?\s?[a-zæøå](?=$|[\s\-–:|])/gi, " ")
    .replace(/^[\s\-–:|]+|[\s\-–:|]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();

function stripCommaMeta(clean: string): string {
  if (!clean.includes(",")) return clean;
  const segs = clean
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const head = segs[0] ?? "";
  const headKnown = Boolean(
    SUBJECT_CODE_MAP[normKey(head)] || AUX_STAFF_MAP[head.toLowerCase()],
  );
  if (!headKnown && SUBJECT_CODE_MAP[normKey(segs[1] ?? "")])
    return segs.join(" ");
  const isMeta =
    headKnown ||
    /^[A-ZÆØÅ]{2,4}$/.test(segs[1] ?? "") ||
    segs.slice(1).every((p) => p.length <= 12);
  return head && segs.length > 1 && isMeta ? head : clean;
}

function resolveCodeWithTrail(
  codeTok: string,
  trail: string[],
  allowExtra: boolean,
): ClassifiedSubject | null {
  const key = normKey(codeTok);
  const mapped = SUBJECT_CODE_MAP[key];
  if (!mapped) return null;
  if (trail.length === 0 || trail.every((t) => isRoomOrAlias(t, mapped)))
    return resCode(key, mapped);
  return allowExtra ? resCode(key, `${mapped} · ${trail.join(" ")}`) : null;
}

function matchKnownSubjectName(text: string): ClassifiedSubject | null {
  const low = text.toLowerCase();
  for (const name of KNOWN_NAMES) {
    if (!low.startsWith(name.toLowerCase())) continue;
    const after = text.slice(name.length);
    if (after && !/^[\s\-–:|·]/.test(after)) continue;
    const rest = after
      .replace(/^[\s\-–:|·]+/, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (rest.length === 0 || rest.every((t) => isRoomOrAlias(t, name))) {
      return resCode(name === "Fagdag" ? "FAGDAG" : "", name);
    }
  }
  return null;
}

function resolveSimpleToken(
  tokenText: string,
  rawClean: string,
): ClassifiedSubject | null {
  const key = normKey(tokenText);
  if (SUBJECT_CODE_MAP[key]) return resCode(key, SUBJECT_CODE_MAP[key]);
  const low = normLow(tokenText);
  if (isHardDrop(low)) return { kind: "drop", subject: rawClean };
  if (GENERIC_CLASS_RE.test(low))
    return { kind: "aux_fallback", subject: "Børnehaveklasse" };
  return AUX_STAFF_MAP[low]
    ? { kind: "aux_fallback", subject: AUX_STAFF_MAP[low] }
    : null;
}

function resolveGridSubject(
  base: string,
  rawClean: string,
): ClassifiedSubject | null {
  const words = base.split(/\s+/).filter(Boolean);
  if (words.length < 2) return null;
  const direct =
    matchKnownSubjectName(base) ??
    resolveCodeWithTrail(words[0] ?? "", words.slice(1), false);
  if (direct) return direct;

  const head = words[0] ?? "";
  if (
    resolveSimpleToken(head, rawClean) ||
    head.toLowerCase() === "uvs" ||
    !/^[A-ZÆØÅ]{2,4}$/.test(head.replace(/\.+$/, ""))
  ) {
    return null;
  }
  const tail = words.slice(1).join(" ");
  return (
    resolveSimpleToken(tail, rawClean) ??
    matchKnownSubjectName(tail) ??
    resolveCodeWithTrail(words[1] ?? "", words.slice(2), true)
  );
}

/** Expands Aula subject codes, grid cells (`MP BIB 4A`, `MB UUV 4A`), aux labels, and drops. */
export function resolveAulaSubjectTitle(
  preClean: string,
): ClassifiedSubject | { kind: "raw"; base: string; parts: string[] } {
  const clean = stripCommaMeta(preClean);
  const base = stripClassTags(clean) || clean;
  const matched =
    resolveSimpleToken(base, clean) ?? resolveGridSubject(base, clean);
  if (matched) return matched;

  const parts = base.split(/\s*(?:[-–:|]|(?=\())\s*/).filter(Boolean);
  const head = parts[0] ?? "";
  const restHasSubj = parts.slice(1).some((p) => {
    const r = p.replace(/[()]/g, "").trim();
    return Boolean(SUBJECT_CODE_MAP[normKey(r)]) || /^[a-zæøå]{5,}$/i.test(r);
  });
  const tokens = normLow(base)
    .split(/[\s/,&]+/)
    .map((t) => t.replace(/\.+$/g, ""))
    .filter(Boolean);
  if (tokens.length > 0 && tokens.every(isHardDrop))
    return { kind: "drop", subject: clean };

  const headResolved = resolveSimpleToken(head, clean);
  if (headResolved && !restHasSubj && headResolved.kind !== "subject")
    return headResolved;
  if (head.toLowerCase() === "uvs" && !restHasSubj)
    return { kind: "aux_fallback", subject: clean };
  return { kind: "raw", base, parts };
}
export { normKey };
