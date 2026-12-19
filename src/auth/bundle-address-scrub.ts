const STREET_SUFFIXES =
  "vej|vejen|gade|gaden|toft|toften|vænge|vænget|allé|alle|alléen|alleen|park|parken|bakke|bakken|plads|pladsen|torv|torvet|stræde|strædet|sti|stien|vang|vangen|løkke|løkken|mark|marken|have|haven|gård|gården|boulevard|boulevarden|brygge|bryggen|lunden|engen|kær|kæret|ager|holmen";

const STANDALONE_CAP_SUFFIXES =
  "Vej|Vejen|Gade|Gaden|Allé|Alle|Alléen|Alleen|Park|Parken|Plads|Pladsen|Torv|Torvet|Stræde|Strædet|Boulevard|Boulevarden|Brygge|Bryggen|Holmen";

const SEPARATOR_CPR_RE =
  /(?<!\d)((?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])\d{2})[ \t\u00a0–—-]\d{4}(?!\d)/g;

const DAYS_IN_MONTH = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Validates DDMMYY calendar bounds (allowing Feb 29 for leap-year birthdates). */
export function isValidCprDatePrefix(ddmmyy: string): boolean {
  if (!/^\d{6}$/.test(ddmmyy)) return false;
  const day = Number(ddmmyy.slice(0, 2));
  const month = Number(ddmmyy.slice(2, 4));
  const maxDay = DAYS_IN_MONTH[month] ?? 0;
  return month >= 1 && month <= 12 && day >= 1 && day <= maxDay;
}

/** Returns true for consecutive academic year ranges (2025-2026) and valid ISO/Danish dates so they are not masked as phones. */
export function isNonPhoneDateOrYearRange(match: string): boolean {
  const m = match.trim();
  const yr = /^((?:19|20)\d{2})\s*[-–—]\s*((?:19|20)\d{2})$/.exec(m);
  if (yr && Number(yr[2]) === Number(yr[1]) + 1) return true;
  if (/^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/.test(m)) {
    return true;
  }
  if (
    /^(?:0[1-9]|[12]\d|3[01])[-.](?:0[1-9]|1[0-2])[-.](?:19|20)\d{2}$/.test(m)
  ) {
    return true;
  }
  if (/^(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/.test(m)) {
    const [y, mo, d] = [
      Number(m.slice(0, 4)),
      Number(m.slice(4, 6)),
      Number(m.slice(6, 8)),
    ];
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return (
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === mo - 1 &&
      dt.getUTCDate() === d
    );
  }
  return false;
}

/** Scrubs Danish CPR numbers separated by space, NBSP, hyphen, en-dash, or em-dash with valid DDMMYY bounds. */
export function scrubDanishCprWithSeparators(text: string): string {
  if (!text) return text;
  return text.replace(SEPARATOR_CPR_RE, (full, prefix: string) =>
    isValidCprDatePrefix(prefix) ? "[cpr]" : full,
  );
}

const NON_STREET_LEAD =
  "I|På|Ved|Fra|Til|Hos|Af|Om|Med|Efter|Under|Over|Mellem|Mod|For|Ad|Alle|Vi|De|Jeg|Du|Han|Hun|Den|Det|Der|Her|Husk|Adresse|Sted|Mødested|Lokation|Barn|Person|Klasse|Uge|Skole|Mandag|Tirsdag|Onsdag|Torsdag|Fredag|Lørdag|Søndag|Januar|Februar|Marts|April|Maj|Juni|Juli|August|September|Oktober|November|December";

const LEAD_WORD = `(?:(?!(?:${NON_STREET_LEAD})(?![\\p{L}\\d]))(?:(?:[A-ZÆØÅ]\\.[ \\t]*)+[A-ZÆØÅ][\\p{L}'.-]*[\\p{Ll}.][ \\t]+|[A-ZÆØÅ][\\p{L}'.-]*[\\p{Ll}.][ \\t]+))`;

const ORDINAL_NON_UNIT_WORDS =
  "(?:[Jj]anuar|[Ff]ebruar|[Mm]arts|[Aa]pril|[Mm]aj|[Jj]uni|[Jj]uli|[Aa]ugust|[Ss]eptember|[Oo]ktober|[Nn]ovember|[Dd]ecember|[Kk]lasse|[Kk][Ll]\\.?|[Uu]ge)(?![\\p{L}\\d])";

const FLOOR_OR_UNIT = `(?:[ \\t]*,?[ \\t]*(?:[Ss][Tt]\\.(?:[ \\t]*(?:[Tt][Vv]|[Tt][Hh]|[Mm][Ff]))?|\\d+\\.(?:[ \\t]*(?:[Tt][Vv]|[Tt][Hh]|[Mm][Ff]|[Ss][Aa][Ll]\\.?))?(?![\\p{L}\\d])(?![ \\t]*${ORDINAL_NON_UNIT_WORDS})))?`;

const HOUSE_NO = `[ \\t]+\\d+[a-zA-Z]?(?:-\\d+[a-zA-Z]?)?(?!(?:[ \\t]*[-–][ \\t]*\\d+)?\\.[ \\t]*${ORDINAL_NON_UNIT_WORDS})${FLOOR_OR_UNIT}(?![\\p{L}\\d])`;

const DANISH_STREET_RE = new RegExp(
  `(?<![\\p{L}\\d])(?:(?:${LEAD_WORD}){0,2}[A-ZÆØÅ][\\p{L}-]*(?:${STREET_SUFFIXES})|(?:${LEAD_WORD}){1,2}(?:${STANDALONE_CAP_SUFFIXES}))${HOUSE_NO}`,
  "gu",
);

const POSTAL_CITY_RE =
  /(?<!\d)(?:DK-)?([1-9]\d{3})[ \t]+((?:(?:Kgs|St|Gl)\.[ \t]+)?[A-ZÆØÅ][a-zæøåA-ZÆØÅ'-]+)(?:[ \t]+(NV|SV|SØ|NØ|[A-ZÆØÅ](?![\p{L}\d])|[A-ZÆØÅ][a-zæøå'-]+))?(?![\p{L}\d])/gu;

