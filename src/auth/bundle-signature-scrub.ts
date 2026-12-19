const NON_PERSON_GREETING_WORDS = new Set(
  "ukendt|kontoret|lærer|klasselærer|skole/sfo|skolen|madbod|mor|far|mor/far|forældre|person|alle|os|jer|vi|jeg|du|de|den|det|der|her|nu|ja|nej|tak|hej|god|kære|personalet|lærerne|pædagogerne|team|teamet|klasseteamet|årgangsteamet|lærerteamet|klassen|klasse|børn|barn|børnene|børnehave|børnehaven|vuggestue|vuggestuen|fritidshjemmet|forældrerådet|bestyrelsen|ledelsen|skoleleder|sfo|klubben|indskolingen|mellemtrinnet|udskolingen|ugeplan|ugebrev|generelt|husk|mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december|dansk|matematik|engelsk|idræt|musik|billedkunst|kristendom|historie|svømning|udeskole|børnehaveklasse|børnehaveklassen|pædagog|støtte".split(
    "|",
  ),
);

const GENERIC_KARE_WORDS = new Set([
  ...NON_PERSON_GREETING_WORDS,
  ..."elever|eleverne|forældrene|familie|familier|familierne|venner|vennerne|bedsteforældre|bedsteforældrene|gæster|gæsterne|kolleger|medlemmer|deltagere|kommende|indskoling|mellemtrin|udskoling|jul|og|samt|i|fra|på|til".split(
    "|",
  ),
]);

const APPOSITIVE_NON_PERSON_WORDS = new Set([
  ...GENERIC_KARE_WORDS,
  ..."nyt|besked|beskeder|brev|breve|billeder|fotos|information|info|tilbud|referat|indkaldelse|opdatering|påmindelse|opslag|kalender|skema|bog|bøger|mad|frugt|tøj|ting|tur|udflugt|møde|samtale|program|juleklip|juleferie|sommerferie|efterårsferie|vinterferie|påskeferie|ferie|afgang|hjemkomst|velkommen|årgang|hold|gruppe|grupper|navn|navne|dato|tid|sted|skole|skolefrivillig|musiklærer|faglærer|støttelærer|støttepædagog|vikar|klassens|skolens|vores|deres|hendes|hans|en|et|med|ved|hos|af|om|efter|før|under|over|men|når|hvis|så|som".split(
    "|",
  ),
]);

const NAME_PARTICLE_WORDS = new Set("af|von|van|de|la|al|el".split("|"));
const ALREADY_ANON_RE = /^(?:Person\s+\d+|Barn\s+[A-Z]|\[[A-Z_0-9]+\])$/i;
const ANON_PREFIX_TAIL_RE = /^(Person\s+\d+|Barn\s+[A-Z])[ \t]+(.+)$/u;
const TRAILING_SURNAME_AFTER_ANON_RE =
  /(?<![\p{L}\d])(Person\s+\d+|Barn\s+[A-Z])((?:[ \t]+(?:(?:af|von|van|de|la|al|el)[ \t]+)?\p{Lu}[\p{Ll}'’-]+(?:-\p{Lu}[\p{Ll}'’-]+)?){1,3})(?![\p{L}\d])/gu;
const ROLE_SIGNATURE_RE =
  /(?<![\p{L}\d])(vikar|klasselærere?|lærere?|pædagoger?|deltagere|til\s+stede|fremmødte|fraværende|afbud|referent|ordstyrer|formand|næstformand|kasserer|suppleant(?:er)?|forældrerepræsentant(?:er)?|medarbejderrepræsentant(?:er)?|bestyrelsesmedlem(?:mer)?|kontaktforældr?e?)\s*:\s*([^\r\n·()[\]]+)/giu;
const GREETING_SIGNATURE_RE =
  /(^|[\n.!?,;–—·]\s*)((?:med\s+venlig(?:e)?|venlig(?:e)?|kærlig(?:e)?|mange|bedste)\s+hils(?:en|ner)(?:\s+fra)?|hils(?:en|ner)(?:\s+fra)?|kh\.?|mvh\.?|bh\.?)([ \t,:]+|[ \t,:]*\r?\n[ \t]*)((?:[^\r\n.!?;·()[\]]|\[[A-Z_0-9]+\]|\b\p{Lu}\.)+)([ \t]*\([^)\r\n]{1,60}\))?/giu;
