import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { mergeSfoHistoryMaps } from "../src/aula/sfo-timeline.ts";
import { appendEntry } from "../src/aula/sfo-timeline-helpers.ts";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type {
  AulaChild,
  ChildPresence,
  SfoHistoryMap,
  SfoTimelineEntry,
} from "../src/types.ts";

const TODAY = "2026-12-09";
const CHILD: AulaChild = {
  id: "child-freja",
  userId: "user-freja",
  profileId: "prof-freja",
  firstName: "Freja",
  name: "Freja Eksempel",
  institutionName: "Skovbakkeskolen SFO",
  institutionCode: "SC01",
  className: "1.A",
  classGroupId: "grp-1a",
};
const PRESENCE: ChildPresence = {
  childId: CHILD.id,
  childName: CHILD.firstName,
  statusCode: 8,
  statusLabel: "Hentet / Gået",
  location: null,
  checkInTime: "07:50",
  checkOutTime: "15:15",
  entryTime: null,
  exitTime: null,
  exitWith: "Voksen",
  selfDeciderStartTime: null,
  selfDeciderEndTime: null,
  spareTimeActivity: null,
  comment: null,
  isPickedUp: true,
};

describe("SFO location timeline deduplication", () => {
  it("does not duplicate earlier locations when re-merging native SFO history maps", () => {
    const nativeMap: SfoHistoryMap = {
      [CHILD.id]: {
        [TODAY]: [
          { time: "07:50", kind: "checkin", label: "Tjekket ind" },
          { time: "12:27", kind: "location", label: "Hal" },
          { time: "13:58", kind: "location", label: "Krea 1C" },
          { time: "14:29", kind: "location", label: "Stor legeplads" },
          { time: "14:57", kind: "location", label: "Værksted 2A" },
          { time: "15:15", kind: "checkout", label: "Hentet · Voksen" },
        ],
      },
    };

    const once = mergeSfoHistoryMaps(nativeMap, nativeMap, TODAY);
    const twice = mergeSfoHistoryMaps(once, nativeMap, TODAY);
    const locs = (twice[CHILD.id]?.[TODAY] ?? []).filter(
      (e) => e.kind === "location",
    );
    expect(locs).toEqual([
      { time: "12:27", kind: "location", label: "Hal" },
      { time: "13:58", kind: "location", label: "Krea 1C" },
      { time: "14:29", kind: "location", label: "Stor legeplads" },
      { time: "14:57", kind: "location", label: "Værksted 2A" },
    ]);
  });

  it("collapses overlapping native and foreground timestamps while keeping return visits", () => {
    let entries: SfoTimelineEntry[] = [
      {
        time: "12:29",
        kind: "location",
        label: "Sidst set på Hal (kl. 12:29)",
      },
      { time: "13:58", kind: "location", label: "Krea 1C" },
    ];
    entries = appendEntry(entries, {
      time: "12:27",
      kind: "location",
      label: "Hal",
    });
    entries = appendEntry(entries, {
      time: "14:40",
      kind: "location",
      label: "Hal",
    });

    expect(entries).toEqual([
      { time: "12:27", kind: "location", label: "Hal" },
      { time: "13:58", kind: "location", label: "Krea 1C" },
      { time: "14:40", kind: "location", label: "Hal" },
    ]);
  });

  it("self-heals persisted duplicate location entries immediately in SfoWeekCard", () => {
    const dirtyHistory: SfoHistoryMap = {
      [CHILD.id]: {
        [TODAY]: [
          { time: "07:50", kind: "checkin", label: "Tjekket ind" },
          { time: "12:27", kind: "location", label: "Hal" },
          { time: "12:27", kind: "location", label: "Hal" },
          { time: "13:58", kind: "location", label: "Krea 1C" },
          { time: "13:58", kind: "location", label: "Krea 1C" },
          { time: "14:29", kind: "location", label: "Stor legeplads" },
          { time: "15:15", kind: "checkout", label: "Hentet · Voksen" },
        ],
      },
    };

    const html = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [CHILD],
        presence: [PRESENCE],
        sfoHistory: dirtyHistory,
        selectedChild: "ALL",
      }),
    );

    expect(html.match(/Sidst set på Hal \(kl\. 12:27\)/g)).toHaveLength(1);
    expect(html.match(/Sidst set på Krea 1C \(kl\. 13:58\)/g)).toHaveLength(1);
    expect(
      html.match(/Sidst set på Stor legeplads \(kl\. 14:29\)/g),
    ).toHaveLength(1);
  });
});
