import type { TimetableLesson } from "skole-parser";
import { useEffect, useRef, useState } from "preact/hooks";
import {
  toCopenhagenDateIso,
  toCopenhagenTime,
} from "../aula/aula-text-utils.ts";
import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import type { PresenceScope } from "../aula/daycare-mode.ts";
import type { AulaFocusRequest } from "../aula/source-message-lookup.ts";
import type {
  AulaAttachment,
  AulaPostItem,
  AulaThreadItem,
  ClassmateBirthday,
  MeetingItem,
} from "../types.ts";
import {
  ClassmateBirthdaysCard,
  DaycareMeetingsAndBirthdaysSection,
  formatBirthdayDateBadge,
  resolveSkemaWarningChildren,
} from "./AulaBirthdaysAndScheduleHelpers.tsx";
import { InboxPostCard, InboxThreadCard } from "./AulaInboxCards.tsx";
import {
  buildSkemaWeekView,
  type SkemaViewOptions,
} from "./AulaScheduleSection.tsx";
import { AulaSkemaCard } from "./AulaSkemaCard.tsx";
import { BellOffIcon, CheckIcon } from "./Icons.tsx";
import { SkoleHjemMeetingsCard } from "./SkoleHjemMeetingsCard.tsx";

export { DaycareMeetingsAndBirthdaysSection, formatBirthdayDateBadge };

type ScheduleProps = SkemaViewOptions & {
  lessons: TimetableLesson[];
  meetings: MeetingItem[];
  birthdays: ClassmateBirthday[];
  matchesChild: (name?: string) => boolean;
  todayIso?: string;
  nowTime?: string;
  presenceScope?: PresenceScope;
};

const CARD_CLS =
  "paper-card rounded-[20px] border border-hairline bg-card p-3.5";

export function ScheduleMeetingsSection(p: ScheduleProps) {
  const { lessons, meetings, birthdays, matchesChild: mc } = p;
  const today =
    p.todayIso ?? toCopenhagenDateIso(new Date().toISOString()) ?? "2026-11-26";
  const now =
    p.nowTime ?? toCopenhagenTime(new Date().toISOString()) ?? "12:00";
  const byC = <T extends { childName?: string }>(xs?: T[]) =>
    xs?.filter((x) => !x.childName || mc(x.childName));
  const model = buildSkemaWeekView(
    lessons.filter((l) => mc(l.child)),
    today,
    now,
    {
      presence: p.presence?.filter((x) => mc(x.childName)),
      offDays: p.offDays?.filter((d) => !d.child || mc(d.child)),
      ugeplaner: byC(p.ugeplaner),
      actions: p.actions?.filter((a) => !a.child || mc(a.child)),
      threads: byC(p.threads),
      posts: byC(p.posts),
      childFilter: mc,
      childOrder: p.childOrder,
    },
  );
  const warningChildren = resolveSkemaWarningChildren({
    model,
    ugeplaner: byC(p.ugeplaner),
    threads: byC(p.threads),
    posts: byC(p.posts),
    actions: p.actions?.filter((a) => !a.child || mc(a.child)),
    matchesChild: mc,
  });
  const visM = meetings.filter((m) => mc(m.childName));
  const visB = birthdays.filter((b) => mc(b.childName));
  const cards = [
    <SkoleHjemMeetingsCard key="meetings" meetings={visM} />,
    <AulaSkemaCard
      key="skema"
      model={model}
      warningChildren={warningChildren}
    />,
  ];

  return (
    <section class="space-y-3">
      {visM.some((m) => !m.booked) ? cards : [cards[1], cards[0]]}
      <ClassmateBirthdaysCard
        birthdays={visB}
        presenceScope={p.presenceScope}
      />
    </section>
  );
}

interface SilentInboxProps {
  threads: AulaThreadItem[];
  posts: AulaPostItem[];
  seenKeys: string[];
  selectedChild: string;
  focusRequest?: AulaFocusRequest | null;
  onMarkSeen: (keys: string[]) => void;
  onClearSeen?: () => void;
  onScanAttachment: (att: AulaAttachment, child?: string) => Promise<void>;
  onOpenUrl: (url: string) => void;
  onReportThread?: (th: AulaThreadItem) => void;
  onReportPost?: (post: AulaPostItem) => void;
}