const KARE_GREETING_RE = /(?<![\p{L}\d])(kære)([ \t]+)([^\r\n.!?;:()[\]]+)/giu;
const RSVP_CONTACT_RE =
  /\b(til|hos|kontakt|skriv\s+til|sms\s+til)(\s+)([A-ZÆØÅa-zæøå'’-]{1,22}\.?(?:[ \t]+[A-ZÆØÅa-zæøå'’-]{2,22})?)(\s+på\s+(?:(?:tlf\.?|mobil\.?|telefon\.?)\s+)?(?:\[tlf\]|(?:\+?45[\s-]?)?(?:\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}|\d{3}[\s.-]\d{5}|\d{3}[\s.-]\d{2}[\s.-]\d{3})))/giu;
const NAME_SEP_RE = /(\s*(?:,|&|\bog\b|\bsamt\b|\/)\s*)/iu;
const NAME_ATOM =
  "(?:Person\\s+\\d+|Barn\\s+[A-Z]|\\[[A-Z_0-9]+\\]|\\p{Lu}\\.|\\p{Lu}[\\p{L}'’-]+)";
const NAME_SPAN_PATTERN = `${NAME_ATOM}(?:(?:\\s*(?:,|\\/)\\s*|\\s+(?:&|\\bog\\b|\\bsamt\\b)\\s+|\\s+)(?:(?:af|von|van|de|la|al|el)\\s+)?${NAME_ATOM})*`;
const RELATION_WORDS =
  "mor|far|forælder|forældre|bonusmor|bonusfar|stedmor|stedfar|bedstemor|bedstefar|mormor|morfar|farmor|farfar|værge";
const PAREN_REL_POSS_RE = new RegExp(
  `^(\\s*\\(\\s*)(${NAME_SPAN_PATTERN})([ \\t]+(?:${RELATION_WORDS})(?:[ \\t]+[^)]*)?\\s*\\))$`,
  "iu",
);
const PAREN_REL_TIL_RE = new RegExp(
  `^(\\s*\\(\\s*(?:${RELATION_WORDS})[ \\t]+til[ \\t]+)(${NAME_SPAN_PATTERN})([^)]*\\s*\\))$`,
  "iu",
);
const ANON_BRACKET_TAIL_RE = /^(.+?)[ \t]+(\[[A-Z_0-9]+\])$/u;
const CAP_NAME_SPAN_RE = new RegExp(`^(${NAME_SPAN_PATTERN})(.*)$`, "u");
const APPOSITIVE_ROLE_PATTERN =
  "(?:(?:klasse|fag|musik|støtte|børnehaveklasse)?lærere?|(?:støtte|klasse)?pædagog(?:er)?|skolefrivillig\\w*|vikar(?:er)?)";
const APPOSITIVE_ROLE_HEAD_RE = new RegExp(
  `(?<![\\p{L}\\d])(${APPOSITIVE_ROLE_PATTERN})([ \\t]*,[ \\t]*)([^\\r\\n.!?;:()[\\]]+)`,
  "giu",
);
const APPOSITIVE_NAME_ROLE_RE = new RegExp(
  `(^|[\\r\\n.!?;:()\\[\\]]\\s*|\\s+)(${NAME_SPAN_PATTERN})([ \\t]*,[ \\t]*(?:(?:[vV]ores|[kK]lassens|[sS]kolens|[dD]en|[eE]n|[nN]ye?|[fF]aste)[ \\t]+){0,3}(?:(?:[kK]lasse|[fF]ag|[mM]usik|[sS]tøtte|[bB]ørnehaveklasse)?[lL]ærere?|(?:[sS]tøtte|[kK]lasse)?[pP]ædagog(?:er)?|[sS]kolefrivillig\\w*|[vV]ikar(?:er)?)(?![\\p{L}\\d]))`,
  "gu",
);
const APPOSITIVE_ORG_RE = new RegExp(
  `(^|[\\r\\n.!?;:()\\[\\]]\\s*|\\s+)(${NAME_SPAN_PATTERN})((?:,[ \\t]*(?:[sS]om|[dD]er)[ \\t]+[kK]ommer|[ \\t]+(?:(?:[sS]om|[dD]er)[ \\t]+)?[kK]ommer)?[ \\t]+[fF]ra[ \\t]+\\p{Lu}[\\p{L}\\d.'’-]+)`,
  "gu",
);

