import {
  type ExtractedAction,
  isThemeWeekText,
  parseIsoParts,
} from "skole-parser";
import type { KombiWarning } from "../aula/aula-kombi-skema.ts";
import type { PresenceScope } from "../aula/daycare-mode.ts";
import type {
  AulaPostItem,
  AulaThreadItem,
  ClassmateBirthday,
  MeetingItem,
  UgeplanDocument,
} from "../types.ts";
import type { SkemaWeekView } from "./AulaScheduleSection.tsx";
import { CakeIcon } from "./Icons.tsx";
import { SkoleHjemMeetingsCard } from "./SkoleHjemMeetingsCard.tsx";

const CARD_CLS =
  "paper-card rounded-[20px] border border-hairline bg-card p-3.5";
const DA_WEEKDAYS = ["Søn", "Man", "Tir", "Ons", "Tor", "Fre", "Lør"] as const;

/** Formats a birthday badge as `Tir 1/12 · i morgen` (falls back to raw string on invalid ISO). */
export function formatBirthdayDateBadge(
  nextDateIso: string,
  daysUntil: number,
): string {
  const pt = parseIsoParts(nextDateIso);
  const d = pt
    ? `${DA_WEEKDAYS[new Date(Date.UTC(pt.year, pt.month - 1, pt.day)).getUTCDay()] ?? ""} ${pt.day}/${pt.month}`.trim()
    : nextDateIso;
  const rel =
    daysUntil <= 0
      ? "i dag"
      : daysUntil === 1
        ? "i morgen"
        : `om ${daysUntil} d.`;
  return `${d} · ${rel}`;
}

/** Sorts upcoming birthdays and renders the stue/klasse birthdays card. */
export function ClassmateBirthdaysCard({
  birthdays,
  presenceScope,
}: {
  birthdays: ClassmateBirthday[];
  presenceScope?: PresenceScope;
}) {
  const visB = birthdays
    .slice()
    .sort(
      (a, b) =>
        a.daysUntil - b.daysUntil ||
        a.nextDateIso.localeCompare(b.nextDateIso) ||
        a.name.localeCompare(b.name),
    );
  const dcB = (b: ClassmateBirthday) =>
    b.turningAge !== null && b.turningAge <= 5;
  const isDc =
    presenceScope === "daycare" || (visB.length > 0 && visB.every(dcB));
  const isMix = !isDc && (presenceScope === "mixed" || visB.some(dcB));
  const bHdr = isDc
    ? "Fødselsdage på stuen"
    : isMix
      ? "Fødselsdage"
      : "Klassekammeraters fødselsdage";
  const bEmp = `Ingen ${isDc ? "fødselsdage på stuen" : isMix ? "fødselsdage" : "klassefødselsdage"} inden for 28 dage.`;

  return (
    <div class={CARD_CLS}>
      <div class="flex items-center justify-between gap-2">
        <h3 class="flex items-center gap-2 font-display text-base font-semibold tracking-[-0.012em] text-ink">
          <CakeIcon class="h-[18px] w-[18px] shrink-0 text-ochre" />
          <span>{bHdr}</span>
        </h3>
        <span class="tnum text-[11px] font-semibold text-ink-subtle">
          4 uger
        </span>
      </div>
      {visB.length === 0 ? (
        <p class="mt-2 text-xs text-ink-muted">{bEmp}</p>
      ) : (
        <ul class="mt-2.5 space-y-1.5 text-xs">
          {visB.map((b) => (
            <li
              key={`${b.childName}-${b.profileId}`}
              class="tnum flex flex-wrap items-center justify-between gap-1.5 rounded-xl bg-tinted px-3 py-2"
            >
              <span class="min-w-0 font-semibold text-ink">
                {b.name} ({b.childName})
                {b.turningAge ? ` · ${b.turningAge} år` : ""}
              </span>
              <span class="tnum shrink-0 rounded-full bg-ochre-tint px-2 py-0.5 text-[11px] font-semibold text-ochre-ink">
                {formatBirthdayDateBadge(b.nextDateIso, b.daysUntil)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Renders daycare birthdays (and meetings when present) inside Komme & Gå. */
export function DaycareMeetingsAndBirthdaysSection({
  meetings,
  birthdays,
  matchesChild,
}: {
  meetings: MeetingItem[];
  birthdays: ClassmateBirthday[];
  matchesChild: (name?: string) => boolean;
}) {
  const visM = meetings.filter((m) => matchesChild(m.childName));
  const visB = birthdays.filter((b) => matchesChild(b.childName));
  return (
    <div class="space-y-3">
      {visM.length > 0 && <SkoleHjemMeetingsCard meetings={visM} />}
      <ClassmateBirthdaysCard birthdays={visB} presenceScope="daycare" />
    </div>
  );
}

/** Resolves child names for Kombi-skema warnings across ugeplaner, messages, and actions. */
export function resolveSkemaWarningChildren(params: {
  model: SkemaWeekView;
  ugeplaner?: UgeplanDocument[];
  threads?: AulaThreadItem[];
  posts?: AulaPostItem[];
  actions?: ExtractedAction[];
  matchesChild: (name?: string) => boolean;
}): Partial<Record<KombiWarning["kind"], string[]>> {
  const { model, matchesChild: mc } = params;
  const out: Record<KombiWarning["kind"], Set<string>> = {
    theme_week: new Set(),
    silent_pe: new Set(),
    doc_exception: new Set(),
  };
  const add = (kind: KombiWarning["kind"], child?: string) => {
    const c = child?.trim();
    if (c && mc(c)) out[kind].add(c);
  };
  for (const wk of [model.thisWeek, model.nextWeek]) {
    for (const d of wk.days) {
      for (const item of [...d.banners, ...d.lessons]) {
        if (item.overrideReason === "Temauge — fast skema afviger")
          add("theme_week", item.child);
        if (item.overrideReason === "Ingen idræt i ugeplanen")
          add("silent_pe", item.child);
        if (item.overrideReason === "Udgår · se årgangsplan / dokument")
          add("doc_exception", item.child);
      }
    }
  }
  for (const u of params.ugeplaner ?? []) {
    const txt = `${u.plainText}\n${u.sections.map((s) => `${s.heading} ${s.body}`).join("\n")}`;
    if (isThemeWeekText(txt)) add("theme_week", u.childName);
    if (
      /(?:udgår|aflyst|erstattes|ændr)/i.test(txt) &&
      /(?:årgangsplan|årsplan|bilag|pdf|dokument)/i.test(txt)
    ) {
      add("doc_exception", u.childName);
    }
  }
  for (const m of [...(params.threads ?? []), ...(params.posts ?? [])]) {
    const txt =
      "subject" in m
        ? `${m.subject}\n${m.bodyText}`
        : `${m.title}\n${m.bodyText}`;
    if (isThemeWeekText(txt)) add("theme_week", m.childName);
    if (
      /(?:udgår|aflyst|erstattes|ændr)/i.test(txt) &&
      /(?:årgangsplan|årsplan|bilag|pdf|dokument)/i.test(txt)
    ) {
      add("doc_exception", m.childName);
    }
  }
  for (const a of params.actions ?? []) {
    const txt = `${a.title} ${a.quote}`;
    if (isThemeWeekText(txt)) add("theme_week", a.child);
    if (/ingen idræt i ugeplanen/i.test(a.title)) add("silent_pe", a.child);
  }
  return {
    theme_week: [...out.theme_week],
    silent_pe: [...out.silent_pe],
    doc_exception: [...out.doc_exception],
  };
}
