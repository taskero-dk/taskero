import { parseIsoParts } from "skole-parser";
import { useState } from "preact/hooks";
import type { KombiWarning } from "../aula/aula-kombi-skema.ts";
import { toMinutes } from "../aula/aula-skema-normalizer.ts";
import type {
  SkemaChildSpan,
  SkemaParsedLesson,
  SkemaWeekBucket,
  SkemaWeekKey,
  SkemaWeekView,
} from "./AulaScheduleSection.tsx";
import {
  buildChildOrderIndex,
  compareChildNames,
  SkemaDayBlock,
} from "./AulaSkemaDayBlock.tsx";
import { BookOpenIcon } from "./Icons.tsx";

const WEEKDAYS = "Søndag,Mandag,Tirsdag,Onsdag,Torsdag,Fredag,Lørdag".split(
  ",",
);
const MONTHS = "jan,feb,mar,apr,maj,jun,jul,aug,sep,okt,nov,dec".split(",");
const SPECIAL_RE =
  /\b(?:fagdag|temadag|temauge|emneuge|emnedag|projekt[a-zæøå]*|udflugt[a-zæøå]*|ekskursion[a-zæøå]*|lejrskole[a-zæøå]*|juleklip[a-zæøå]*|motionsdag|skovtur[a-zæøå]*|tur|trivselsdag|[a-zæøå]*værksted|[a-zæøå]*teater[a-zæøå]*|[a-zæøå]*besøg|(?:skole|jule|sommer|klasse)?fest)\b/i;

const C = {
  card: "paper-card rounded-[20px] border border-hairline bg-card p-3.5",
  h3: "flex items-center gap-2 font-display text-base font-semibold tracking-[-0.012em] text-ink",
  dev: "rounded-md border border-clay-border bg-clay-tint px-2 py-0.5 text-[10px] font-semibold text-clay-ink",
  off: "border border-hairline bg-card text-ink-muted",
  noDay: "mt-3 space-y-2 rounded-xl bg-tinted p-3 text-xs text-ink-muted",
  warn: "rounded-xl border border-clay-border bg-clay-tint px-3 py-1.5 text-xs font-semibold text-clay-ink",
  cta: "rounded-[13px] bg-pine px-3.5 py-2 text-xs font-semibold text-pine-ink",
  mute: "mt-3 text-xs text-ink-muted",
};

export function formatDanishSkemaDay(dateIso: string): string {
  const p = parseIsoParts(dateIso);
  if (!p) return dateIso;
  const dow = new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay();
  return `${WEEKDAYS[dow] ?? ""} ${p.day}. ${MONTHS[p.month - 1] ?? ""}`;
}

export function splitDayBannerLessons(dayLessons: SkemaParsedLesson[]) {
  const active = dayLessons.filter((l) => !l.isCancelled);
  const banners: SkemaParsedLesson[] = [];
  const lessons: SkemaParsedLesson[] = [];
  for (const l of dayLessons) {
    const s = l.startTime ? toMinutes(l.startTime) : 0;
    const e = l.endTime ? toMinutes(l.endTime) : s;
    const dur =
      !l.isCancelled && l.startTime && l.endTime ? Math.max(0, e - s) : 0;
    const cross =
      dur > 60 &&
      SPECIAL_RE.test(l.subject) &&
      active.some(
        (o) =>
          o !== l &&
          (!l.child || !o.child || l.child === o.child) &&
          o.startTime &&
          o.endTime &&
          s < toMinutes(o.endTime) &&
          toMinutes(o.startTime) < e,
      );
    (l.isAllDay || dur >= 180 || cross ? banners : lessons).push(l);
  }
  return { banners, lessons };
}

export type SkemaPresMap = Map<
  string,
  { gaaSelv: string | null; preschoolSpan: string | null }
>;

export function computeDaySpans(
  items: SkemaParsedLesson[],
  isToday: boolean,
  pres: SkemaPresMap,
  childOrder?: string[],
): SkemaChildSpan[] {
  const idx = buildChildOrderIndex(childOrder);
  const spans = new Map<
    string,
    { child: string; min: string; max: string | null }
  >();
  for (const l of items) {
    if (l.isCancelled || l.isAllDay || !l.startTime) continue;
    const c = l.child ?? "Skema";
    const cur = spans.get(c);
    const end = l.endTime ?? l.startTime;
    if (!cur) spans.set(c, { child: c, min: l.startTime, max: l.endTime });
    else {
      if (toMinutes(l.startTime) < toMinutes(cur.min)) cur.min = l.startTime;
      if (!cur.max || toMinutes(end) > toMinutes(cur.max)) cur.max = end;
    }
  }
  const mk = (
    c: string,
    min: string,
    max: string | null,
    p?: { gaaSelv: string | null },
  ): SkemaChildSpan => ({
    child: c,
    startTime: min,
    endTime: max,
    label: max && max !== min ? `${min}–${max}` : min,
    ...(p?.gaaSelv ? { extraLabel: `Gå-selv ${p.gaaSelv}` } : {}),
  });
  const out = [...spans.values()].map((s) =>
    mk(
      s.child,
      s.min,
      s.max,
      isToday ? pres.get(s.child.toLowerCase()) : undefined,
    ),
  );
  if (isToday) {
    for (const [k, info] of pres.entries()) {
      if (
        !info.preschoolSpan ||
        [...spans.keys()].some((x) => x.toLowerCase() === k)
      )
        continue;
      const name =
        childOrder?.find((c) => c.trim().toLowerCase() === k) ??
        k.charAt(0).toUpperCase() + k.slice(1);
      const [st = "", en = null] = info.preschoolSpan.split("–");
      out.push(mk(name, st, en, info));
    }
  }
  return out.sort((a, b) => compareChildNames(a.child, b.child, idx));
}

