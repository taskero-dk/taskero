import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vitest";
import { normalizePresence } from "../src/aula/aula-presence-bday-parser.ts";
import { mergeSfoHistoryMaps } from "../src/aula/sfo-timeline.ts";
import {
  annotateLurTextWithDuration,
  computeTimeSpanMinutes,
  formatDanishDurationMinutes,
  formatSleepIntervalsSummary,
} from "../src/aula/sleep-duration.ts";
import { SfoWeekCard } from "../src/components/SfoWeekCard.tsx";
import type { AulaChild, ChildPresence } from "../src/types.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TODAY = "2026-11-30";

const CHILD: AulaChild = {
  id: "c-lur",
  userId: "u-lur",
  profileId: "p-lur",
  name: "Emil Test",
  firstName: "Emil",
  institutionName: "Skovbunden Vuggestue",
  institutionCode: "SB01",
  className: "Rød stue",
  classGroupId: null,
};

describe("Build 39 Lur sleep duration & pinch-to-zoom lock", () => {
  it("formats Danish durations and computes time spans with 10h cap", () => {
    expect(formatDanishDurationMinutes(45)).toBe("45 min");
    expect(formatDanishDurationMinutes(120)).toBe("2 t");
    expect(formatDanishDurationMinutes(90)).toBe("1 t 30 min");

    expect(computeTimeSpanMinutes("09:15", "10:00")).toBe(45);
    expect(computeTimeSpanMinutes("12.15", "13.45")).toBe(90);
    expect(computeTimeSpanMinutes("08:00", "18:00")).toBe(600);
    expect(computeTimeSpanMinutes("08:00", "18:01")).toBeNull();
    expect(computeTimeSpanMinutes("14:00", "12:00")).toBeNull();
    expect(computeTimeSpanMinutes("12:00", "12:00")).toBeNull();
  });

  it("formats single, multi-nap total, and ongoing sleep intervals", () => {
    expect(
      formatSleepIntervalsSummary([{ start: "12:15", end: "13:45" }]),
    ).toBe("12:15-13:45 (1 t 30 min)");
    expect(
      formatSleepIntervalsSummary([
        { start: "09:15", end: "10:00" },
        { start: "13:00", end: "14:30" },
      ]),
    ).toBe("09:15-10:00 (45 min), 13:00-14:30 (1 t 30 min) · i alt 2 t 15 min");
    expect(formatSleepIntervalsSummary([{ start: "12:15", end: null }])).toBe(
      "fra 12:15",
    );
    expect(
      formatSleepIntervalsSummary([
        { start: "09:15", end: "10:00" },
        { start: "13:00", end: null },
      ]),
    ).toBe("09:15-10:00 (45 min), fra 13:00");
  });

  it("annotates dot/til sleep spans idempotently without touching non-sleep text", () => {
    const dotTil = annotateLurTextWithDuration("Sov 12.15 til 13.45");
    expect(dotTil).toBe("Sov 12.15 til 13.45 (1 t 30 min)");
    expect(annotateLurTextWithDuration(dotTil)).toBe(dotTil);

    const multi = annotateLurTextWithDuration(
      "Lur 09.15 – 10.00 og 13:00 til 14:30",
    );
    expect(multi).toBe(
      "Lur 09.15 – 10.00 (45 min) og 13:00 til 14:30 (1 t 30 min) · i alt 2 t 15 min",
    );
    expect(annotateLurTextWithDuration(multi)).toBe(multi);

    expect(annotateLurTextWithDuration("15:00-16:00 Krea-værksted")).toBe(
      "15:00-16:00 Krea-værksted",
    );
    expect(annotateLurTextWithDuration("12:15-13:45", true)).toBe(
      "12:15-13:45 (1 t 30 min)",
    );
  });

  it("enriches normalizePresence, mergeSfoHistoryMaps, and SfoWeekCard retroactively", () => {
    const presence = normalizePresence(
      {
        status: 5,
        sleepIntervals: [
          { startTime: "09:15:00", endTime: "10:00:00" },
          { startTime: "13:00:00", endTime: "14:30:00" },
        ],
        spareTimeActivity: {
          startTime: "12:00:00",
          endTime: "14:00:00",
          name: "Lur",
        },
        comment: "Sov godt 12.15 til 13.45 ude i krybben",
      },
      CHILD,
    );
    expect(presence.sleepSummary).toBe(
      "09:15-10:00 (45 min), 13:00-14:30 (1 t 30 min) · i alt 2 t 15 min",
    );
    expect(presence.spareTimeActivity).toBe("12:00-14:00 (2 t) Lur");
    expect(presence.comment).toBe(
      "Sov godt 12.15 til 13.45 (1 t 30 min) ude i krybben",
    );

    const merged = mergeSfoHistoryMaps(
      {
        [CHILD.id]: {
          [TODAY]: [
            {
              time: "09:15",
              kind: "sleep",
              label: "Lur 09:15-10:00, 13:00-14:30",
            },
          ],
        },
      },
      undefined,
      TODAY,
    );
    expect(merged[CHILD.id]?.[TODAY]?.[0]?.label).toBe(
      "Lur 09:15-10:00 (45 min), 13:00-14:30 (1 t 30 min) · i alt 2 t 15 min",
    );
    const reMerged = mergeSfoHistoryMaps(merged, undefined, TODAY);
    expect(reMerged[CHILD.id]?.[TODAY]?.[0]?.label).toBe(
      merged[CHILD.id]?.[TODAY]?.[0]?.label,
    );

    const legacyPresence: ChildPresence = {
      childId: CHILD.id,
      childName: CHILD.firstName,
      statusCode: 5,
      statusLabel: "Sover",
      location: "Krybbe",
      checkInTime: "08:00",
      checkOutTime: null,
      entryTime: null,
      exitTime: null,
      exitWith: null,
      selfDeciderStartTime: null,
      selfDeciderEndTime: null,
      spareTimeActivity: "12:00-14:00 Lur",
      sleepSummary: "12:15-13:45",
      activityType: null,
      comment: "Sov 12:15-13:45",
      isPickedUp: false,
    };
    const html = renderToString(
      h(SfoWeekCard, {
        todayIso: TODAY,
        childrenList: [CHILD],
        presence: [legacyPresence],
        sfoHistory: {
          [CHILD.id]: {
            [TODAY]: [
              { time: "12:15", kind: "sleep", label: "Lur 12:15-13:45" },
            ],
          },
        },
        selectedChild: "ALL",
      }),
    );
    expect(html).toContain("Lur 12:15-13:45 (1 t 30 min)");
    expect(html).toContain("Aktivitet: 12:00-14:00 (2 t) Lur");
    expect(html).toContain(
      "Note fra institution/forælder: Sov 12:15-13:45 (1 t 30 min)",
    );
  });

  it("locks pinch-to-zoom in index.html, app.css, and iOS TaskeroWebViewHost.swift", () => {
    const html = readFileSync(resolve(MOBILE_ROOT, "index.html"), "utf8");
    expect(html).toContain(
      'content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no, viewport-fit=cover"',
    );
    for (const ev of [
      "gesturestart",
      "gesturechange",
      "gestureend",
      "touchmove",
    ]) {
      expect(html).toContain(ev);
    }
    expect(html).toContain("e.touches.length > 1");
    expect(html).toContain("passive: false");

    const css = readFileSync(
      resolve(MOBILE_ROOT, "src/styles/app.css"),
      "utf8",
    );
    expect(css).toContain("touch-action: pan-x pan-y;");

    const swift = readFileSync(
      resolve(MOBILE_ROOT, "ios/Taskero/UI/TaskeroWebViewHost.swift"),
      "utf8",
    );
    for (const token of [
      "wv.scrollView.bouncesZoom = false",
      "wv.scrollView.minimumZoomScale = 1.0",
      "wv.scrollView.maximumZoomScale = 1.0",
      "wv.scrollView.delegate = context.coordinator",
      "wv.scrollView.pinchGestureRecognizer?.isEnabled = false",
      "UIScrollViewDelegate",
      "func viewForZooming(in scrollView: UIScrollView) -> UIView? {",
      "webView.scrollView.pinchGestureRecognizer?.isEnabled = false",
    ]) {
      expect(swift).toContain(token);
    }
  });
});
