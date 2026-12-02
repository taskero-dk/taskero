import Foundation
import WidgetKit

public enum SfoTimelineMerger {
    public typealias LogMap = [String: [String: [[String: String]]]]

    public static func mergeChildDailyOverview(
        logObj: inout LogMap,
        childId: String,
        todayIso: String,
        nowHHMM: String,
        raw: [String: Any]
    ) -> Bool {
        let status = (raw["status"] as? NSNumber)?.intValue ?? -1
        let checkIn = extractTimeHHMM(raw["checkInTime"] as? String ?? "")
        let checkOut = extractTimeHHMM(raw["checkOutTime"] as? String ?? "")
        let exitWith = (raw["exitWith"] as? String)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .flatMap { (!$0.isEmpty && $0 != "null") ? $0 : nil }
        let location = parseLocation(raw["location"])
        let activity = parseSpareTimeActivity(raw["spareTimeActivity"])
        let sleep = parseSleepSummary(raw["sleepIntervals"] as? [[String: Any]])
        let isPickedUp = status == 8 || checkOut != nil

        if status == 0 && checkIn == nil && checkOut == nil && location == nil && sleep == nil && activity == nil {
            return false
        }

        var childMap = logObj[childId] ?? [:]
        var arr = childMap[todayIso] ?? []
        let before = arr

        if let checkIn {
            upsertSingleton(&arr, kind: "checkin", time: checkIn, label: "Tjekket ind")
        }
        if let location, !isPickedUp, ![0, 1, 2].contains(status) {
            appendLocationIfChanged(&arr, time: nowHHMM, label: location)
        }
        if let activity {
            appendActivityIfMissing(&arr, time: nowHHMM, label: activity)
        }
        if let sleep {
            upsertSingleton(&arr, kind: "sleep", time: sleep.0, label: "Lur \(sleep.1)")
        }
        if checkOut != nil || isPickedUp {
            let lbl = exitWith.map { "Hentet · \($0)" } ?? "Hentet"
            upsertCheckout(&arr, time: checkOut ?? nowHHMM, label: lbl)
        }

        if arr == before { return false }
        childMap[todayIso] = arr
        logObj[childId] = childMap
        return true
    }

    public static func extractTimeHHMM(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, trimmed != "null",
              let regex = try? NSRegularExpression(pattern: #"(\d{2}:\d{2})"#),
              let match = regex.firstMatch(in: trimmed, range: NSRange(trimmed.startIndex..., in: trimmed)),
              let range = Range(match.range(at: 1), in: trimmed) else {
            return nil
        }
        return String(trimmed[range])
    }

    public static func parseLocation(_ raw: Any?) -> String? {
        if let dict = raw as? [String: Any] {
            let name = (dict["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !name.isEmpty { return name }
            let desc = (dict["description"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            return desc.isEmpty ? nil : desc
        }
        if let str = raw as? String {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            return (!trimmed.isEmpty && trimmed != "null") ? trimmed : nil
        }
        return nil
    }

    public static func parseSpareTimeActivity(_ raw: Any?) -> String? {
        if let dict = raw as? [String: Any] {
            let s = extractTimeHHMM(dict["startTime"] as? String ?? "")
            let e = extractTimeHHMM(dict["endTime"] as? String ?? "")
            let span = (s != nil && e != nil) ? "\(s!)-\(e!)" : (s ?? "")
            let comment = (dict["comment"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let name = (dict["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let txt = comment.isEmpty ? name : comment
            let joined = [span, txt].filter { !$0.isEmpty }.joined(separator: " ")
            return joined.isEmpty ? nil : joined
        }
        if let str = raw as? String {
            let trimmed = str.trimmingCharacters(in: .whitespacesAndNewlines)
            return (!trimmed.isEmpty && trimmed != "null") ? trimmed : nil
        }
        return nil
    }

    public static func formatDanishDurationMinutes(_ mins: Int) -> String {
        let safe = max(0, mins)
        if safe < 60 { return "\(safe) min" }
        return safe % 60 == 0 ? "\(safe / 60) t" : "\(safe / 60) t \(safe % 60) min"
    }

    public static func computeTimeSpanMinutes(start: String, end: String) -> Int? {
        func parseClock(_ raw: String) -> Int? {
            let comps = raw.trimmingCharacters(in: .whitespacesAndNewlines)
                .replacingOccurrences(of: ".", with: ":").split(separator: ":")
            guard comps.count == 2, let h = Int(comps[0]), let m = Int(comps[1]),
                  (0...23).contains(h), (0...59).contains(m) else { return nil }
            return h * 60 + m
        }
        guard let s = parseClock(start), let e = parseClock(end) else { return nil }
        let diff = e - s
        return (diff > 0 && diff <= 600) ? diff : nil
    }

    public static func parseSleepSummary(_ arr: [[String: Any]]?) -> (String, String)? {
        guard let arr, !arr.isEmpty else { return nil }
        var parts: [String] = []
        var firstStart: String?
        var totalMins = 0
        var completed = 0
        for item in arr {
            let rawS = (item["startTime"] as? String) ?? (item["start"] as? String) ?? (item["from"] as? String) ?? ""
            guard let s = extractTimeHHMM(rawS) else { continue }
            let rawE = (item["endTime"] as? String) ?? (item["end"] as? String) ?? (item["to"] as? String) ?? ""
            let e = extractTimeHHMM(rawE)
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
    private static let cphZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!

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
