import BackgroundTasks
import Foundation

public final class BackgroundSyncManager {
    public static let sfoRefreshTaskId = "dk.taskero.app.sfo-refresh"
    public static let overnightSyncTaskId = "dk.taskero.app.overnight-sync"

    private let services: TaskeroNativeServices
    private let onBackgroundCompleted: () -> Void
    private var registered = false

    public init(services: TaskeroNativeServices, onBackgroundCompleted: @escaping () -> Void) {
        self.services = services
        self.onBackgroundCompleted = onBackgroundCompleted
    }

    public func registerTasks() {
        guard !registered else { return }
        registered = true

        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.sfoRefreshTaskId, using: nil) { [weak self] task in
            guard let refreshTask = task as? BGAppRefreshTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self?.handleSfoRefresh(task: refreshTask)
        }

        BGTaskScheduler.shared.register(forTaskWithIdentifier: Self.overnightSyncTaskId, using: nil) { [weak self] task in
            guard let processingTask = task as? BGProcessingTask else {
                task.setTaskCompleted(success: false)
                return
            }
            self?.handleOvernightSync(task: processingTask)
        }
    }

    public func configureBackgroundSync(enabled: Bool) {
        services.store.setBackgroundSyncEnabled(enabled)
        if !enabled {
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.sfoRefreshTaskId)
            BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: Self.overnightSyncTaskId)
            return
        }
        scheduleSfoRefresh()
        scheduleOvernightSync()
    }

    public func scheduleIfEnabled() {
        guard services.store.isBackgroundSyncEnabled() else { return }
        scheduleSfoRefresh()
        scheduleOvernightSync()
    }

    public static func nextSfoRefreshInterval(now: Date = Date()) -> TimeInterval {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Europe/Copenhagen") ?? TimeZone(secondsFromGMT: 3600)!
        let comps = cal.dateComponents([.weekday, .hour, .minute], from: now)
        let weekday = comps.weekday ?? 1
        let mins = (comps.hour ?? 0) * 60 + (comps.minute ?? 0)
        let startOfDay = cal.startOfDay(for: now)

        func nextWeekdayOpen(from base: Date) -> Date {
            let baseStart = cal.startOfDay(for: base)
            let w = cal.component(.weekday, from: base)
            if w != 1 && w != 7,
               let openToday = cal.date(byAdding: .minute, value: 7 * 60 + 5, to: baseStart),
               base < openToday {
                return openToday
            }
            for offset in 1...7 {
                guard let day = cal.date(byAdding: .day, value: offset, to: baseStart) else { continue }
                let dw = cal.component(.weekday, from: day)
                if dw != 1 && dw != 7,
                   let open = cal.date(byAdding: .minute, value: 7 * 60 + 5, to: day) {
                    return open
                }
            }
            return base.addingTimeInterval(15 * 60)
        }

        if weekday == 1 || weekday == 7 || mins > 17 * 60 + 45 {
            return max(60, nextWeekdayOpen(from: now).timeIntervalSince(now))
        }
        if mins < 7 * 60 {
            if let openToday = cal.date(byAdding: .minute, value: 7 * 60 + 5, to: startOfDay) {
                return max(60, openToday.timeIntervalSince(now))
            }
        }
        if mins < 12 * 60 {
            if let noonAt = cal.date(byAdding: .minute, value: 12 * 60, to: startOfDay) {
                return min(900, max(60, noonAt.timeIntervalSince(now)))
            }
            return 900
        }
        if let closeAt = cal.date(byAdding: .minute, value: 17 * 60 + 45, to: startOfDay),
           now.addingTimeInterval(600) <= closeAt {
            return 600
        }
        return max(60, nextWeekdayOpen(from: now).timeIntervalSince(now))
    }

    private func scheduleSfoRefresh() {
        let req = BGAppRefreshTaskRequest(identifier: Self.sfoRefreshTaskId)
        req.earliestBeginDate = Date(timeIntervalSinceNow: Self.nextSfoRefreshInterval())
        try? BGTaskScheduler.shared.submit(req)
    }

    private func scheduleOvernightSync() {
        let req = BGProcessingTaskRequest(identifier: Self.overnightSyncTaskId)
        req.requiresNetworkConnectivity = true
        req.requiresExternalPower = true
        req.earliestBeginDate = Date(timeIntervalSinceNow: 3 * 3600)
        try? BGTaskScheduler.shared.submit(req)
    }

    private func handleSfoRefresh(task: BGAppRefreshTask) {
        scheduleIfEnabled()
        let workItem = DispatchWorkItem { [weak self] in
            guard let self else {
                task.setTaskCompleted(success: false)
                return
            }
            let updated = SfoPresencePoller.runOnce(services: self.services)
            _ = BetaFeedbackReminderNotifier.maybeNotifyInBackground(services: self.services)
            if updated { self.onBackgroundCompleted() }
            task.setTaskCompleted(success: true)
        }
        task.expirationHandler = {
            workItem.cancel()
        }
        DispatchQueue.global(qos: .utility).async(execute: workItem)
    }

    private func handleOvernightSync(task: BGProcessingTask) {
        scheduleIfEnabled()
        let runner = HeadlessSyncWebViewRunner()
        task.expirationHandler = {
            runner.cancel()
        }
        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let self else {
                task.setTaskCompleted(success: false)
                return
            }
            let store = self.services.store
            guard store.isBackgroundSyncEnabled(),
                  store.isConnected(),
                  SfoPresencePoller.refreshEntitlementIfNeeded(store: store, http: self.services.httpBridge),
                  !self.services.isForegroundSyncActive,
                  self.services.tryAcquireSyncLock(timeoutSec: 2) else {
                task.setTaskCompleted(success: true)
                return
            }
            defer {
                self.services.setBackgroundSyncActive(false)
                self.services.unlockSyncLock()
            }
            guard !self.services.isForegroundSyncActive else {
                task.setTaskCompleted(success: true)
                return
            }
            self.services.setBackgroundSyncActive(true)
            let res = runner.run(services: self.services, timeoutSec: 45)
            if res.status == "synced" {
                store.clearReauthNotified()
                self.onBackgroundCompleted()
            } else if res.status == "auth_expired", store.shouldNotifyReauthNeeded() {
                self.services.notifyBridge.postSessionExpiredNotification()
            }
            task.setTaskCompleted(success: res.status == "synced" || res.status == "skipped")
        }
    }
}
