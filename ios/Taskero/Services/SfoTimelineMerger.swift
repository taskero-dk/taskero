import Foundation

public enum SfoTimelineMerger {
    public typealias LogMap = [String: [String: [[String: String]]]]
    public static let cphZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!
    private static let cphCal: Calendar = { var c = Calendar(identifier: .gregorian); c.timeZone = cphZone; return c }()
    private static func makeIsoFmt(_ opts: ISO8601DateFormatter.Options) -> ISO8601DateFormatter {
        let f = ISO8601DateFormatter(); f.formatOptions = opts; return f
    }
    private static let isoFrac = makeIsoFmt([.withInternetDateTime, .withFractionalSeconds])
    private static let isoPlain = makeIsoFmt([.withInternetDateTime])
    private static let dateRegex = try! NSRegularExpression(pattern: #"(\d{4}-\d{2}-\d{2})"#)
    private static let timeRegex = try! NSRegularExpression(pattern: #"(\d{2}:\d{2})"#)
    private static let spanRegex = try! NSRegularExpression(pattern: #"(\d{2}:\d{2})(?:-(\d{2}:\d{2}))?"#)
    private static let sleepDateKeys = ["date", "day", "createdAt", "updatedAt", "startTime", "start", "from", "endTime", "end", "to"]

    private static func firstRegexMatch(_ regex: NSRegularExpression, in text: String, group: Int = 1) -> String? {
        let range = NSRange(text.startIndex..., in: text)
        guard let m = regex.firstMatch(in: text, range: range),
              m.range(at: group).location != NSNotFound,
              let r = Range(m.range(at: group), in: text) else { return nil }
        return String(text[r])
    }

    private static func trimNonNull(_ raw: Any?) -> String? {
        guard let s = (raw as? String)?.trimmingCharacters(in: .whitespacesAndNewlines), !s.isEmpty, s != "null" else { return nil }
        return s
    }

    private static func firstStr(_ dict: [String: Any], _ keys: [String]) -> String {
        keys.lazy.compactMap { trimNonNull(dict[$0]) }.first ?? ""
    }

    private static func parseIsoCphComps(_ t: String) -> DateComponents? {
        guard let d = isoFrac.date(from: t) ?? isoPlain.date(from: t) else { return nil }
        return cphCal.dateComponents([.year, .month, .day, .hour, .minute], from: d)
    }

    public static func extractDateIsoCph(_ raw: String) -> String? {
        guard let t = trimNonNull(raw) else { return nil }
        if let c = parseIsoCphComps(t) { return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0) }
        return firstRegexMatch(dateRegex, in: t)
    }

    public static func extractTimeForToday(_ raw: String, todayIso: String) -> String? {
        guard let t = trimNonNull(raw) else { return nil }
        if let c = parseIsoCphComps(t) {
            guard String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0) == todayIso else { return nil }
            let hhmm = String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
            return (hhmm == "00:00" || hhmm == "23:59") ? nil : hhmm
        }
        if let dateIso = firstRegexMatch(dateRegex, in: t), dateIso != todayIso { return nil }
        return extractTimeHHMM(t)
    }

    private static func isFutureClock(_ hhmm: String?, nowHHMM: String, toleranceMin: Int = 10) -> Bool {
        guard let hhmm, let tM = parseClockMins(hhmm), let nowM = parseClockMins(nowHHMM) else { return false }
        return tM > nowM + toleranceMin
    }

    private static func purgeFutureEntries(_ arr: inout [[String: String]], nowHHMM: String) -> Bool {
        guard let nowM = parseClockMins(nowHHMM) else { return false }
        let before = arr.count
        arr.removeAll { entry in
            let kind = entry["kind"] ?? ""
            guard kind == "checkin" || kind == "checkout" || kind == "sleep" else { return false }
            guard let tM = parseClockMins(entry["time"] ?? "") else { return false }
            return tM > nowM + 10
        }
        return arr.count != before
    }

    private static func isSleepSpanValid(sM: Int, eM: Int?, inM: Int?, outM: Int?, nowM: Int?) -> Bool {
        if let outM, sM >= outM || (eM.map { $0 > outM + 10 } ?? false) { return false }
        if let inM, sM < inM - 10 || (eM.map { $0 <= inM } ?? false) { return false }
        if let nowM, sM > nowM + 10 || (eM.map { $0 > nowM + 10 } ?? false) { return false }
        return true
    }

    private static func sleepEntryViolates(_ entry: [String: String], inM: Int?, outM: Int?, nowM: Int?) -> Bool {
        let label = entry["label"] ?? ""
        let matches = spanRegex.matches(in: label, range: NSRange(label.startIndex..., in: label))
        if !matches.isEmpty {
            return matches.contains { m in
                guard let r1 = Range(m.range(at: 1), in: label), let sM = parseClockMins(String(label[r1])) else { return false }
                let eM = (m.range(at: 2).location != NSNotFound) ? Range(m.range(at: 2), in: label).flatMap { parseClockMins(String(label[$0])) } : nil
                return !isSleepSpanValid(sM: sM, eM: eM, inM: inM, outM: outM, nowM: nowM)
            }
        }
        guard let tM = parseClockMins(entry["time"] ?? "") else { return false }
        return !isSleepSpanValid(sM: tM, eM: nil, inM: inM, outM: outM, nowM: nowM)
    }

    public static func mergeChildDailyOverview(
        logObj: inout LogMap,
        childId: String,
        todayIso: String,
        nowHHMM: String,
        raw: [String: Any]
    ) -> Bool {
        let rawDate = extractDateIsoCph(raw["date"] as? String ?? "")
        let rawByDate = extractDateIsoCph(raw["byDate"] as? String ?? "")
        let rawDay = extractDateIsoCph(raw["day"] as? String ?? "")
        let staleDate = (rawDate != nil && rawDate != todayIso) ||
            (rawByDate != nil && rawByDate != todayIso) ||
            (rawDay != nil && rawDay != todayIso)

        let status = (raw["status"] as? NSNumber)?.intValue ?? -1
        let statusStr = (raw["status"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let isSickFlag = (raw["isSick"] as? Bool == true) || (raw["sick"] as? Bool == true) || statusStr == "syg" || statusStr == "sygemeldt"

        let rawCheckInStr = raw["checkInTime"] as? String ?? ""
        let rawCheckOutStr = raw["checkOutTime"] as? String ?? ""
        let checkInWrongDate = extractDateIsoCph(rawCheckInStr).map { $0 != todayIso } ?? false
        let checkOutWrongDate = extractDateIsoCph(rawCheckOutStr).map { $0 != todayIso } ?? false
        let rawCheckIn = extractTimeForToday(rawCheckInStr, todayIso: todayIso)
        let rawCheckOut = extractTimeForToday(rawCheckOutStr, todayIso: todayIso)
        let checkInFuture = isFutureClock(rawCheckIn, nowHHMM: nowHHMM)
        let checkOutFuture = isFutureClock(rawCheckOut, nowHHMM: nowHHMM)
        let staleWholeRecord = staleDate || checkInWrongDate || checkInFuture || (status == 8 && (checkOutWrongDate || checkOutFuture))

        if [1, 2, 9].contains(status) || isSickFlag {
            guard var childMap = logObj[childId], var arr = childMap[todayIso] else { return false }
            let before = arr
            let hasCheckout = arr.contains { $0["kind"] == "checkout" }
            if !hasCheckout {
                arr.removeAll { ["checkin", "location", "sleep"].contains($0["kind"] ?? "") }
            }
            _ = purgeFutureEntries(&arr, nowHHMM: nowHHMM)
            if arr == before { return false }
            if arr.isEmpty { childMap.removeValue(forKey: todayIso) } else { childMap[todayIso] = arr }
            logObj[childId] = childMap
            return true
        }

        if staleWholeRecord || status == 0 {
            guard var childMap = logObj[childId], var arr = childMap[todayIso] else { return false }
            guard purgeFutureEntries(&arr, nowHHMM: nowHHMM) else { return false }
            if arr.isEmpty { childMap.removeValue(forKey: todayIso) } else { childMap[todayIso] = arr }
            logObj[childId] = childMap
            return true
        }

        let checkIn = rawCheckIn
        let checkOut = checkOutFuture ? nil : rawCheckOut
        let exitWith = trimNonNull(raw["exitWith"])
        let location = parseLocation(raw["location"])
        let activity = parseSpareTimeActivity(raw["spareTimeActivity"])
        let sleep = parseSleepSummary(raw["sleepIntervals"] as? [[String: Any]], todayIso: todayIso, nowHHMM: nowHHMM, checkInHHMM: checkIn, checkOutHHMM: checkOut)
        let isPickedUp = status == 8 || checkOut != nil

        var childMap = logObj[childId] ?? [:]
        var arr = childMap[todayIso] ?? []
        let before = arr

        if let checkIn { upsertSingleton(&arr, kind: "checkin", time: checkIn, label: "Tjekket ind") }
        if !isPickedUp {
            arr.removeAll { $0["kind"] == "checkout" }
        }
        if let location, !isPickedUp { appendLocationIfChanged(&arr, time: nowHHMM, label: location) }
        if let activity { appendActivityIfMissing(&arr, time: nowHHMM, label: activity) }
        if let sleep { upsertSingleton(&arr, kind: "sleep", time: sleep.0, label: "Lur \(sleep.1)") }
        if checkOut != nil || isPickedUp { upsertCheckout(&arr, time: checkOut ?? nowHHMM, label: exitWith.map { "Hentet · \($0)" } ?? "Hentet") }
        _ = purgeFutureEntries(&arr, nowHHMM: nowHHMM)
        if sleep == nil && !arr.isEmpty {
            let (inM, outM, nowM) = (checkIn.flatMap(parseClockMins), checkOut.flatMap(parseClockMins), parseClockMins(nowHHMM))
            arr.removeAll { $0["kind"] == "sleep" && sleepEntryViolates($0, inM: inM, outM: outM, nowM: nowM) }
        }

        if arr == before { return false }
        if arr.isEmpty { childMap.removeValue(forKey: todayIso) } else { childMap[todayIso] = arr }
        logObj[childId] = childMap
        return true
    }

    public static func extractTimeHHMM(_ raw: String) -> String? {
        guard let t = trimNonNull(raw), let hhmm = firstRegexMatch(timeRegex, in: t),
              hhmm != "00:00", hhmm != "23:59", parseClockMins(hhmm) != nil else { return nil }
        return hhmm
    }

    public static func parseLocation(_ raw: Any?) -> String? {
        if let dict = raw as? [String: Any] {
            let s = firstStr(dict, ["name", "description"])
            return s.isEmpty ? nil : s
        }
        return trimNonNull(raw)
    }

    public static func parseSpareTimeActivity(_ raw: Any?) -> String? {
        if let dict = raw as? [String: Any] {
            let s = extractTimeHHMM(dict["startTime"] as? String ?? "")
            let e = extractTimeHHMM(dict["endTime"] as? String ?? "")
            let span = (s != nil && e != nil) ? "\(s!)-\(e!)" : (s ?? "")
            let joined = [span, firstStr(dict, ["comment", "name"])].filter { !$0.isEmpty }.joined(separator: " ")
            return joined.isEmpty ? nil : joined
        }
        return trimNonNull(raw)
    }

    public static func formatDanishDurationMinutes(_ mins: Int) -> String {
        let safe = max(0, mins)
        if safe < 60 { return "\(safe) min" }
        return safe % 60 == 0 ? "\(safe / 60) t" : "\(safe / 60) t \(safe % 60) min"
    }

    private static func parseClockMins(_ raw: String) -> Int? {
        let comps = raw.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: ".", with: ":").split(separator: ":")
        guard comps.count == 2, let h = Int(comps[0]), let m = Int(comps[1]),
              (0...23).contains(h), (0...59).contains(m) else { return nil }
        return h * 60 + m
    }

    public static func computeTimeSpanMinutes(start: String, end: String) -> Int? {
        guard let s = parseClockMins(start), let e = parseClockMins(end) else { return nil }
        let diff = e - s
        return (diff > 0 && diff <= 600) ? diff : nil
    }

    public static func parseSleepSummary(
        _ arr: [[String: Any]]?,
        todayIso: String? = nil,
        nowHHMM: String? = nil,
        checkInHHMM: String? = nil,
        checkOutHHMM: String? = nil
    ) -> (String, String)? {
        guard let arr, !arr.isEmpty else { return nil }
        let (inM, outM, nowM) = (checkInHHMM.flatMap(parseClockMins), checkOutHHMM.flatMap(parseClockMins), nowHHMM.flatMap(parseClockMins))
        var parts: [String] = []
        var firstStart: String?
        var totalMins = 0
        var completed = 0
        for item in arr {
            if let todayIso, sleepDateKeys.contains(where: { k in
                guard let v = trimNonNull(item[k]), let d = extractDateIsoCph(v) else { return false }
                return d != todayIso
            }) { continue }
            let rawS = firstStr(item, ["startTime", "start", "from"])
            let sOpt = (todayIso != nil) ? extractTimeForToday(rawS, todayIso: todayIso!) : extractTimeHHMM(rawS)
            guard let s = sOpt, let sM = parseClockMins(s) else { continue }
            let rawE = firstStr(item, ["endTime", "end", "to"])
            let e = (todayIso != nil) ? extractTimeForToday(rawE, todayIso: todayIso!) : extractTimeHHMM(rawE)
            guard isSleepSpanValid(sM: sM, eM: e.flatMap(parseClockMins), inM: inM, outM: outM, nowM: nowM) else { continue }
            if firstStart == nil { firstStart = s }
            if let e, let mins = computeTimeSpanMinutes(start: s, end: e) {
                parts.append("\(s)-\(e) (\(formatDanishDurationMinutes(mins)))")
                totalMins += mins
                completed += 1
            } else {
                parts.append(e.map { "\(s)-\($0)" } ?? "fra \(s)")
            }
        }
        guard let firstStart, !parts.isEmpty else { return nil }
        let joined = parts.joined(separator: ", ")
        return (firstStart, completed >= 2 ? "\(joined) · i alt \(formatDanishDurationMinutes(totalMins))" : joined)
    }

    public static func pruneOldDates(_ logObj: inout LogMap, cutoffIso: String) {
        for cid in Array(logObj.keys) {
            guard var dayMap = logObj[cid] else { continue }
            for dateKey in Array(dayMap.keys) where dateKey < cutoffIso {
                dayMap.removeValue(forKey: dateKey)
            }
            if dayMap.isEmpty {
                logObj.removeValue(forKey: cid)
            } else {
                logObj[cid] = dayMap
            }
        }
    }

    private static func upsertSingleton(_ arr: inout [[String: String]], kind: String, time: String, label: String) {
        if let idx = arr.firstIndex(where: { $0["kind"] == kind }) {
            arr[idx]["time"] = time
            arr[idx]["label"] = label
            return
        }
        arr.append(["time": time, "kind": kind, "label": label])
    }

    private static func upsertCheckout(_ arr: inout [[String: String]], time: String, label: String) {
        if let idx = arr.firstIndex(where: { $0["kind"] == "checkout" }) {
            let cur = arr[idx]["label"] ?? ""
            if cur.contains("·") && !label.contains("·") { return }
            arr[idx]["time"] = time
            arr[idx]["label"] = label
            return
        }
        arr.append(["time": time, "kind": "checkout", "label": label])
    }

    private static func appendLocationIfChanged(_ arr: inout [[String: String]], time: String, label: String) {
        let lastLoc = arr.last(where: { $0["kind"] == "location" })?["label"]
        if let lastLoc, lastLoc.trimmingCharacters(in: .whitespacesAndNewlines).caseInsensitiveCompare(label.trimmingCharacters(in: .whitespacesAndNewlines)) == .orderedSame {
            return
        }
        arr.append(["time": time, "kind": "location", "label": label])
    }

    private static func appendActivityIfMissing(_ arr: inout [[String: String]], time: String, label: String) {
        if arr.contains(where: { $0["kind"] == "activity" && ($0["label"] ?? "").caseInsensitiveCompare(label) == .orderedSame }) {
            return
        }
        arr.append(["time": time, "kind": "activity", "label": label])
    }
}
