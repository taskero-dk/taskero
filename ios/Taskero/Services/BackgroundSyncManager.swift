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

    private func scheduleSfoRefresh() {
        let req = BGAppRefreshTaskRequest(identifier: Self.sfoRefreshTaskId)
        req.earliestBeginDate = Date(timeIntervalSinceNow: 15 * 60)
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
