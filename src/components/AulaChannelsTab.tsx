import {
  type ExtractedAction,
  resolveDefaultPlanWeek,
  type TimetableLesson,
} from "skole-parser";
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { doesChildFilterMatch } from "../aula/child-attribution.ts";
import { resolvePresenceScope } from "../aula/daycare-mode.ts";
import {
  type LocalSearchHit,
  searchLocalAulaState,
} from "../aula/local-search.ts";
import type {
  AulaFocusRequest,
  SourceMessageView,
} from "../aula/source-message-lookup.ts";
import type {
  AulaAttachment,
  AulaChild,
  AulaPostItem,
  AulaThreadItem,
  ChildPresence,
  ClassmateBirthday,
  MeetingItem,
  SfoHistoryMap,
  UgeplanDocument,
} from "../types.ts";
import {
  ScheduleMeetingsSection,
  SilentInboxSection,
} from "./AulaInboxAndSchedule.tsx";
import {
  AulaLocalSearchBar,
  resolveHitSourceAndFocus,
} from "./AulaLocalSearchBar.tsx";
import { FlagIcon } from "./Icons.tsx";
import { SfoWeekCard } from "./SfoWeekCard.tsx";
import { HighlightedText } from "./SourceHighlightedBody.tsx";

export type AulaSubTabId = "ugeplaner" | "indbakke" | "sfo" | "skema";

interface AulaChannelsTabProps {
  todayIso: string;
  childrenList: AulaChild[];
  presence: ChildPresence[];
  sfoHistory?: SfoHistoryMap;
  ugeplaner: UgeplanDocument[];
  threads: AulaThreadItem[];
  posts: AulaPostItem[];
  lessons: TimetableLesson[];
  meetings: MeetingItem[];
  birthdays: ClassmateBirthday[];
  actions?: ExtractedAction[];
  attachmentTextCache?: Record<string, string>;
  actionSourceMap?: Record<string, string>;
  seenKeys: string[];
  selectedChild: string;
  activeSubTab?: AulaSubTabId;
  focusRequest?: AulaFocusRequest | null;
  onChangeSubTab?: (tab: AulaSubTabId) => void;
  onOpenSource?: (
    hit: LocalSearchHit,
    source?: SourceMessageView | null,
  ) => void;
  onMarkSeen: (keys: string[]) => void;
  onClearSeen?: () => void;
  onScanAttachment: (att: AulaAttachment, child?: string) => Promise<void>;
  onOpenUrl: (url: string) => void;
  onReportUgeplan?: (doc: UgeplanDocument) => void;
  onReportThread?: (th: AulaThreadItem) => void;
  onReportPost?: (post: AulaPostItem) => void;
}