const NON_CITY_ALWAYS = new Set(
  "tak|kr|kroner|børn|elever|person|barn|timer|minutter|meter|gram|stk|kl".split(
    "|",
  ),
);

const YEAR_CALENDAR_SCHOOL_WORDS = new Set([
  ...NON_CITY_ALWAYS,
  ..."mandag|tirsdag|onsdag|torsdag|fredag|lørdag|søndag|januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december|klasse|klasser|aula|uge|uger|sfo|skole|skolen|skoleår|skoleåret|børnehave|børnehaveklasse|vuggestue|fritidshjem|ferie|vinterferie|påske|påskeferie|pinse|sommer|sommerferie|efterår|efterårsferie|juleferie|jul|julefest|juleklip|nytår|forår|termin|halvår|indskrivning|tilmelding|fravær|plan|årsplan|skema|budget|takster|møde|trivsel|forældre|lærere|pædagoger|husk".split(
    "|",
  ),
]);

const TRAILING_NON_CITY_SECOND_WORDS = new Set([
  ...YEAR_CALENDAR_SCHOOL_WORDS,
  ..."vi|de|jeg|du|og|eller|med|fra|til|på|i|af|medbring|aflever|betal|ingen|aflys".split(
    "|",
  ),
]);

/** Redacts Danish CPR (spaced/dashed), street addresses + house numbers, and 4-digit postal code + city pairs. */
export function scrubDanishAddressesAndPostalCodes(text: string): string {
  if (!text) return text;
  const withoutCpr = scrubDanishCprWithSeparators(text);
  const withoutStreets = withoutCpr.replace(DANISH_STREET_RE, "[adresse]");
  return withoutStreets.replace(
    POSTAL_CITY_RE,
    (full, codeStr: string, firstWord: string, secondWord?: string) => {
      const code = Number(codeStr);
      const firstRoot =
        firstWord
          .split(/[ \t]+/)
          .pop()
          ?.toLowerCase() ?? "";
      const firstHead = firstRoot.split("-")[0] ?? firstRoot;
      if (NON_CITY_ALWAYS.has(firstRoot) || NON_CITY_ALWAYS.has(firstHead)) {
        return full;
      }
      if (
        code >= 2020 &&
        code <= 2039 &&
        (YEAR_CALENDAR_SCHOOL_WORDS.has(firstRoot) ||
          YEAR_CALENDAR_SCHOOL_WORDS.has(firstHead))
      ) {
        return full;
      }
      if (
        secondWord &&
        TRAILING_NON_CITY_SECOND_WORDS.has(secondWord.toLowerCase())
      ) {
        return `[postnr by] ${secondWord}`;
      }
      return "[postnr by]";
    },
  );
}
