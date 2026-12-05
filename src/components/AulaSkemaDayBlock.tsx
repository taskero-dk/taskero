import type {
  SkemaChildSpan,
  SkemaDayGroup,
  SkemaParsedLesson,
} from "./AulaScheduleSection.tsx";

const C = {
  focus: "text-ink",
  span: "tnum rounded-full border border-hairline bg-tinted px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted",
  row: "flex flex-col gap-0.5 rounded-xl px-3 py-2",
  ban: "flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 rounded-xl border border-ochre-border bg-ochre-tint px-3 py-1.5 text-xs",
  tag: "mr-1.5 rounded bg-card/80 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-ochre-ink",
  ovr: "text-pine dark:text-ok italic",
  af: "inline-flex items-center rounded-full bg-clay-tint px-2 py-0.5 text-[10px] font-semibold text-clay-ink",
  vk: "inline-flex max-w-full items-center rounded-full bg-ochre-tint px-2 py-0.5 text-[10px] font-semibold text-ochre-ink",
  meta: "tnum shrink-0 text-[11px] text-ochre-ink",
  sub: "space-y-1.5 rounded-xl border p-2.5",
  pill: "inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold",
  sSpan: "tnum rounded-full px-2 py-0.5 text-[10px] font-semibold",
};

const ACCENTS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "border-brand-border bg-tinted/60",
    "bg-brand-tint text-brand-tint-ink",
    "border border-hairline bg-card text-ink",
  ],
  [
    "border-pine-border bg-pine-soft/45",
    "bg-pine-soft text-pine-soft-ink",
    "border border-pine-border bg-card/85 text-pine-soft-ink",
  ],
  [
    "border-clay-border bg-clay-tint/45",
    "bg-clay-tint text-clay-ink",
    "border border-clay-border bg-card/85 text-clay-ink",
  ],
  [
    "border-ochre-border bg-ochre-tint/45",
    "bg-ochre-tint text-ochre-ink",
    "border border-ochre-border bg-card/85 text-ochre-ink",
  ],
];
const FB_ACC: readonly [string, string, string] = [
  "border-hairline bg-tinted/70",
  "bg-tinted text-ink",
  "border border-hairline bg-card text-ink-muted",
];

/** Maps canonical child names (lowercased) to their deterministic index. */
export function buildChildOrderIndex(order?: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of order ?? []) {
    const k = r.trim().toLowerCase();
    if (k && !m.has(k)) m.set(k, m.size);
  }
  return m;
}

const isFbKey = (k: string) => !k || k === "skema" || k === "__fallback__";

/** Deterministic child comparator using `idx`, falling back to Danish localeCompare. */
export function compareChildNames(
  a: string,
  b: string,
  idx: Map<string, number>,
): number {
  const [ka, kb] = [a.trim().toLowerCase(), b.trim().toLowerCase()];
  if (isFbKey(ka) !== isFbKey(kb)) return isFbKey(ka) ? 1 : -1;
  const [ia, ib] = [idx.get(ka), idx.get(kb)];
  if (ia !== undefined && ib !== undefined) return ia - ib;
  if (ia !== undefined || ib !== undefined) return ia !== undefined ? -1 : 1;
  return a.localeCompare(b, "da");
}

type ChildGrp = {
  key: string;
  label: string;
  isFb: boolean;
  span?: SkemaChildSpan;
  banners: SkemaParsedLesson[];
  lessons: SkemaParsedLesson[];
};

function buildChildGroups(
  d: SkemaDayGroup,
  idx: Map<string, number>,
): ChildGrp[] {
  const map = new Map<string, ChildGrp>();
  const get = (raw?: string): ChildGrp => {
    const t = raw?.trim() ?? "";
    const k = t ? t.toLowerCase() : "__fallback__";
    const cur = map.get(k) ?? {
      key: k,
      label: t || "Fælles",
      isFb: !t,
      banners: [],
      lessons: [],
    };
    map.set(k, cur);
    return cur;
  };
  for (const b of d.banners) get(b.child).banners.push(b);
  for (const l of d.lessons) get(l.child).lessons.push(l);
  for (const sp of d.childSpans) {
    const g = get(
      sp.child === "Skema" && !idx.has("skema") ? undefined : sp.child,
    );
    if (!g.span || sp.child.trim().toLowerCase() === g.key) g.span = sp;
  }
  return [...map.values()].sort((a, b) =>
    a.isFb !== b.isFb
      ? a.isFb
        ? 1
        : -1
      : compareChildNames(a.label, b.label, idx),
  );
}