function isPlausiblePersonName(
  raw: string,
  ignoreWords = NON_PERSON_GREETING_WORDS,
): boolean {
  const clean = raw
    .trim()
    .replace(/[.,:;!?]+$/, "")
    .trim();
  if (clean.length < 2 || /\d/.test(clean) || ALREADY_ANON_RE.test(clean)) {
    return false;
  }
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0 || words.length > 5) return false;
  let hasNamedWord = false;
  for (const w of words) {
    const low = w.toLowerCase();
    if (NAME_PARTICLE_WORDS.has(low)) continue;
    if (!/^\p{Lu}/u.test(w)) return false;
    if (words.length === 1 && ignoreWords.has(low)) return false;
    if (!ignoreWords.has(low)) hasNamedWord = true;
  }
  return hasNamedWord && !words.every((w) => ignoreWords.has(w.toLowerCase()));
}

function splitNameClauseAndSuffix(rawClause: string): {
  nameSpan: string;
  suffix: string;
} {
  const dashSplit = /\s+[-–—]\s+/.exec(rawClause);
  const head =
    dashSplit !== null ? rawClause.slice(0, dashSplit.index) : rawClause;
  const dashRest = dashSplit !== null ? rawClause.slice(dashSplit.index) : "";
  const capPrefix = CAP_NAME_SPAN_RE.exec(head);
  if (!capPrefix?.[1]) return { nameSpan: "", suffix: rawClause };
  return { nameSpan: capPrefix[1], suffix: `${capPrefix[2] ?? ""}${dashRest}` };
}

function splitLeadingStopwords(
  span: string,
  ignoreWords: Set<string>,
): { prefix: string; core: string } {
  let rest = span;
  let prefix = "";
  while (rest) {
    const m = /^(\S+)(\s+)(.+)$/u.exec(rest);
    if (!m?.[1] || !m[2] || !m[3]) break;
    const low = m[1].toLowerCase().replace(/[.,:;!?]+$/, "");
    if (!ignoreWords.has(low)) break;
    prefix += `${m[1]}${m[2]}`;
    rest = m[3];
  }
  const coreLow = rest
    .trim()
    .toLowerCase()
    .replace(/[.,:;!?]+$/, "");
  if (!rest.trim() || ignoreWords.has(coreLow))
    return { prefix: span, core: "" };
  return { prefix, core: rest };
}

function collectNameSpanParts(
  nameSpan: string,
  names: string[],
  ignoreWords = NON_PERSON_GREETING_WORDS,
): void {
  const parts = nameSpan.split(NAME_SEP_RE);
  for (let i = 0; i < parts.length; i += 2) {
    const trimmed = (parts[i] ?? "").trim();
    if (trimmed && isPlausiblePersonName(trimmed, ignoreWords)) {
      names.push(trimmed);
    }
  }
}

