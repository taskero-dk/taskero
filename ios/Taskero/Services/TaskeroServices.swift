import Foundation

public final class TaskeroNativeServices {
    public let store: AulaSessionStore
    public let httpBridge: AulaHttpBridge
    public let ocrBridge: OcrAndPdfBridge
    public let calendarBridge: CalendarSyncBridge
    public let notifyBridge: NotificationAndWidgetBridge
    public let gateEngine: CoreMlGateEngine

    private let stateLock = NSLock()
    private let syncSemaphore = DispatchSemaphore(value: 1)
    private var foregroundActive = false
    private var backgroundActive = false
    public var onPackAckFromNotification: ((String) -> Void)?

    public init() {
        let store = AulaSessionStore()
        let httpBridge = AulaHttpBridge(store: store)
        self.store = store
        self.httpBridge = httpBridge
        self.ocrBridge = OcrAndPdfBridge(httpBridge: httpBridge)
        self.calendarBridge = CalendarSyncBridge()
        self.gateEngine = CoreMlGateEngine()
        var ackCallback: ((String) -> Void)?
        self.notifyBridge = NotificationAndWidgetBridge { actionId in
            ackCallback?(actionId)
        }
        ackCallback = { [weak self] actionId in
            self?.onPackAckFromNotification?(actionId)
        }
    }

    public var isForegroundSyncActive: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return foregroundActive
    }

    public func setForegroundSyncActive(_ active: Bool) {
        stateLock.lock()
        foregroundActive = active
        stateLock.unlock()
    }

    public var isBackgroundSyncActive: Bool {
        stateLock.lock()
        defer { stateLock.unlock() }
        return backgroundActive
    }

    public func setBackgroundSyncActive(_ active: Bool) {
        stateLock.lock()
        backgroundActive = active
        stateLock.unlock()
    }

    public func tryAcquireSyncLock(timeoutSec: TimeInterval) -> Bool {
        syncSemaphore.wait(timeout: .now() + timeoutSec) == .success
    }

    public func unlockSyncLock() {
        syncSemaphore.signal()
    }
}
