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

    func testNextSfoRefreshIntervalFocusesOnSfoHoursAndSkipsNightsAndWeekends() {
        var cphCal = Calendar(identifier: .gregorian)
        cphCal.timeZone = TimeZone(identifier: "Europe/Copenhagen")!
        func at(_ y: Int, _ m: Int, _ d: Int, _ h: Int, _ min: Int) -> Date {
            cphCal.date(from: DateComponents(year: y, month: m, day: d, hour: h, minute: min))!
        }

        XCTAssertEqual(BackgroundSyncManager.nextSfoRefreshInterval(now: at(2026, 12, 2, 13, 15)), 600, accuracy: 1)
        XCTAssertEqual(BackgroundSyncManager.nextSfoRefreshInterval(now: at(2026, 12, 2, 9, 0)), 900, accuracy: 1)

        let wedEve = at(2026, 12, 2, 18, 0)
        XCTAssertEqual(
            BackgroundSyncManager.nextSfoRefreshInterval(now: wedEve),
            at(2026, 12, 3, 7, 5).timeIntervalSince(wedEve),
            accuracy: 1
        )

        let satMorn = at(2026, 12, 5, 10, 0)
        XCTAssertEqual(
            BackgroundSyncManager.nextSfoRefreshInterval(now: satMorn),
            at(2026, 12, 7, 7, 5).timeIntervalSince(satMorn),
            accuracy: 1
        )
    }

    func testAbsentStatusesIgnoreStaleFieldsAndPurgeCheckinWithoutCheckout() {
        let today = "2026-12-03"
        for statusVal in [1, 2, 9, "syg", "sygemeldt"] as [Any] {
            var log: SfoTimelineMerger.LogMap = [:]
            let staleRaw: [String: Any] = [
                "status": statusVal,
                "checkInTime": "08:05",
                "location": "Stuen",
                "sleepIntervals": [["startTime": "12:15", "endTime": "13:45"]]
            ]
            XCTAssertFalse(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: today, nowHHMM: "14:00", raw: staleRaw))
            XCTAssertNil(log["c1"])

            log["c1"] = [today: [
                ["time": "08:05", "kind": "checkin", "label": "Tjekket ind"],
                ["time": "08:10", "kind": "location", "label": "Stuen"],
                ["time": "12:15", "kind": "sleep", "label": "Lur 12:15-13:45 (1 t 30 min)"]
            ]]
            XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: today, nowHHMM: "14:00", raw: staleRaw))
            XCTAssertNil(log["c1"]?[today])
        }

        var logWithCheckout: SfoTimelineMerger.LogMap = ["c1": [today: [
            ["time": "08:05", "kind": "checkin", "label": "Tjekket ind"],
            ["time": "10:30", "kind": "checkout", "label": "Hentet"]
        ]]]
        let sickFlagRaw: [String: Any] = ["status": 3, "isSick": true, "checkInTime": "08:05"]
        XCTAssertFalse(SfoTimelineMerger.mergeChildDailyOverview(logObj: &logWithCheckout, childId: "c1", todayIso: today, nowHHMM: "11:00", raw: sickFlagRaw))
        XCTAssertEqual(logWithCheckout["c1"]?[today]?.compactMap { $0["kind"] }, ["checkin", "checkout"])

        var logZero: SfoTimelineMerger.LogMap = [:]
        XCTAssertFalse(SfoTimelineMerger.mergeChildDailyOverview(logObj: &logZero, childId: "c1", todayIso: today, nowHHMM: "09:00", raw: ["status": 0, "checkInTime": "08:00"]))
        XCTAssertFalse(SfoTimelineMerger.mergeChildDailyOverview(logObj: &logZero, childId: "c1", todayIso: today, nowHHMM: "09:00", raw: ["status": 3, "date": "2026-12-02", "checkInTime": "08:00"]))
    }

    func testEarlyPickupRejectsYesterdayNapAndPrunesExistingSameDaySleep() {
        let today = "2026-12-03"
        var log: SfoTimelineMerger.LogMap = ["c1": [today: [
            ["time": "08:00", "kind": "checkin", "label": "Tjekket ind"],
            ["time": "12:15", "kind": "sleep", "label": "Lur 12:15-14:00 (1 t 45 min)"]
        ]]]
        let pickupRaw: [String: Any] = [
            "status": 8,
            "checkInTime": "08:00",
            "checkOutTime": "11:00",
            "sleepIntervals": [["startTime": "12:15", "endTime": "14:00"]]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: today, nowHHMM: "11:05", raw: pickupRaw))
        XCTAssertEqual(log["c1"]?[today]?.compactMap { $0["kind"] }, ["checkin", "checkout"])
        XCTAssertNil(SfoTimelineMerger.parseSleepSummary(
            pickupRaw["sleepIntervals"] as? [[String: Any]],
            todayIso: today,
            nowHHMM: "11:05",
            checkInHHMM: "08:00",
            checkOutHHMM: "11:00"
        ))
    }

    func testSleepFilteringRejectsYesterdayIsoAndFutureNapsWhileKeepingValidNap() {
        let today = "2026-12-03"
        var logIso: SfoTimelineMerger.LogMap = [:]
        let yesterdayIsoRaw: [String: Any] = [
            "status": 8,
            "checkInTime": "08:00",
            "checkOutTime": "15:10",
            "sleepIntervals": [["startTime": "2026-12-02T12:15:00+01:00", "endTime": "2026-12-02T13:45:00+01:00"]]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &logIso, childId: "c1", todayIso: today, nowHHMM: "15:15", raw: yesterdayIsoRaw))
        XCTAssertEqual(logIso["c1"]?[today]?.compactMap { $0["kind"] }, ["checkin", "checkout"])

        var futureLog: SfoTimelineMerger.LogMap = [:]
        let futureRaw: [String: Any] = [
            "status": 3,
            "checkInTime": "08:00",
            "sleepIntervals": [["startTime": "12:15", "endTime": "14:00"]]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &futureLog, childId: "c1", todayIso: today, nowHHMM: "10:15", raw: futureRaw))
        XCTAssertEqual(futureLog["c1"]?[today]?.compactMap { $0["kind"] }, ["checkin"])

        var validLog: SfoTimelineMerger.LogMap = [:]
        let validRaw: [String: Any] = [
            "status": 8,
            "checkInTime": "08:00",
            "checkOutTime": "15:10",
            "sleepIntervals": [["startTime": "12:15", "endTime": "13:45"]]
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &validLog, childId: "c1", todayIso: today, nowHHMM: "15:15", raw: validRaw))
        XCTAssertEqual(validLog["c1"]?[today]?.compactMap { $0["kind"] }, ["checkin", "sleep", "checkout"])
        XCTAssertEqual(validLog["c1"]?[today]?[1]["label"], "Lur 12:15-13:45 (1 t 30 min)")

        XCTAssertEqual(SfoTimelineMerger.extractTimeForToday("2026-12-02T23:30:00Z", todayIso: today), "00:30")
        XCTAssertNil(SfoTimelineMerger.extractTimeForToday("00:00", todayIso: today))
        XCTAssertNil(SfoTimelineMerger.extractTimeForToday("23:59", todayIso: today))
    }

    func testStaleMorningRolloverPresenceRejectedAndSelfHealsPollutedCheckout() {
        let today = "2026-12-10"
        var log: SfoTimelineMerger.LogMap = [
            "c1": [
                today: [
                    ["time": "08:30", "kind": "checkin", "label": "Tjekket ind"],
                    ["time": "15:52", "kind": "checkout", "label": "Hentet"]
                ]
            ]
        ]

        // Yesterday's status 8 with 08:30 check-in and 15:52 check-out at 07:49 is rejected and heals polluted log
        let staleRollover: [String: Any] = [
            "status": 8,
            "checkInTime": "08:30:00",
            "checkOutTime": "15:52:00"
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &log, childId: "c1", todayIso: today, nowHHMM: "07:49", raw: staleRollover))
        XCTAssertNil(log["c1"]?[today])

        // Earlier check-in (06:43) + future status-8 checkout (15:52) at 07:05 is rejected cleanly
        var logEarly: SfoTimelineMerger.LogMap = [:]
        let staleEarly: [String: Any] = [
            "status": 8,
            "checkInTime": "06:43:00",
            "checkOutTime": "15:52:00"
        ]
        XCTAssertFalse(SfoTimelineMerger.mergeChildDailyOverview(logObj: &logEarly, childId: "c1", todayIso: today, nowHHMM: "07:05", raw: staleEarly))
        XCTAssertNil(logEarly["c1"])

        // Live active check-in at 07:29 clears any residual stale checkout and updates to 07:29 only
        var logPolluted: SfoTimelineMerger.LogMap = [
            "c1": [
                today: [
                    ["time": "08:30", "kind": "checkin", "label": "Tjekket ind"],
                    ["time": "15:52", "kind": "checkout", "label": "Hentet"]
                ]
            ]
        ]
        let liveMorning: [String: Any] = [
            "status": 3,
            "checkInTime": "07:29:00",
            "checkOutTime": "15:52:00"
        ]
        XCTAssertTrue(SfoTimelineMerger.mergeChildDailyOverview(logObj: &logPolluted, childId: "c1", todayIso: today, nowHHMM: "07:49", raw: liveMorning))
        let entries = logPolluted["c1"]?[today] ?? []
        XCTAssertEqual(entries.count, 1)
        XCTAssertEqual(entries.first?["kind"], "checkin")
        XCTAssertEqual(entries.first?["time"], "07:29")
    }
}
