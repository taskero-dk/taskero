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
import { shouldHideSfoNavTab } from "../aula/udskoling-sfo.ts";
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
  DaycareMeetingsAndBirthdaysSection,
  ScheduleMeetingsSection,
  SilentInboxSection,
} from "./AulaInboxAndSchedule.tsx";
import {
  AulaLocalSearchBar,
  resolveHitSourceAndFocus,
} from "./AulaLocalSearchBar.tsx";
import { AulaUgeplanerSection } from "./AulaUgeplanerSection.tsx";
import { SfoWeekCard } from "./SfoWeekCard.tsx";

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
  forceShowSfoTab?: boolean;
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

function dayOfWeekFromIso(iso: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return new Date().getDay();
  return new Date(
    Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])),
  ).getUTCDay();
}

export function AulaChannelsTab(p: AulaChannelsTabProps) {
  const { ugeplaner, threads, posts, selectedChild, activeSubTab } = p;
  const focusRequest = p.focusRequest;
  const [searchQuery, setSearchQuery] = useState("");
  const [includeSharedInSearch, setIncludeSharedInSearch] = useState(false);
  const [manualSubTab, setManualSubTab] = useState<AulaSubTabId | null>(null);
  const [searchFocus, setSearchFocus] = useState<AulaFocusRequest | null>(null);
  const searchFocusSeqRef = useRef(0);
  const prevActiveSubTabRef = useRef(activeSubTab);

  useEffect(() => {
    const prev = prevActiveSubTabRef.current;
    prevActiveSubTabRef.current = activeSubTab;
    if (!activeSubTab || activeSubTab === prev) return;
    if (activeSubTab !== manualSubTab) setManualSubTab(null);
  }, [activeSubTab]);

  useEffect(() => {
    if (focusRequest?.seq) {
      setManualSubTab(null);
      setSearchFocus(null);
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
  const hideSfoForUdskoling =
    !isDaycareOnly &&
    shouldHideSfoNavTab({
      childrenList: p.childrenList,
      selectedChild,
      forceShowSfoTab: p.forceShowSfoTab,
    });
  const presenceLabel = presenceScope === "school" ? "SFO" : "Komme & Gå";

  const effectiveFocus = searchFocus ?? focusRequest ?? null;
  const rawSubTab: AulaSubTabId =
    manualSubTab ??
    effectiveFocus?.subTab ??
    activeSubTab ??
    (isDaycareOnly ? "indbakke" : "ugeplaner");
  const subTab: AulaSubTabId =
    isDaycareOnly && (rawSubTab === "ugeplaner" || rawSubTab === "skema")
      ? "indbakke"
      : hideSfoForUdskoling && rawSubTab === "sfo"
        ? "ugeplaner"
        : rawSubTab;

  useEffect(() => {
    if (isDaycareOnly) {
      if (manualSubTab === "ugeplaner" || manualSubTab === "skema") {
        setManualSubTab(null);
      }
      if (activeSubTab === "ugeplaner" || activeSubTab === "skema") {
        p.onChangeSubTab?.("indbakke");
      }
      return;
    }
    if (!hideSfoForUdskoling) return;
    if (manualSubTab === "sfo") setManualSubTab(null);
    if (activeSubTab === "sfo") p.onChangeSubTab?.("ugeplaner");
  }, [isDaycareOnly, hideSfoForUdskoling, manualSubTab, activeSubTab]);

  const setSubTab = (next: AulaSubTabId) => {
    setManualSubTab(next);
    setSearchFocus((prev) => (prev?.subTab === next ? prev : null));
    p.onChangeSubTab?.(next);
  };

  const [planWeek, setPlanWeek] = useState<"denne_uge" | "naeste_uge">(() =>
    focusRequest?.subTab === "ugeplaner" && focusRequest.weekKey
      ? focusRequest.weekKey
      : resolveDefaultPlanWeek(dayOfWeekFromIso(p.todayIso)),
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
    () =>
      searchLocalAulaState(
        searchState,
        searchQuery,
        selectedChild,
        20,
        includeSharedInSearch,
      ),
    [searchState, searchQuery, selectedChild, includeSharedInSearch],
  );

  function handleSelectSearchHit(hit: LocalSearchHit) {
    searchFocusSeqRef.current += 1;
    const { src, focus } = resolveHitSourceAndFocus(
      searchState,
      hit,
      selectedChild,
      searchFocusSeqRef.current,
      searchQuery,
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

  const hideSchool = isDaycareOnly;
  const allTabs: ReadonlyArray<readonly [AulaSubTabId, string]> = [
    ["ugeplaner", "Ugeplaner"],
    ["indbakke", "Indbakke"],
    ["sfo", presenceLabel],
    ["skema", "Skema"],
  ];
  const subTabs = hideSchool
    ? allTabs.slice(1, 3)
    : hideSfoForUdskoling
      ? allTabs.filter(([id]) => id !== "sfo")
      : allTabs;
  const tabGridCls =
    subTabs.length === 2
      ? "grid-cols-2"
      : subTabs.length === 3
        ? "grid-cols-3"
        : "grid-cols-4";

  return (
    <div class="space-y-3.5">
      <AulaLocalSearchBar
        query={searchQuery}
        hits={searchHits}
        onChangeQuery={setSearchQuery}
        onSelectHit={handleSelectSearchHit}
        selectedChild={selectedChild}
        includeShared={includeSharedInSearch}
        onToggleIncludeShared={() => setIncludeSharedInSearch((v) => !v)}
      />

      <div
        class={`grid ${tabGridCls} gap-1 rounded-[14px] border border-hairline bg-tinted p-1`}
      >
        {subTabs.map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            class={`flex min-h-[44px] items-center justify-center rounded-[10px] px-1.5 py-2 text-center text-[11.5px] font-semibold leading-tight transition min-[380px]:px-2 min-[380px]:text-xs ${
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
        <AulaUgeplanerSection
          planWeek={planWeek}
          onSelectPlanWeek={setPlanWeek}
          otherWeek={otherWeek}
          otherWeekCount={otherWeekCount}
          visiblePlans={visiblePlans}
          childOrder={p.childrenList.map((c) => c.firstName)}
          activeUgeFocusKey={activeUgeFocusKey}
          highlightQuery={effectiveFocus?.highlightQuery}
          setCardRef={(key, el) => {
            ugeRefs.current[key] = el;
          }}
          onReportUgeplan={p.onReportUgeplan}
        />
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
        <div class="space-y-3">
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
          {isDaycareOnly && (
            <DaycareMeetingsAndBirthdaysSection
              meetings={p.meetings}
              birthdays={p.birthdays}
              matchesChild={matchesChild}
            />
          )}
        </div>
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
