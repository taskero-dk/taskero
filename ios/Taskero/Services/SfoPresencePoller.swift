import Foundation
import WidgetKit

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
        guard let acctToken = store.getTaskeroAccountToken(), !acctToken.isEmpty else { return true }
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        if nowMs - store.getTaskeroEntitlementCheckedMs() <= 6 * 3_600_000 {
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
            return true
        }
        if entRes.status == 200,
           let json = try? JSONSerialization.jsonObject(with: Data(entRes.bodyText.utf8)) as? [String: Any],
           let ent = json["entitlement"] as? [String: Any] {
            let expIso = ent["expiresAt"] as? String ?? ""
            let expMs = CalendarEventMapper.parseIsoDate(expIso).map { Int64($0.timeIntervalSince1970 * 1000) } ?? 0
            store.saveTaskeroAccount([
                "token": acctToken,
                "email": ent["email"] as? String ?? "",
                "plan": ent["plan"] as? String ?? "free",
                "planLabel": ent["planLabel"] as? String ?? "Gratis",
                "expiresAt": expIso,
                "expiresAtMs": expMs,
                "quotedProRataDkk": 0,
                "active": true,
                "checkedAtMs": nowMs
            ])
        }
        return true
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
