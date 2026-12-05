import Foundation
import WidgetKit

public enum SfoTimelineMerger {
    public typealias LogMap = [String: [String: [[String: String]]]]
    fileprivate static let cphZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!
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
        if let d1 = extractDateIsoCph(raw["date"] as? String ?? ""), d1 != todayIso { return false }
        if let d2 = extractDateIsoCph(raw["byDate"] as? String ?? ""), d2 != todayIso { return false }

        let status = (raw["status"] as? NSNumber)?.intValue ?? -1
        let statusStr = (raw["status"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        let isSickFlag = (raw["isSick"] as? Bool == true) || (raw["sick"] as? Bool == true) || statusStr == "syg" || statusStr == "sygemeldt"
        if [0, 1, 2, 9].contains(status) || isSickFlag {
            guard [1, 2, 9].contains(status) || isSickFlag,
                  var childMap = logObj[childId], var arr = childMap[todayIso],
                  !arr.contains(where: { $0["kind"] == "checkout" }) else { return false }
            let beforeCount = arr.count
            arr.removeAll { ["checkin", "location", "sleep"].contains($0["kind"] ?? "") }
            if arr.count == beforeCount { return false }
            if arr.isEmpty { childMap.removeValue(forKey: todayIso) } else { childMap[todayIso] = arr }
            logObj[childId] = childMap
            return true
        }

        let checkIn = extractTimeForToday(raw["checkInTime"] as? String ?? "", todayIso: todayIso)
        let checkOut = extractTimeForToday(raw["checkOutTime"] as? String ?? "", todayIso: todayIso)
        let exitWith = trimNonNull(raw["exitWith"])
        let location = parseLocation(raw["location"])
        let activity = parseSpareTimeActivity(raw["spareTimeActivity"])
        let sleep = parseSleepSummary(raw["sleepIntervals"] as? [[String: Any]], todayIso: todayIso, nowHHMM: nowHHMM, checkInHHMM: checkIn, checkOutHHMM: checkOut)
        let isPickedUp = status == 8 || checkOut != nil

        var childMap = logObj[childId] ?? [:]
        var arr = childMap[todayIso] ?? []
        let before = arr

        if let checkIn { upsertSingleton(&arr, kind: "checkin", time: checkIn, label: "Tjekket ind") }
        if let location, !isPickedUp { appendLocationIfChanged(&arr, time: nowHHMM, label: location) }
        if let activity { appendActivityIfMissing(&arr, time: nowHHMM, label: activity) }
        if let sleep { upsertSingleton(&arr, kind: "sleep", time: sleep.0, label: "Lur \(sleep.1)") }
        if checkOut != nil || isPickedUp { upsertCheckout(&arr, time: checkOut ?? nowHHMM, label: exitWith.map { "Hentet · \($0)" } ?? "Hentet") }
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

public enum SfoPresencePoller {
    private static let cphZone = SfoTimelineMerger.cphZone
    private static let pollLock = NSLock()
    private static var lastPollMs: Int64 = 0

    public static func pollIfStale(
        services: TaskeroNativeServices,
        minIntervalMs: Int64 = 180_000,
        now: Date = Date()
    ) -> Bool {
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        pollLock.lock()
        if minIntervalMs > 0 && nowMs - lastPollMs < minIntervalMs {
            pollLock.unlock()
            return false
        }
        lastPollMs = nowMs
        pollLock.unlock()
        return runOnce(services: services, now: now)
    }

    public static func refreshEntitlementIfNeeded(store: AulaSessionStore, http: AulaHttpBridge, now: Date = Date()) -> Bool {
        guard let acctToken = store.getTaskeroAccountToken(), !acctToken.isEmpty else { return false }
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        if nowMs - store.getTaskeroEntitlementCheckedMs() <= 6 * 3_600_000 && store.hasValidTaskeroEntitlement(nowMs: nowMs) {
            return true
        }
        let entRes = http.performTextRequest(
            rawUrl: "https://taskero.dk/api/auth/entitlement",
            method: "GET",
            customHeaders: ["Authorization": "Bearer \(acctToken)"],
            body: nil,
            attachAulaToken: false,
            allowRetry: false
        )
        if entRes.status == 401 {
            store.clearTaskeroAccount()
            return false
        }
        if entRes.status == 200,
           let json = try? JSONSerialization.jsonObject(with: Data(entRes.bodyText.utf8)) as? [String: Any],
           let ent = json["entitlement"] as? [String: Any] {
            let active = ent["active"] as? Bool ?? false
            let expIso = ent["expiresAt"] as? String ?? ""
            let expMs = CalendarEventMapper.parseIsoDate(expIso).map { Int64($0.timeIntervalSince1970 * 1000) } ?? 0
            store.saveTaskeroAccount([
                "token": acctToken,
                "email": ent["email"] as? String ?? "",
                "plan": ent["plan"] as? String ?? "trial_5d",
                "planLabel": ent["planLabel"] as? String ?? "",
                "expiresAt": expIso,
                "expiresAtMs": active ? expMs : 0,
                "quotedProRataDkk": (ent["quotedProRataDkk"] as? NSNumber)?.intValue ?? 87,
                "active": active,
                "checkedAtMs": nowMs
            ])
        }
        return store.hasValidTaskeroEntitlement(nowMs: nowMs)
    }

    public static func runOnce(services: TaskeroNativeServices, now: Date = Date()) -> Bool {
        let store = services.store
        guard store.isBackgroundSyncEnabled(), store.isConnected(),
              refreshEntitlementIfNeeded(store: store, http: services.httpBridge, now: now) else {
            return false
        }

        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = cphZone
        let comps = cal.dateComponents([.weekday, .hour, .minute, .year, .month, .day], from: now)
        let weekday = comps.weekday ?? 1
        if weekday == 1 || weekday == 7 { return false }
        let mins = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
        guard (7 * 60)...(17 * 60 + 45) ~= mins else { return false }

        guard let stateRaw = store.readAppStateJson(),
              let stateObj = try? JSONSerialization.jsonObject(with: Data(stateRaw.utf8)) as? [String: Any],
              let children = stateObj["children"] as? [[String: Any]], !children.isEmpty else {
            return false
        }
        let sessionVer = (stateObj["session"] as? [String: Any])?["lastApiVersion"] as? Int ?? 25
        let apiVer = max(22, sessionVer)

        let isoFmt = DateFormatter()
        isoFmt.calendar = cal
        isoFmt.timeZone = cphZone
        isoFmt.dateFormat = "yyyy-MM-dd"
        let todayIso = isoFmt.string(from: now)
        let cutoffDate = cal.date(byAdding: .day, value: -16, to: now) ?? now
        let cutoffIso = isoFmt.string(from: cutoffDate)
        let hhmm = String(format: "%02d:%02d", comps.hour ?? 0, comps.minute ?? 0)

        var logObj: SfoTimelineMerger.LogMap = [:]
        if let rawLog = store.readSfoLogJson(),
           let parsed = try? JSONSerialization.jsonObject(with: Data(rawLog.utf8)) as? SfoTimelineMerger.LogMap {
            logObj = parsed
        }
        SfoTimelineMerger.pruneOldDates(&logObj, cutoffIso: cutoffIso)

        var changed = false
        for child in children {
            let cid = (child["id"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard !cid.isEmpty else { continue }
            let encoded = HttpSessionHelper.urlEnc(cid)
            let res = services.httpBridge.performTextRequest(
                rawUrl: "https://www.aula.dk/api/v\(apiVer)/?method=presence.getDailyOverview&childIds[]=\(encoded)",
                method: "GET",
                attachAulaToken: true
            )
            guard (200...299).contains(res.status),
                  let json = try? JSONSerialization.jsonObject(with: Data(res.bodyText.utf8)) as? [String: Any],
                  let dataArr = json["data"] as? [[String: Any]],
                  let item = dataArr.first else {
                continue
            }
            if SfoTimelineMerger.mergeChildDailyOverview(logObj: &logObj, childId: cid, todayIso: todayIso, nowHHMM: hhmm, raw: item) {
                changed = true
            }
        }

        if changed, let encoded = try? JSONSerialization.data(withJSONObject: logObj),
           let str = String(data: encoded, encoding: .utf8) {
            store.writeSfoLogJson(str)
            WidgetCenter.shared.reloadAllTimelines()
            return true
        }
        return false
    }
}