/** Collects person names appearing after Vikar/Lærer labels, Danish greetings, or appositive adult/teacher prose. */
export function collectInlineSignatureNames(
  raw: string | null | undefined,
  includeGreetings = true,
): string[] {
  if (!raw) return [];
  const names: string[] = [];
  const regexes = includeGreetings
    ? [ROLE_SIGNATURE_RE, GREETING_SIGNATURE_RE]
    : [ROLE_SIGNATURE_RE];
  for (const re of regexes) {
    re.lastIndex = 0;
    for (const m of raw.matchAll(re)) {
      const candidate = re === ROLE_SIGNATURE_RE ? m[2] : m[4];
      if (!candidate) continue;
      const { nameSpan } = splitNameClauseAndSuffix(candidate);
      if (nameSpan) collectNameSpanParts(nameSpan, names);
      const paren = re === GREETING_SIGNATURE_RE ? m[5] : undefined;
      const possRel = paren ? PAREN_REL_POSS_RE.exec(paren) : null;
      const tilRel = !possRel && paren ? PAREN_REL_TIL_RE.exec(paren) : null;
      const relSpan = possRel?.[2] ?? tilRel?.[2];
      if (relSpan) {
        const cleanedSpan = possRel
          ? relSpan.replace(
              /(['’]s|s)(?=\s*(?:,|&|\bog\b|\bsamt\b|\/|$))/giu,
              "",
            )
          : relSpan;
        collectNameSpanParts(cleanedSpan, names);
      }
    }
  }
  APPOSITIVE_ROLE_HEAD_RE.lastIndex = 0;
  for (
    let m = APPOSITIVE_ROLE_HEAD_RE.exec(raw);
    m;
    m = APPOSITIVE_ROLE_HEAD_RE.exec(raw)
  ) {
    const leadLen = (m[1]?.length ?? 0) + (m[2]?.length ?? 0);
    const { nameSpan } = splitNameClauseAndSuffix(m[3] ?? "");
    if (!nameSpan) {
      APPOSITIVE_ROLE_HEAD_RE.lastIndex = m.index + leadLen;
      continue;
    }
    collectNameSpanParts(nameSpan, names, APPOSITIVE_NON_PERSON_WORDS);
    APPOSITIVE_ROLE_HEAD_RE.lastIndex = m.index + leadLen + nameSpan.length;
  }
  for (const re of [APPOSITIVE_NAME_ROLE_RE, APPOSITIVE_ORG_RE]) {
    re.lastIndex = 0;
    for (const m of raw.matchAll(re)) {
      const { core } = splitLeadingStopwords(
        m[2] ?? "",
        APPOSITIVE_NON_PERSON_WORDS,
      );
      if (core) collectNameSpanParts(core, names, APPOSITIVE_NON_PERSON_WORDS);
    }
  }
  return names;
}

function replaceNameSpan(
  nameSpan: string,
  resolvePerson: (raw: string) => string,
  ignoreWords = NON_PERSON_GREETING_WORDS,
): string {
  return nameSpan
    .split(NAME_SEP_RE)
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      const trimmed = part.trim();
      const anonTail = ANON_PREFIX_TAIL_RE.exec(trimmed);
      if (
        anonTail?.[1] &&
        anonTail[2] &&
        isPlausiblePersonName(anonTail[2], ignoreWords)
      ) {
        return part.replace(trimmed, anonTail[1]);
      }
      const bracketTail = ANON_BRACKET_TAIL_RE.exec(trimmed);
      if (
        bracketTail?.[1] &&
        bracketTail[2] &&
        isPlausiblePersonName(bracketTail[1], ignoreWords)
      ) {
        return part.replace(
          trimmed,
          `${resolvePerson(bracketTail[1])} ${bracketTail[2]}`,
        );
      }
      if (!isPlausiblePersonName(trimmed, ignoreWords)) return part;
      return part.replace(trimmed, resolvePerson(trimmed));
    })
    .join("");
}

function isKareTargetName(raw: string): boolean {
  const clean = raw
    .trim()
    .replace(/[.,:;!?]+$/, "")
    .trim();
  if (!clean || ALREADY_ANON_RE.test(clean)) return false;
  if (/^[A-ZÆØÅ]{2,3}$/u.test(clean)) {
    return !GENERIC_KARE_WORDS.has(clean.toLowerCase());
  }
  return isPlausiblePersonName(clean, GENERIC_KARE_WORDS);
}

function replaceKareSpan(nameSpan: string): string {
  return nameSpan
    .split(NAME_SEP_RE)
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      const trimmed = part.trim();
      if (!isKareTargetName(trimmed)) return part;
      return part.replace(trimmed, "[Person]");
    })
    .join("");
}

function scrubRoleAppositives(
  text: string,
  resolvePerson: (raw: string) => string,
): string {
  let out = "";
  let cursor = 0;
  APPOSITIVE_ROLE_HEAD_RE.lastIndex = 0;
  for (
    let m = APPOSITIVE_ROLE_HEAD_RE.exec(text);
    m;
    m = APPOSITIVE_ROLE_HEAD_RE.exec(text)
  ) {
    const role = m[1] ?? "";
    const sep = m[2] ?? "";
    const bodyStart = m.index + role.length + sep.length;
    const { nameSpan } = splitNameClauseAndSuffix(m[3] ?? "");
    if (!nameSpan) {
      APPOSITIVE_ROLE_HEAD_RE.lastIndex = bodyStart;
      continue;
    }
    const replaced = replaceNameSpan(
      nameSpan,
      resolvePerson,
      APPOSITIVE_NON_PERSON_WORDS,
    );
    if (replaced !== nameSpan) {
      out += text.slice(cursor, bodyStart) + replaced;
      cursor = bodyStart + nameSpan.length;
    }
    APPOSITIVE_ROLE_HEAD_RE.lastIndex = bodyStart + nameSpan.length;
  }
  return out + text.slice(cursor);
}