export function SilentInboxSection(p: SilentInboxProps) {
  const { threads, posts, seenKeys, selectedChild, focusRequest: fr } = p;
  const [onlyActionable, setOnlyActionable] = useState(!fr?.includeAllInInbox);
  const [showSeen, setShowSeen] = useState(false);
  const [showShared, setShowShared] = useState(
    Boolean(fr?.includeSharedInInbox),
  );
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [dismissedSeq, setDismissedSeq] = useState<number | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() =>
    fr?.focusKey ? { [fr.focusKey]: true } : {},
  );
  const itemRefs = useRef<Record<string, HTMLElement | null>>({});
  const activeFocusKey =
    fr?.subTab === "indbakke" && dismissedSeq !== fr.seq ? fr.focusKey : null;

  useEffect(() => {
    if (fr?.subTab !== "indbakke") return;
    setDismissedSeq(null);
    if (fr.includeAllInInbox) setOnlyActionable(false);
    if (fr.includeSharedInInbox) setShowShared(true);
    setExpanded((prev) =>
      prev[fr.focusKey] ? prev : { ...prev, [fr.focusKey]: true },
    );
  }, [fr?.seq]);

  useEffect(() => {
    itemRefs.current[activeFocusKey ?? ""]?.scrollIntoView?.({
      behavior: "smooth",
      block: "center",
    });
  }, [fr?.seq, activeFocusKey]);

  const seenSet = new Set(seenKeys);
  const matchesScope = (childName?: string) =>
    doesChildFilterMatch(childName, selectedChild, showShared);
  const isOpen = (k: string, x: { actionable: boolean }) =>
    !onlyActionable || ((showSeen || !seenSet.has(k)) && x.actionable);
  const vis = <T extends { childName?: string; actionable: boolean }>(
    list: T[],
    keyOf: (item: T) => string,
  ) =>
    list.filter((x) => {
      const k = keyOf(x);
      return (
        k === activeFocusKey || (matchesScope(x.childName) && isOpen(k, x))
      );
    });
  const visibleThreads = vis(threads, (t) => `th:${t.threadId}`);
  const visiblePosts = vis(posts, (post) => `post:${post.postId}`);
  const scopedThreads = threads.filter((t) => matchesScope(t.childName));
  const scopedPosts = posts.filter((post) => matchesScope(post.childName));
  const scopedTotal = scopedThreads.length + scopedPosts.length;
  const seenInScope =
    scopedThreads.filter((t) => seenSet.has(`th:${t.threadId}`)).length +
    scopedPosts.filter((post) => seenSet.has(`post:${post.postId}`)).length;
  const unassignedCount =
    selectedChild === "ALL"
      ? 0
      : threads.filter(
          (t) =>
            !t.childName &&
            (!onlyActionable ||
              (!seenSet.has(`th:${t.threadId}`) && t.actionable)),
        ).length +
        posts.filter(
          (x) =>
            !x.childName &&
            (!onlyActionable ||
              (!seenSet.has(`post:${x.postId}`) && x.actionable)),
        ).length;

  const cardProps = <T,>(key: string, onRep?: (item: T) => void, item?: T) => ({
    focused: key === activeFocusKey,
    expanded: Boolean(expanded[key]),
    isSeen: seenSet.has(key),
    highlightQuery: key === activeFocusKey ? fr?.highlightQuery : undefined,
    scanningId,
    setCardRef: (el: HTMLElement | null) => {
      itemRefs.current[key] = el;
    },
    onToggleExpand: () => setExpanded((p2) => ({ ...p2, [key]: !p2[key] })),
    onMarkSeen: () => {
      if (key === activeFocusKey && fr) setDismissedSeq(fr.seq);
      p.onMarkSeen([key]);
    },
    onReport: onRep && item ? () => onRep(item) : undefined,
    onScanAtt: (att: AulaAttachment, c?: string) => {
      setScanningId(att.id);
      void p.onScanAttachment(att, c).finally(() => setScanningId(null));
    },
  });
  const allVisKeys = [
    ...visibleThreads.map((t) => `th:${t.threadId}`),
    ...visiblePosts.map((post) => `post:${post.postId}`),
  ];
  const unseenVisKeys = allVisKeys.filter((k) => !seenSet.has(k));

  return (
    <section class="space-y-3">
      <div class="flex flex-wrap items-center justify-between gap-2 rounded-[20px] border border-pine-border bg-pine-soft px-3.5 py-2.5 text-xs text-pine-soft-ink">
        <span class="inline-flex min-w-0 items-center gap-2">
          <BellOffIcon class="h-4 w-4 shrink-0 text-pine dark:text-ok" />
          <span>Åbnes privat - Aula markerer ikke beskeden som læst</span>
        </span>
        {unseenVisKeys.length > 0 && (
          <button
            type="button"
            onClick={() => p.onMarkSeen(unseenVisKeys)}
            class="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-xl bg-pine px-3 py-1 text-[11px] font-semibold text-pine-ink"
          >
            <span>Markér alle som set</span>
            <CheckIcon class="h-3.5 w-3.5 shrink-0" />
          </button>
        )}
      </div>

      <div class="flex flex-wrap gap-1.5">
        {[true, false].map((val) => (
          <button
            key={val ? "act" : "all"}
            type="button"
            onClick={() => setOnlyActionable(val)}
            class={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              onlyActionable === val
                ? "bg-ink text-canvas"
                : "border border-hairline bg-card text-ink-muted"
            }`}
          >
            {val ? "Kun med handling" : `Vis alle (${scopedTotal})`}
          </button>
        ))}
        {onlyActionable && seenInScope > 0 && (
          <button
            type="button"
            aria-pressed={showSeen}
            onClick={() => setShowSeen((v) => !v)}
            class={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              showSeen
                ? "bg-pine text-pine-ink"
                : "border border-hairline bg-card text-ink-muted"
            }`}
          >
            Inkl. læste ({seenInScope})
          </button>
        )}
        {selectedChild !== "ALL" && unassignedCount > 0 && (
          <button
            type="button"
            onClick={() => setShowShared((v) => !v)}
            class={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
              showShared
                ? "bg-ochre text-brand-ink"
                : "border border-ochre-border bg-ochre-tint text-ochre-ink"
            }`}
          >
            Inkl. fælles ({unassignedCount})
          </button>
        )}
      </div>

      {visibleThreads.map((th) => (
        <InboxThreadCard
          key={th.threadId}
          th={th}
          {...cardProps(`th:${th.threadId}`, p.onReportThread, th)}
        />
      ))}
      {visiblePosts.map((post) => (
        <InboxPostCard
          key={post.postId}
          post={post}
          {...cardProps(`post:${post.postId}`, p.onReportPost, post)}
          onOpenUrl={p.onOpenUrl}
        />
      ))}

      {allVisKeys.length === 0 && (
        <div class={`${CARD_CLS} space-y-2.5 text-xs text-ink-muted`}>
          <p>
            {onlyActionable
              ? "Ingen ulæste eller handlingsrelevante beskeder lige nu."
              : "Ingen beskeder eller opslag at vise."}
          </p>
          <div class="flex flex-wrap gap-2">
            {onlyActionable && scopedTotal > 0 && (
              <button
                type="button"
                onClick={() => setOnlyActionable(false)}
                class="rounded-[13px] bg-pine px-3.5 py-1.5 text-xs font-semibold text-pine-ink"
              >
                Vis alle ({scopedTotal})
              </button>
            )}
            {onlyActionable && seenInScope > 0 && (
              <button
                type="button"
                onClick={() => setShowSeen(true)}
                class="rounded-[13px] border border-hairline bg-tinted px-3.5 py-1.5 text-xs font-semibold text-ink"
              >
                Vis {seenInScope} markeret som set
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
