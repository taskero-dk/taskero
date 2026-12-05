import EventKit
import Foundation
import UIKit

public struct MappedCalendarEvent: Equatable {
    public let externalId: String
    public let title: String
    public let description: String
    public let location: String?
    public let startDate: Date
    public let endDate: Date
    public let isAllDay: Bool
    public let alarmOffsetSeconds: TimeInterval?
}

public enum CalendarEventMapper {
    private static let cphZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!

    public static func mapItem(_ raw: [String: Any]) -> MappedCalendarEvent? {
        let extId = raw["externalId"] as? String ?? ""
        let title = raw["title"] as? String ?? "Taskero"
        let desc = raw["description"] as? String ?? ""
        let location = (raw["location"] as? String).flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        let startIso = raw["startIso"] as? String ?? ""
        let endIso = raw["endIso"] as? String
        let allDay = raw["allDay"] as? Bool ?? true
        let leadDays = max(0, min(14, (raw["reminderDaysBefore"] as? NSNumber)?.intValue ?? 1))

        guard let (startDate, endDate) = computeDates(startIso: startIso, endIso: endIso, allDay: allDay) else {
            return nil
        }
        let alarmOffset: TimeInterval? = leadDays > 0
            ? (allDay
                ? -TimeInterval(max(30, (leadDays * 24 * 60) - (18 * 60)) * 60)
                : -3600)
            : nil
        return MappedCalendarEvent(
            externalId: extId,
            title: title,
            description: desc,
            location: location,
            startDate: startDate,
            endDate: endDate,
            isAllDay: allDay,
            alarmOffsetSeconds: alarmOffset
        )
    }

    private static func parseYmd(_ raw: String, in cal: Calendar) -> (y: Int, m: Int, d: Int, iso: String)? {
        let prefix = String(raw.trimmingCharacters(in: .whitespacesAndNewlines).prefix(10))
        let parts = prefix.split(separator: "-", omittingEmptySubsequences: false)
        guard parts.count == 3,
              parts[0].count == 4, parts[1].count == 2, parts[2].count == 2,
              parts.allSatisfy({ $0.allSatisfy { $0.isASCII && $0.isNumber } }),
              let y = Int(parts[0]), let m = Int(parts[1]), let d = Int(parts[2]),
              DateComponents(year: y, month: m, day: d).isValidDate(in: cal) else {
            return nil
        }
        return (y, m, d, prefix)
    }

    public static func computeDates(startIso: String, endIso: String?, allDay: Bool) -> (Date, Date)? {
        if allDay {
            var cal = Calendar(identifier: .gregorian)
            cal.timeZone = cphZone
            guard let s = parseYmd(startIso, in: cal),
                  let start = cal.date(from: DateComponents(year: s.y, month: s.m, day: s.d, hour: 0, minute: 0, second: 0)) else {
                return nil
            }
            var (endY, endM, endD) = (s.y, s.m, s.d)
            if let rawEnd = endIso, let e = parseYmd(rawEnd, in: cal), e.iso > s.iso {
                (endY, endM, endD) = (e.y, e.m, e.d)
            }
            // EventKit all-day endDate is inclusive of the final day (23:59:59 prevents 2-day span & DST drift).
            guard let end = cal.date(from: DateComponents(year: endY, month: endM, day: endD, hour: 23, minute: 59, second: 59)) else {
                return nil
            }
            return (start, end)
        }
        guard let start = parseIsoDate(startIso) else { return nil }
        let parsedEnd = endIso.flatMap { $0.isEmpty ? nil : parseIsoDate($0) }
        let minEnd = start.addingTimeInterval(300)
        let end = max(minEnd, parsedEnd ?? start.addingTimeInterval(900))
        return (start, end)
    }

    public static func parseIsoDate(_ raw: String) -> Date? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let hasTz = trimmed.hasSuffix("Z") || trimmed.range(of: #"[+-]\d{2}:\d{2}$"#, options: .regularExpression) != nil
        let normalized = hasTz ? trimmed : "\(trimmed)Z"

        let fmtFrac = ISO8601DateFormatter()
        fmtFrac.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = fmtFrac.date(from: normalized) { return d }

        let fmt = ISO8601DateFormatter()
        fmt.formatOptions = [.withInternetDateTime]
        return fmt.date(from: normalized)
    }

    public static func buildNotes(description: String, externalId: String) -> String {
        let clean = description.trimmingCharacters(in: .whitespacesAndNewlines)
        let tag = "[taskero:\(externalId)]"
        if clean.contains(tag) { return clean }
        return clean.isEmpty ? tag : "\(clean)\n\n\(tag)"
    }

    public static func extractExternalId(fromNotes notes: String?, urlString: String?) -> String? {
        if let urlString, urlString.hasPrefix("taskero:") {
            return urlString
        }
        guard let notes,
              let regex = try? NSRegularExpression(pattern: #"\[taskero:([^\]]+)\]"#),
              let match = regex.firstMatch(in: notes, range: NSRange(notes.startIndex..., in: notes)),
              let range = Range(match.range(at: 1), in: notes) else {
            return nil
        }
        let id = String(notes[range])
        return id.hasPrefix("taskero:") ? id : "taskero:\(id)"
    }
}

public final class CalendarSyncBridge {
    private static let sharedTitle = "Skole & Børn"
    private let eventStore = EKEventStore()
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = TaskeroAppGroup.sharedDefaults) {
        self.defaults = defaults
    }