function DayBanners({ banners }: { banners: SkemaParsedLesson[] }) {
  if (!banners.length) return null;
  const meta = (b: SkemaParsedLesson) =>
    [b.isAllDay ? "Heldags" : b.timeLabel, b.locationLabel]
      .filter(Boolean)
      .join(" · ");
  return (
    <div class="space-y-1">
      {banners.map((b, i) => (
        <div key={`b-${i}-${b.subject}`} class={C.ban}>
          <span
            class={`min-w-0 font-semibold ${b.overriddenByUgeplan ? C.ovr : "text-ochre-ink"}`}
          >
            <span class={C.tag}>Hele dagen</span>
            {b.displaySubject ?? b.subject}
          </span>
          {meta(b) && <span class={C.meta}>{meta(b)}</span>}
          {b.overrideReason && (
            <span class="w-full text-[11px] font-medium text-ink-muted">
              {b.overrideReason}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

const BG_MULTI = "bg-card/90";
const BG_FLAT = "bg-tinted";
const spanText = (sp: SkemaChildSpan) =>
  sp.extraLabel ? `${sp.label} · ${sp.extraLabel}` : sp.label;

function DayLessons({
  lessons,
  multi,
}: {
  lessons: SkemaParsedLesson[];
  multi?: boolean;
}) {
  if (!lessons.length) return null;
  const cls = (l: SkemaParsedLesson) =>
    l.isCancelled
      ? "text-ink-subtle line-through"
      : l.overriddenByUgeplan
        ? C.ovr
        : "text-ink";
  const txt = (l: SkemaParsedLesson) =>
    [l.timeLabel, l.displaySubject ?? l.subject, l.locationLabel]
      .filter(Boolean)
      .join(" · ");
  return (
    <ul class="space-y-1 text-xs">
      {lessons.map((l, i) => (
        <li
          key={`l-${i}-${l.subject}`}
          class={`${C.row} ${multi ? BG_MULTI : BG_FLAT}`}
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class={`tnum min-w-0 font-semibold ${cls(l)}`}>{txt(l)}</span>
            <span class="flex shrink-0 flex-wrap items-center gap-1">
              {l.isCancelled && <span class={C.af}>Aflyst</span>}
              {l.isVikar && !l.isCancelled && (
                <span class={C.vk}>{l.vikarText?.trim() || "Vikar"}</span>
              )}
            </span>
          </div>
          {l.overrideReason && (
            <span class="text-[11px] font-medium text-ink-muted">
              {l.overrideReason}
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

type DayProps = {
  day: SkemaDayGroup;
  multiChild: boolean;
  childOrder?: string[];
};

/** Renders one day in Ugeskema: per-child sub-cards in multi-child view, or compact flat list for single child. */
export function SkemaDayBlock({ day, multiChild, childOrder }: DayProps) {
  const hdrCls = day.isFocused ? C.focus : "text-ink";
  const idx = buildChildOrderIndex(childOrder);
  const groups = multiChild ? buildChildGroups(day, idx) : [];
  return (
    <div data-skema-day={day.date} class="space-y-1.5">
      <div class="flex flex-wrap items-center justify-between gap-1.5">
        <span
          class={`tnum inline-flex items-center gap-1.5 font-display text-base font-semibold tracking-[-0.012em] ${hdrCls}`}
        >
          <span>{day.dayLabel}</span>
          {day.focusTag && (
            <span class="rounded-full bg-brand-tint px-2 py-0.5 font-sans text-[10.5px] font-semibold tracking-normal text-brand-tint-ink">
              {day.focusTag}
            </span>
          )}
        </span>
        {!multiChild && (
          <div class="flex flex-wrap gap-1">
            {day.childSpans.map((sp) => (
              <span key={sp.child} class={C.span}>
                {spanText(sp)}
              </span>
            ))}
          </div>
        )}
      </div>
      {multiChild ? (
        <div class="space-y-2">
          {groups.map((g, i) => {
            const [cC, pC, sC] = g.isFb
              ? FB_ACC
              : (ACCENTS[(idx.get(g.key) ?? i) % ACCENTS.length] ?? FB_ACC);
            const isDaycareBox =
              g.banners.length === 0 &&
              g.lessons.length === 0 &&
              Boolean(g.span);
            return (
              <section
                key={g.key}
                data-skema-child={g.label}
                class={`${C.sub} ${cC}`}
              >
                <div class="flex flex-wrap items-center justify-between gap-1.5">
                  <span class={`${C.pill} ${pC}`}>{g.label}</span>
                  {g.span && (
                    <span class={`${C.sSpan} ${sC}`}>{spanText(g.span)}</span>
                  )}
                </div>
                {isDaycareBox && (
                  <p class="text-[11.5px] font-medium text-ink-muted">
                    Planlagt tid · Komme &amp; Gå
                  </p>
                )}
                <DayBanners banners={g.banners} />
                <DayLessons lessons={g.lessons} multi />
              </section>
            );
          })}
        </div>
      ) : (
        <>
          {day.banners.length === 0 &&
            day.lessons.length === 0 &&
            day.childSpans.length > 0 && (
              <p class="text-[11.5px] font-medium text-ink-muted">
                Planlagt tid · Komme &amp; Gå
              </p>
            )}
          <DayBanners banners={day.banners} />
          <DayLessons lessons={day.lessons} />
        </>
      )}
    </div>
  );
}