export function AulaChannelsTab(p: AulaChannelsTabProps) {
  const { ugeplaner, threads, posts, selectedChild, activeSubTab } = p;
  const focusRequest = p.focusRequest;
  const [searchQuery, setSearchQuery] = useState("");
  const [manualSubTab, setManualSubTab] = useState<AulaSubTabId | null>(null);
  const [externalUgeplanSet, setExternalUgeplanSet] = useState(false);
  const [searchFocus, setSearchFocus] = useState<AulaFocusRequest | null>(null);
  const searchFocusSeqRef = useRef(0);
  const prevActiveSubTabRef = useRef(activeSubTab);

  useEffect(() => {
    const prev = prevActiveSubTabRef.current;
    prevActiveSubTabRef.current = activeSubTab;
    if (!activeSubTab || activeSubTab === prev) return;
    if (activeSubTab !== manualSubTab) setManualSubTab(null);
    setExternalUgeplanSet(
      Boolean(prev && prev !== "ugeplaner" && activeSubTab === "ugeplaner"),
    );
  }, [activeSubTab]);

  useEffect(() => {
    if (focusRequest?.seq) {
      setManualSubTab(null);
      setSearchFocus(null);
      setExternalUgeplanSet(false);
    }
  }, [focusRequest?.seq]);

  const matchesChild = (name?: string) =>
    doesChildFilterMatch(name, selectedChild, false);
  const hasFilteredDaycareContent = [p.presence, posts, threads].some((xs) =>
    xs.some((x) => matchesChild(x.childName)),
  );
  const presenceScope = resolvePresenceScope({
    selectedChild,
    childrenList: p.childrenList,
    lessons: p.lessons,
    ugeplaner,
    presence: p.presence,
    hasFilteredPostsOrThreads: hasFilteredDaycareContent,
  });
  const isDaycareOnly = presenceScope === "daycare";
  const presenceLabel = presenceScope === "school" ? "SFO" : "Komme & Gå";

  const effectiveFocus = searchFocus ?? focusRequest ?? null;
  const subTab: AulaSubTabId =
    manualSubTab ??
    effectiveFocus?.subTab ??
    (activeSubTab && (activeSubTab !== "ugeplaner" || externalUgeplanSet)
      ? activeSubTab
      : isDaycareOnly
        ? "indbakke"
        : (activeSubTab ?? "ugeplaner"));

  const setSubTab = (next: AulaSubTabId) => {
    setManualSubTab(next);
    setSearchFocus((prev) => (prev?.subTab === next ? prev : null));
    p.onChangeSubTab?.(next);
  };

  const [planWeek, setPlanWeek] = useState<"denne_uge" | "naeste_uge">(() =>
    focusRequest?.subTab === "ugeplaner" && focusRequest.weekKey
      ? focusRequest.weekKey
      : resolveDefaultPlanWeek(new Date().getDay()),
  );
  const ugeRefs = useRef<Record<string, HTMLElement | null>>({});
  const activeUgeFocusKey =
    effectiveFocus?.subTab === "ugeplaner" ? effectiveFocus.focusKey : null;

  useEffect(() => {
    if (effectiveFocus?.subTab === "ugeplaner" && effectiveFocus.weekKey)
      setPlanWeek(effectiveFocus.weekKey);
  }, [effectiveFocus?.seq]);

  useEffect(() => {
    if (activeUgeFocusKey && subTab === "ugeplaner") {
      ugeRefs.current[activeUgeFocusKey]?.scrollIntoView?.({
        behavior: "smooth",
        block: "center",
      });
    }
  }, [effectiveFocus?.seq, activeUgeFocusKey, planWeek, subTab]);

  const searchState = useMemo(
    () => ({ ...p, children: p.childrenList }),
    [
      p.actions,
      threads,
      posts,
      ugeplaner,
      p.attachmentTextCache,
      p.actionSourceMap,
      p.childrenList,
    ],
  );
  const searchHits = useMemo(
    () => searchLocalAulaState(searchState, searchQuery, selectedChild),
    [searchState, searchQuery, selectedChild],
  );

  function handleSelectSearchHit(hit: LocalSearchHit) {
    searchFocusSeqRef.current += 1;
    const { src, focus } = resolveHitSourceAndFocus(
      searchState,
      hit,
      selectedChild,
      searchFocusSeqRef.current,
    );
    if (p.onOpenSource && ((hit.sourceKind && hit.sourceId) || src)) {
      p.onOpenSource(hit, src);
      return;
    }
    if (!focus) return;
    if (focus.subTab === "ugeplaner" && focus.weekKey)
      setPlanWeek(focus.weekKey);
    setSearchFocus(focus);
    setManualSubTab(focus.subTab);
    p.onChangeSubTab?.(focus.subTab);
    setSearchQuery("");
  }

  const otherWeek = planWeek === "denne_uge" ? "naeste_uge" : "denne_uge";
  const visiblePlans = ugeplaner.filter(
    (u) => u.weekKey === planWeek && matchesChild(u.childName),
  );
  const otherWeekCount = ugeplaner.filter(
    (u) => u.weekKey === otherWeek && matchesChild(u.childName),
  ).length;

  const hideSchool =
    isDaycareOnly && subTab !== "ugeplaner" && subTab !== "skema";
  const allTabs: ReadonlyArray<readonly [AulaSubTabId, string]> = [
    ["ugeplaner", "Ugeplaner"],
    ["indbakke", "Indbakke"],
    ["sfo", presenceLabel],
    ["skema", "Skema"],
  ];
  const subTabs = hideSchool ? allTabs.slice(1, 3) : allTabs;

  return (
    <div class="space-y-3.5">
      <AulaLocalSearchBar
        query={searchQuery}
        hits={searchHits}
        onChangeQuery={setSearchQuery}
        onSelectHit={handleSelectSearchHit}
        selectedChild={selectedChild}
      />

      <div
        class={`grid ${hideSchool ? "grid-cols-2" : "grid-cols-4"} gap-1 rounded-[14px] border border-hairline bg-tinted p-1`}
      >
        {subTabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            class={`flex min-h-[34px] items-center justify-center rounded-[10px] px-1.5 py-1.5 text-center text-[11.5px] font-semibold leading-tight transition min-[380px]:min-h-[36px] min-[380px]:px-2 min-[380px]:text-xs ${
              subTab === id
                ? "bg-card text-ink shadow-xs"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === "ugeplaner" && (
        <section class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <div class="flex gap-1.5">
              {(["denne_uge", "naeste_uge"] as const).map((wk) => (
                <button
                  key={wk}
                  type="button"
                  onClick={() => setPlanWeek(wk)}
                  class={`rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                    planWeek === wk
                      ? "bg-ink text-canvas"
                      : "border border-hairline bg-card text-ink-muted"
                  }`}
                >
                  {wk === "denne_uge" ? "Denne uge" : "Næste uge"}
                </button>
              ))}
            </div>
            <span class="tnum text-[11px] font-semibold text-ink-subtle">
              {visiblePlans.length} ugeplan
              {visiblePlans.length === 1 ? "" : "er"}
            </span>
          </div>

          {visiblePlans.length === 0 ? (
            <div class="paper-card space-y-2.5 rounded-[20px] border border-hairline bg-card p-4 text-xs text-ink-muted">
              <p>Ingen ugeplan fundet for denne periode endnu.</p>
              {otherWeekCount > 0 && (
                <button
                  type="button"
                  onClick={() => setPlanWeek(otherWeek)}
                  class="rounded-[13px] bg-pine px-3.5 py-2 text-xs font-semibold text-pine-ink"
                >
                  {otherWeek === "naeste_uge"
                    ? `Se ${otherWeekCount} ugeplan${otherWeekCount === 1 ? "" : "er"} for næste uge`
                    : `Se ${otherWeekCount} ugeplan${otherWeekCount === 1 ? "" : "er"} for denne uge`}
                </button>
              )}
            </div>
          ) : (
            visiblePlans.map((doc) => {
              const ugeKey = `uge:${doc.id}`;
              const focused = ugeKey === activeUgeFocusKey;
              const hq = focused ? effectiveFocus?.highlightQuery : undefined;
              return (
                <article
                  key={doc.id}
                  ref={(el) => {
                    ugeRefs.current[ugeKey] = el;
                  }}
                  data-focus-key={ugeKey}
                  class={`paper-card rounded-[20px] border bg-card p-4 transition ${
                    focused
                      ? "border-pine ring-2 ring-pine/20 dark:border-ok dark:ring-ok/25"
                      : "border-hairline"
                  }`}
                >
                  <div class="flex items-center justify-between gap-2">
                    <h3 class="tnum font-display text-base font-semibold tracking-[-0.012em] text-ink">
                      {doc.childName} · {doc.isoWeek}
                    </h3>
                    <div class="flex shrink-0 items-center gap-1.5">
                      {p.onReportUgeplan && (
                        <button
                          type="button"
                          onClick={() => p.onReportUgeplan?.(doc)}
                          class="inline-flex items-center gap-1 rounded-lg border border-clay-border bg-clay-tint px-2 py-0.5 text-[10px] font-semibold text-clay-ink"
                        >
                          <FlagIcon class="h-3 w-3 shrink-0" />
                          <span>Rapportér</span>
                        </button>
                      )}
                      <span class="rounded-md border border-hairline bg-tinted px-2 py-0.5 text-[10px] font-semibold text-ink-muted">
                        {doc.provider}
                      </span>
                    </div>
                  </div>
                  <div class="mt-2.5 space-y-2">
                    {doc.sections.map((sec, idx) => (
                      <div
                        key={`${doc.id}-${idx}`}
                        class="rounded-xl bg-tinted p-3 text-xs"
                      >
                        {sec.heading && (
                          <p class="font-semibold text-ink">{sec.heading}</p>
                        )}
                        <p class="mt-1 whitespace-pre-line leading-relaxed text-ink-muted">
                          {hq ? (
                            <HighlightedText text={sec.body} focusQuote={hq} />
                          ) : (
                            sec.body
                          )}
                        </p>
                      </div>
                    ))}
                  </div>
                </article>
              );
            })
          )}
        </section>
      )}

      {subTab === "indbakke" && (
        <SilentInboxSection
          threads={threads}
          posts={posts}
          seenKeys={p.seenKeys}
          selectedChild={selectedChild}
          focusRequest={effectiveFocus}
          onMarkSeen={p.onMarkSeen}
          onClearSeen={p.onClearSeen}
          onScanAttachment={p.onScanAttachment}
          onOpenUrl={p.onOpenUrl}
          onReportThread={p.onReportThread}
          onReportPost={p.onReportPost}
        />
      )}

      {subTab === "sfo" && (
        <SfoWeekCard
          todayIso={p.todayIso}
          childrenList={p.childrenList}
          presence={p.presence}
          sfoHistory={p.sfoHistory}
          selectedChild={selectedChild}
          lessons={p.lessons}
          ugeplaner={ugeplaner}
          hasScopePostsOrThreads={hasFilteredDaycareContent}
        />
      )}

      {subTab === "skema" && (
        <ScheduleMeetingsSection
          lessons={p.lessons}
          meetings={p.meetings}
          birthdays={p.birthdays}
          matchesChild={matchesChild}
          presence={p.presence}
          ugeplaner={ugeplaner}
          threads={threads}
          posts={posts}
          actions={p.actions}
          todayIso={p.todayIso}
          childOrder={p.childrenList.map((c) => c.firstName)}
          presenceScope={presenceScope}
        />
      )}
    </div>
  );
}