    public func hasCalendarPermission() -> Bool {
        EKEventStore.authorizationStatus(for: .event) == .fullAccess
    }

    public func requestCalendarPermissions() async -> Bool {
        if hasCalendarPermission() { return true }
        return (try? await eventStore.requestFullAccessToEvents()) ?? false
    }

    public func listWritableCalendars() -> [[String: Any]] {
        guard hasCalendarPermission() else { return [] }
        let savedId = defaults.string(forKey: "taskero_shared_calendar_id")
        return eventStore.calendars(for: .event)
            .filter(\.allowsContentModifications)
            .map { cal in
                [
                    "id": cal.calendarIdentifier,
                    "name": cal.title,
                    "accountName": cal.source?.title ?? "Lokal",
                    "isTaskeroShared": (cal.calendarIdentifier == savedId || cal.title == Self.sharedTitle)
                ]
            }
    }

    public func ensureTaskeroSharedCalendar() -> [String: Any] {
        guard hasCalendarPermission() else {
            return ["ok": false, "error": "Manglende kalendertilladelse"]
        }
        if let savedId = defaults.string(forKey: "taskero_shared_calendar_id"),
           let existing = eventStore.calendar(withIdentifier: savedId), existing.allowsContentModifications {
            return ["ok": true, "calendarId": existing.calendarIdentifier]
        }
        if let byTitle = eventStore.calendars(for: .event).first(where: { $0.title == Self.sharedTitle && $0.allowsContentModifications }) {
            defaults.set(byTitle.calendarIdentifier, forKey: "taskero_shared_calendar_id")
            return ["ok": true, "calendarId": byTitle.calendarIdentifier]
        }
        guard let source = preferredWritableSource() else {
            return ["ok": false, "error": "Ingen skrivbar kalenderkonto fundet på iPhone"]
        }
        let newCal = EKCalendar(for: .event, eventStore: eventStore)
        newCal.title = Self.sharedTitle
        newCal.source = source
        newCal.cgColor = UIColor(red: 37 / 255, green: 99 / 255, blue: 235 / 255, alpha: 1).cgColor
        do {
            try eventStore.saveCalendar(newCal, commit: true)
            defaults.set(newCal.calendarIdentifier, forKey: "taskero_shared_calendar_id")
            return ["ok": true, "calendarId": newCal.calendarIdentifier]
        } catch {
            return ["ok": false, "error": error.localizedDescription]
        }
    }

    public func syncActionsToCalendar(_ args: [String: Any]) -> [String: Any] {
        guard hasCalendarPermission() else {
            return ["ok": false, "error": "Giv kalendertilladelse først"]
        }
        let calId = args["calendarId"] as? String ?? ""
        guard let calendar = eventStore.calendar(withIdentifier: calId), calendar.allowsContentModifications else {
            return ["ok": false, "error": "Ugyldigt kalender-ID"]
        }
        let rawEvents = args["events"] as? [[String: Any]] ?? []
        let mapped = rawEvents.compactMap(CalendarEventMapper.mapItem)
        guard !mapped.isEmpty else {
            return ["ok": true, "upserted": 0, "updated": 0]
        }

        let minStart = mapped.map(\.startDate).min()!.addingTimeInterval(-86_400)
        let maxEnd = mapped.map(\.endDate).max()!.addingTimeInterval(86_400)
        let pred = eventStore.predicateForEvents(withStart: minStart, end: maxEnd, calendars: [calendar])
        var existingByExtId: [String: EKEvent] = [:]
        for ev in eventStore.events(matching: pred) {
            if let ext = CalendarEventMapper.extractExternalId(fromNotes: ev.notes, urlString: ev.url?.absoluteString) {
                existingByExtId[ext] = ev
            }
        }

        var upserted = 0
        var updated = 0
        for item in mapped {
            let ev = existingByExtId[item.externalId] ?? EKEvent(eventStore: eventStore)
            let isUpdate = existingByExtId[item.externalId] != nil
            ev.calendar = calendar
            ev.title = item.title
            ev.location = item.location
            ev.isAllDay = item.isAllDay
            ev.startDate = item.startDate
            ev.endDate = item.endDate
            ev.notes = CalendarEventMapper.buildNotes(description: item.description, externalId: item.externalId)
            ev.url = URL(string: item.externalId)
            if !isUpdate, let offset = item.alarmOffsetSeconds {
                ev.alarms = [EKAlarm(relativeOffset: offset)]
            }
            do {
                try eventStore.save(ev, span: .thisEvent, commit: false)
                upserted += 1
                if isUpdate { updated += 1 }
            } catch {
                continue
            }
        }
        try? eventStore.commit()
        return ["ok": true, "upserted": upserted, "updated": updated]
    }

    private func preferredWritableSource() -> EKSource? {
        let calSources = eventStore.calendars(for: .event).filter(\.allowsContentModifications).compactMap(\.source)
        if let calDav = calSources.first(where: { $0.sourceType == .calDAV }) { return calDav }
        if let local = calSources.first(where: { $0.sourceType == .local }) { return local }
        if let def = eventStore.defaultCalendarForNewEvents?.source { return def }
        return eventStore.sources.first(where: { $0.sourceType == .calDAV || $0.sourceType == .local })
    }
}