function scrubParenRelation(
  paren: string | undefined,
  resolvePerson: (raw: string) => string,
): string {
  if (!paren) return "";
  const resolvePossessive = (raw: string): string => {
    const clean = raw.trim();
    const m = /^(.+?)(['’]s|s)$/u.exec(clean);
    if (m?.[1] && m[2] && m[1].length >= 2) {
      return `${resolvePerson(m[1])}${m[2]}`;
    }
    return resolvePerson(clean);
  };
  for (const re of [PAREN_REL_POSS_RE, PAREN_REL_TIL_RE]) {
    const m = re.exec(paren);
    if (m?.[1] && m[2] && m[3]) {
      const resolver =
        re === PAREN_REL_POSS_RE ? resolvePossessive : resolvePerson;
      return `${m[1]}${replaceNameSpan(m[2], resolver)}${m[3]}`;
    }
  }
  return paren;
}

/** Scrubs inline Vikar:/Lærer: labels, appositive teacher/helper names, Kære greetings, and Danish sign-offs in prose. */
export function scrubInlineSignatures(
  text: string,
  resolvePerson: (raw: string) => string,
): string {
  let out = text.replace(
    ROLE_SIGNATURE_RE,
    (full, role: string, rawBody: string) => {
      const { nameSpan, suffix } = splitNameClauseAndSuffix(rawBody);
      if (!nameSpan) return full;
      const replaced = replaceNameSpan(nameSpan, resolvePerson);
      return replaced === nameSpan ? full : `${role}: ${replaced}${suffix}`;
    },
  );
  out = scrubRoleAppositives(out, resolvePerson);
  for (const re of [APPOSITIVE_NAME_ROLE_RE, APPOSITIVE_ORG_RE]) {
    out = out.replace(
      re,
      (full, lead: string, rawSpan: string, tail: string) => {
        const { prefix, core } = splitLeadingStopwords(
          rawSpan,
          APPOSITIVE_NON_PERSON_WORDS,
        );
        if (!core) return full;
        const replaced = replaceNameSpan(
          core,
          resolvePerson,
          APPOSITIVE_NON_PERSON_WORDS,
        );
        return replaced === core ? full : `${lead}${prefix}${replaced}${tail}`;
      },
    );
  }
  return out
    .replace(
      GREETING_SIGNATURE_RE,
      (
        full,
        lead: string,
        greeting: string,
        sep: string,
        rawBody: string,
        paren?: string,
      ) => {
        const { nameSpan, suffix } = splitNameClauseAndSuffix(rawBody);
        const scrubbedParen = scrubParenRelation(paren, resolvePerson);
        const parenChanged = scrubbedParen !== (paren ?? "");
        const replaced = nameSpan
          ? replaceNameSpan(nameSpan, resolvePerson)
          : rawBody;
        if (!parenChanged && replaced === nameSpan) return full;
        return `${lead}${greeting}${sep}${nameSpan ? `${replaced}${suffix}` : rawBody}${scrubbedParen}`;
      },
    )
    .replace(
      KARE_GREETING_RE,
      (full, greeting: string, sep: string, rawBody: string) => {
        const { nameSpan, suffix } = splitNameClauseAndSuffix(rawBody);
        if (!nameSpan) return full;
        const replaced = replaceKareSpan(nameSpan);
        return replaced === nameSpan
          ? full
          : `${greeting}${sep}${replaced}${suffix}`;
      },
    )
    .replace(
      RSVP_CONTACT_RE,
      (full, lead: string, ws: string, name: string, tail: string) =>
        isPlausiblePersonName(name) ? `${lead}${ws}[Person]${tail}` : full,
    )
    .replace(
      TRAILING_SURNAME_AFTER_ANON_RE,
      (full, anonTok: string, tail: string) =>
        isPlausiblePersonName(tail.trim()) ? anonTok : full,
    );
}
