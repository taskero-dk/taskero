import Foundation
import UserNotifications
import WidgetKit

public final class NotificationAndWidgetBridge: NSObject, UNUserNotificationCenterDelegate {
    public static let packCategoryId = "TASKERO_PACK"
    public static let packActionId = "PAK_DONE"
    public static let doneCategoryId = "TASKERO_DONE"
    public static let doneActionId = "TASK_DONE"
    public static let seenCategoryId = "TASKERO_SEEN"
    public static let seenActionId = "INFO_SEEN"
    private static let handledActionIds: Set<String> = [packActionId, doneActionId, seenActionId]
    private static let mitIdReturnNotificationId = "taskero_mitid_return"
    private static let reauthNotificationId = "taskero_reauth_needed"

    private let onPackAck: (String) -> Void
    private let onBetaFeedbackTap: (() -> Void)?

    public init(onPackAck: @escaping (String) -> Void, onBetaFeedbackTap: (() -> Void)? = nil) {
        self.onPackAck = onPackAck
        self.onBetaFeedbackTap = onBetaFeedbackTap
        super.init()
    }

    public func registerCategoriesAndDelegate() {
        let specs: [(catId: String, actId: String, title: String)] = [
            (Self.packCategoryId, Self.packActionId, "Pakket ✓"),
            (Self.doneCategoryId, Self.doneActionId, "Udført ✓"),
            (Self.seenCategoryId, Self.seenActionId, "Set ✓")
        ]
        let categories = Set(specs.map { spec in
            let action = UNNotificationAction(identifier: spec.actId, title: spec.title, options: [])
            return UNNotificationCategory(identifier: spec.catId, actions: [action], intentIdentifiers: [], options: [])
        })
        let center = UNUserNotificationCenter.current()
        center.setNotificationCategories(categories)
        center.delegate = self
    }

    public static func resolveCategoryIdentifier(_ args: [String: Any]) -> String {
        if let kind = (args["completionKind"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased() {
            switch kind {
            case "set": return seenCategoryId
            case "udfoert", "udført": return doneCategoryId
            case "pakket": return packCategoryId
            default: break
            }
        }
        let combined = "\(args["title"] as? String ?? "") \(args["body"] as? String ?? "")".lowercased()
        if combined.contains("godt at vide") || combined.contains("📌") || combined.contains("aflyst") || combined.contains("ændring") {
            return seenCategoryId
        }
        if combined.contains("husk inden") || combined.contains("📋") || combined.contains("betal") || combined.contains("mobilepay") || combined.contains("svarfrist") || combined.contains("lektier") {
            return doneCategoryId
        }
        return packCategoryId
    }

    public func hasNotificationPermission() -> Bool {
        let sem = DispatchSemaphore(value: 0)
        var granted = false
        UNUserNotificationCenter.current().getNotificationSettings { settings in
            granted = settings.authorizationStatus == .authorized || settings.authorizationStatus == .provisional
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 2)
        return granted
    }

    public func requestNotificationPermission() async -> Bool {
        (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge])) ?? false
    }

    public func postPackNotification(_ args: [String: Any]) -> [String: Any] {
        guard hasNotificationPermission() else {
            return ["ok": false, "error": "Manglende notifikationstilladelse"]
        }
        let idKey = args["id"] as? String ?? "taskero-1"
        let title = args["title"] as? String ?? "Taskero"
        let body = args["body"] as? String ?? "Husk i tasken til i morgen"
        let actionId = (args["actionId"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? idKey

        let content = UNMutableNotificationContent()
        content.title = title
        content.body = body
        content.sound = .default
        content.categoryIdentifier = Self.resolveCategoryIdentifier(args)
        content.userInfo = ["actionId": actionId]

        let req = UNNotificationRequest(
            identifier: "taskero_pack_\(idKey)",
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: 1, repeats: false)
        )
        UNUserNotificationCenter.current().add(req)
        return ["ok": true]
    }

    public func postMitIdApprovedReturnNotification() {
        guard hasNotificationPermission() else { return }
        let content = UNMutableNotificationContent()
        content.title = "✓ MitID godkendt"
        content.body = "Tryk her for at åbne Taskero og synkronisere Aula."
        content.sound = .default
        content.interruptionLevel = .timeSensitive
        let req = UNNotificationRequest(identifier: Self.mitIdReturnNotificationId, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    public func dismissMitIdApprovedReturnNotification() {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.mitIdReturnNotificationId])
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [Self.mitIdReturnNotificationId])
    }

    public func postSessionExpiredNotification() {
        guard hasNotificationPermission() else { return }
        let content = UNMutableNotificationContent()
        content.title = "🔑 Aula-session udløbet"
        content.body = "Tryk for at logge ind med MitID igen, så Taskero kan synkronisere."
        content.sound = .default
        let req = UNNotificationRequest(identifier: Self.reauthNotificationId, content: content, trigger: nil)
        UNUserNotificationCenter.current().add(req)
    }

    public func dismissSessionExpiredNotification() {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [Self.reauthNotificationId])
    }

    public func updateHomeWidget(_ args: [String: Any]) {
        let headline = args["headline"] as? String ?? "Taskero · Forbered i morgen"
        let subline = args["subline"] as? String ?? "Skoletaske + Ro"
        let presenceLine = args["presenceLine"] as? String ?? "Åbn appen for Aula-synk"
        let pendingCount = (args["pendingCount"] as? NSNumber)?.intValue ?? 0
        let rawItems = args["items"] as? [[String: Any]] ?? []
        let items = rawItems.compactMap { row -> WidgetChecklistItem? in
            guard let id = row["id"] as? String, let label = row["label"] as? String else { return nil }
            return WidgetChecklistItem(id: id, label: label, done: row["done"] as? Bool ?? false)
        }
        let payload = WidgetPayload(
            headline: headline,
            subline: subline,
            presenceLine: presenceLine,
            pendingCount: pendingCount,
            items: items
        )
        TaskeroAppGroup.saveWidgetPayload(payload)
        WidgetCenter.shared.reloadAllTimelines()
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        willPresent notification: UNNotification,
        withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        completionHandler([.banner, .sound, .list])
    }

    public func userNotificationCenter(
        _ center: UNUserNotificationCenter,
        didReceive response: UNNotificationResponse,
        withCompletionHandler completionHandler: @escaping () -> Void
    ) {
        let info = response.notification.request.content.userInfo
        if info["openBetaFeedbackPrompt"] as? Bool == true {
            onBetaFeedbackTap?()
        } else if Self.handledActionIds.contains(response.actionIdentifier),
           let actionId = info["actionId"] as? String,
           !actionId.isEmpty {
            TaskeroAppGroup.markWidgetItemDone(actionId: actionId)
            WidgetCenter.shared.reloadAllTimelines()
            onPackAck(actionId)
        }
        completionHandler()
    }
}