/** Resolves a deterministic canonical child display list preserving `explicit` order first. */
export function resolveChildOrder(
  explicit: string[] | undefined,
  lessons: Array<{ child?: string }>,
  presKeys: Iterable<string>,
): string[] {
  const seen = new Map<string, string>();
  const add = (r?: string) => {
    const t = r?.trim();
    if (t && !seen.has(t.toLowerCase())) seen.set(t.toLowerCase(), t);
  };
  for (const c of explicit ?? []) add(c);
  for (const l of lessons) add(l.child);
  for (const k of presKeys) add(k.charAt(0).toUpperCase() + k.slice(1));
  const idx = buildChildOrderIndex(explicit);
  return [...seen.values()].sort((a, b) => compareChildNames(a, b, idx));
}

function formatWarningWithChild(
  w: KombiWarning,
  act: SkemaWeekBucket,
  childOrder?: string[],
  warningChildren?: Partial<Record<KombiWarning["kind"], string[]>>,
): string {
  const fromDays = [
    ...new Set(
      act.days
        .flatMap((d) => [...d.banners, ...d.lessons])
        .filter((l) => l.overrideReason === w.text && l.child?.trim())
        .map((l) => l.child?.trim() ?? ""),
    ),
  ].filter(Boolean);
  const fromProp = warningChildren?.[w.kind]?.filter(Boolean) ?? [];
  const names =
    fromDays.length > 0
      ? fromDays
      : fromProp.length > 0
        ? fromProp
        : childOrder?.length === 1 && childOrder[0] && childOrder[0] !== "Skema"
          ? [childOrder[0]]
          : [];
  if (names.length === 0) return w.text;
  const prefix = `${names.join(", ")}: `;
  return w.text.startsWith(prefix) ? w.text : `${prefix}${w.text}`;
}

/** Renders the two-week Ugeskema card with Kombi-skema warnings and per-day blocks. */
export function AulaSkemaCard({
  model,
  warningChildren,
}: {
  model: SkemaWeekView;
  warningChildren?: Partial<Record<KombiWarning["kind"], string[]>>;
}) {
  const [sel, setSel] = useState<SkemaWeekKey | null>(null);
  const wkKey = sel ?? model.defaultWeek;
  const act = wkKey === "denne_uge" ? model.thisWeek : model.nextWeek;
  const oth = wkKey === "denne_uge" ? model.nextWeek : model.thisWeek;
  const nDev = act.deviationCount;
  const emptyTxt =
    wkKey === "denne_uge"
      ? "Ingen resterende lektioner i denne uge."
      : "Ingen skemabrikker fundet for næste uge endnu.";
  const othTxt =
    oth.key === "naeste_uge"
      ? `Se næste uge (${oth.days.length} dage)`
      : `Se denne uge (${oth.days.length} dage)`;
  return (
    <div class={C.card}>
      <div class="flex items-center justify-between gap-2">
        <h3 class={C.h3}>
          <BookOpenIcon class="h-[18px] w-[18px] shrink-0 text-ink-muted" />
          <span>Ugeskema</span>
        </h3>
        <div class="flex items-center gap-1.5">
          {nDev > 0 && (
            <span class={C.dev}>
              {nDev} {nDev === 1 ? "afvigelse" : "afvigelser"} fra ugeplan
            </span>
          )}
          <span class="tnum text-[11px] font-semibold text-ink-subtle">
            Uge {act.weekNumber}
          </span>
        </div>
      </div>
      <div class="mt-2.5 flex gap-1.5">
        {(["denne_uge", "naeste_uge"] as const).map((wk) => (
          <button
            key={wk}
            type="button"
            aria-pressed={wkKey === wk}
            onClick={() => setSel(wk)}
            class={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${wkKey === wk ? "bg-ink text-canvas" : C.off}`}
          >
            {wk === "denne_uge" ? "Denne uge" : "Næste uge"}
          </button>
        ))}
      </div>
      {act.warnings.length > 0 && (
        <div class="mt-2.5 space-y-1">
          {act.warnings.map((w) => (
            <div key={w.kind} class={C.warn}>
              {formatWarningWithChild(
                w,
                act,
                model.childOrder,
                warningChildren,
              )}
            </div>
          ))}
        </div>
      )}
      {model.totalLessons === 0 ? (
        <p class={C.mute}>Ingen kommende skemabrikker fundet.</p>
      ) : act.days.length === 0 ? (
        <div class={C.noDay}>
          <p>{emptyTxt}</p>
          {oth.days.length > 0 && (
            <button type="button" onClick={() => setSel(oth.key)} class={C.cta}>
              {othTxt}
            </button>
          )}
        </div>
      ) : (
        <div class="mt-3 space-y-3">
          {act.days.map((d) => (
            <SkemaDayBlock
              key={d.date}
              day={d}
              multiChild={model.multiChild}
              childOrder={model.childOrder}
            />
          ))}
        </div>
      )}
    </div>
  );
}
