import XCTest
@testable import Taskero

final class SfoAndCalendarTests: XCTestCase {
    func testSfoTimelineMergerHandlesCheckInLocationsActivitiesAndCheckout() {
        var log: SfoTimelineMerger.LogMap = [:]
        let raw1: [String: Any] = [
            "status": 3,
            "checkInTime": "2026-11-27T08:05:00+01:00",
            "location": ["id": 12, "name": "Skovstuen"],
            "spareTimeActivity": ["startTime": "14:00", "endTime": "15:00", "comment": "Krea"]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: "2026-11-27", nowHHMM: "14:10", raw: raw1))
        XCTAssertFalse(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: "2026-11-27", nowHHMM: "14:15", raw: raw1))

        let raw2: [String: Any] = [
            "status": 8,
            "checkInTime": "08:05",
            "checkOutTime": "15:42",
            "exitWith": "Mor",
            "location": ["name": "Legepladsen"]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: "2026-11-27", nowHHMM: "15:45", raw: raw2))

        let entries = log["c1"]?["2026-11-27"] ?? []
        XCTAssertEqual(entries.first(where: { $0["kind"] == "checkin" })?["time"], "08:05")
        XCTAssertEqual(entries.first(where: { $0["kind"] == "activity" })?["label"], "14:00-15:00 Krea")
        XCTAssertEqual(entries.first(where: { $0["kind"] == "checkout" })?["label"], "Hentet · Mor")

        // Subsequent update without exitWith must preserve existing "· Mor" label
        let raw3: [String: Any] = ["status": 8, "checkOutTime": "15:42"]
        _ = SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: "2026-11-27", nowHHMM: "15:50", raw: raw3)
        XCTAssertEqual(log["c1"]?["2026-11-27"]?.first(where: { $0["kind"] == "checkout" })?["label"], "Hentet · Mor")

        log["c1"]?["2026-11-01"] = [["time": "08:00", "kind": "checkin", "label": "Tjekket ind"]]
        SfoTimelineMerger.pruneOldDates(&log, cutoffIso: "2026-11-11")
        XCTAssertNil(log["c1"]?["2026-11-01"])
        XCTAssertNotNil(log["c1"]?["2026-11-27"])
    }

    func testCalendarEventMapperComputesAllDayAndAlarmOffset() {
        let mapped = CalendarEventMapper.mapItem([
            "externalId": "taskero:emil-swim-1",
            "title": "Husk svømmetøj (Emil)",
            "description": "Idrætshal 2",
            "location": "Svømmehal",
            "startIso": "2026-11-28",
            "allDay": true,
            "reminderDaysBefore": 1
        ])
        XCTAssertNotNil(mapped)
        XCTAssertEqual(mapped?.isAllDay, true)
        XCTAssertEqual(mapped?.alarmOffsetSeconds, -21600)

        var cphCal = Calendar(identifier: .gregorian)
        cphCal.timeZone = TimeZone(identifier: "Europe/Copenhagen")!
        if let start = mapped?.startDate, let end = mapped?.endDate {
            XCTAssertTrue(cphCal.isDate(start, inSameDayAs: end))
            XCTAssertGreaterThanOrEqual(end, start)
            XCTAssertLessThan(end.timeIntervalSince(start), 86400)
            let startComps = cphCal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: start)
            let endComps = cphCal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: end)
            XCTAssertEqual(startComps.hour, 0)
            XCTAssertEqual(startComps.minute, 0)
            XCTAssertEqual(startComps.second, 0)
            XCTAssertEqual(endComps.day, startComps.day)
            XCTAssertEqual(endComps.hour, 23)
            XCTAssertEqual(endComps.minute, 59)
            XCTAssertEqual(endComps.second, 59)
        }

        let notes = CalendarEventMapper.buildNotes(description: "Idrætshal 2", externalId: "taskero:emil-swim-1")
        XCTAssertEqual(CalendarEventMapper.extractExternalId(fromNotes: notes, urlString: nil), "taskero:emil-swim-1")
    }

    func testCalendarEventMapperMultiDayAndDstAllDayEvents() {
        var cphCal = Calendar(identifier: .gregorian)
        cphCal.timeZone = TimeZone(identifier: "Europe/Copenhagen")!

        let multi = CalendarEventMapper.computeDates(startIso: "2026-11-28", endIso: "2026-11-30", allDay: true)
        XCTAssertNotNil(multi)
        if let (start, end) = multi {
            XCTAssertFalse(cphCal.isDate(start, inSameDayAs: end))
            let endComps = cphCal.dateComponents([.year, .month, .day, .hour, .minute, .second], from: end)
            XCTAssertEqual(endComps.year, 2026)
            XCTAssertEqual(endComps.month, 11)
            XCTAssertEqual(endComps.day, 30)
            XCTAssertEqual(endComps.hour, 23)
            XCTAssertEqual(endComps.minute, 59)
            XCTAssertEqual(endComps.second, 59)
        }

        for singleStart in ["2026-03-29", "2026-10-25"] {
            let dst = CalendarEventMapper.computeDates(startIso: singleStart, endIso: nil, allDay: true)
            XCTAssertNotNil(dst)
            if let (start, end) = dst {
                XCTAssertTrue(cphCal.isDate(start, inSameDayAs: end))
                XCTAssertGreaterThanOrEqual(end, start)
                let endComps = cphCal.dateComponents([.hour, .minute, .second], from: end)
                XCTAssertEqual(endComps.hour, 23)
                XCTAssertEqual(endComps.minute, 59)
                XCTAssertEqual(endComps.second, 59)
            }
        }

        let invalidEnd = CalendarEventMapper.computeDates(startIso: "2026-11-28", endIso: "2026-02-29", allDay: true)
        XCTAssertNotNil(invalidEnd)
        if let (start, end) = invalidEnd {
            XCTAssertTrue(cphCal.isDate(start, inSameDayAs: end))
        }
    }

    func testParseSleepSummaryIncludesDanishDurationAndTotal() {
        let single = SfoTimelineMerger.parseSleepSummary([
            ["startTime": "12:15:00", "endTime": "13:45:00"]
        ])
        XCTAssertEqual(single?.0, "12:15")
        XCTAssertEqual(single?.1, "12:15-13:45 (1 t 30 min)")

        let multi = SfoTimelineMerger.parseSleepSummary([
            ["startTime": "09:15:00", "endTime": "10:00:00"],
            ["startTime": "13:00:00", "endTime": "14:30:00"]
        ])
        XCTAssertEqual(multi?.0, "09:15")
        XCTAssertEqual(multi?.1, "09:15-10:00 (45 min), 13:00-14:30 (1 t 30 min) · i alt 2 t 15 min")

        let ongoing = SfoTimelineMerger.parseSleepSummary([
            ["startTime": "12:15:00"]
        ])
        XCTAssertEqual(ongoing?.0, "12:15")
        XCTAssertEqual(ongoing?.1, "fra 12:15")

        var log: SfoTimelineMerger.LogMap = [:]
        let raw: [String: Any] = [
            "status": 5,
            "checkInTime": "08:00:00",
            "sleepIntervals": [
                ["startTime": "12:00:00", "endTime": "14:00:00"]
            ]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: "2026-11-30", nowHHMM: "14:05", raw: raw))
        XCTAssertEqual(log["c1"]?["2026-11-30"]?.first(where: { $0["kind"] == "sleep" })?["label"], "Lur 12:00-14:00 (2 t)")
    }
}
