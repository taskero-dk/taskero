import Foundation
import UserNotifications

/// Local twice-weekly beta/pioneer feedback reminder notification scheduler for iOS (parity with Android).
public enum BetaFeedbackReminderNotifier {
    public static let notificationId = "taskero_beta_feedback_reminder"
    public static let eventOpenPrompt = "open_beta_feedback_prompt"
    public static let firstInstallGraceMs: Int64 = 24 * 3_600_000
    public static let cadenceMs: Int64 = 84 * 3_600_000
    public static let calmStartHour = 15
    public static let calmEndHourExcl = 21

    public static let notificationTitle = "🧪 Ugens hurtige beta-tjek (1 tryk)"
    public static let notificationBody = "Tryk her for at sende et anonymiseret snapshot af ugens Aula-data."

    private static let copenhagenZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!

    public static func shouldPostReminder(
        isBetaOrPioneer: Bool,
        hasAulaSession: Bool,
        notificationsPermitted: Bool,
        firstSeenAtMs: Int64,
        lastPromptedAtMs: Int64,
        lastSubmittedAtMs: Int64,
        nowMs: Int64,
        copenhagenHour: Int
    ) -> Bool {
        guard isBetaOrPioneer, hasAulaSession, notificationsPermitted else { return false }
        guard firstSeenAtMs > 0, nowMs - firstSeenAtMs >= firstInstallGraceMs else { return false }
        if lastPromptedAtMs > 0, nowMs - lastPromptedAtMs < cadenceMs { return false }
        if lastSubmittedAtMs > 0, nowMs - lastSubmittedAtMs < cadenceMs { return false }
        return copenhagenHour >= calmStartHour && copenhagenHour < calmEndHourExcl
    }

    public static func copenhagenHour(for nowMs: Int64) -> Int {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = copenhagenZone
        return cal.component(.hour, from: Date(timeIntervalSince1970: Double(nowMs) / 1000.0))
    }

    public static func maybeNotifyInBackground(
        services: TaskeroNativeServices,
        nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) -> Bool {
        let store = services.store
        let isBeta = store.isBetaOrPioneerAccount()
        let hasSession = store.getStatusDict()["connected"] as? Bool ?? false
        guard isBeta, hasSession else { return false }

        let firstSeen = store.ensureBetaFeedbackFirstSeen(nowMs: nowMs)
        let permitted = services.notifyBridge.hasNotificationPermission()
        guard shouldPostReminder(
            isBetaOrPioneer: isBeta,
            hasAulaSession: hasSession,
            notificationsPermitted: permitted,
            firstSeenAtMs: firstSeen,
            lastPromptedAtMs: store.getBetaFeedbackLastPromptedAtMs(),
            lastSubmittedAtMs: store.getBetaFeedbackLastSubmittedAtMs(),
            nowMs: nowMs,
            copenhagenHour: copenhagenHour(for: nowMs)
        ) else {
            return false
        }

        let content = UNMutableNotificationContent()
        content.title = notificationTitle
        content.body = notificationBody
        content.sound = .default
        content.userInfo = ["openBetaFeedbackPrompt": true]

        let req = UNNotificationRequest(identifier: notificationId, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
        store.setBetaFeedbackLastPromptedAtMs(nowMs)
        return true
    }

    public static func recordSubmitted(
        services: TaskeroNativeServices,
        nowMs: Int64 = Int64(Date().timeIntervalSince1970 * 1000)
    ) {
        services.store.recordBetaFeedbackSubmitted(nowMs: nowMs)
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [notificationId])
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [notificationId])
    }
}
