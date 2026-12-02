import SwiftUI
import UIKit

final class TaskeroAppDelegate: NSObject, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let container = TaskeroServicesContainer.shared
        container.services.notifyBridge.registerCategoriesAndDelegate()
        container.bgSyncManager.registerTasks()
        return true
    }
}

@main
struct TaskeroApp: App {
    @UIApplicationDelegateAdaptor(TaskeroAppDelegate.self) private var appDelegate
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var hostController = TaskeroWebHostController()

    var body: some Scene {
        WindowGroup {
            TaskeroWebViewRepresentable(controller: hostController)
                .ignoresSafeArea()
                .preferredColorScheme(hostController.isDark ? .dark : .light)
                .sheet(item: $hostController.authSheet) { req in
                    AulaAuthSheetView(
                        initialMode: req.mode,
                        services: TaskeroServicesContainer.shared.services,
                        onComplete: req.completion
                    )
                }
                .sheet(item: $hostController.cameraSheet) { req in
                    CameraPickerSheet(onFinish: req.completion)
                }
                .sheet(item: $hostController.attachmentPreview) { item in
                    QuickLookPreviewSheet(fileUrl: item.url)
                }
                .onOpenURL { url in
                    hostController.handleIncomingUrl(url)
                }
                .onChange(of: scenePhase) { _, phase in
                    if phase == .background {
                        TaskeroServicesContainer.shared.bgSyncManager.scheduleIfEnabled()
                    } else if phase == .active {
                        TaskeroServicesContainer.shared.services.notifyBridge.dismissMitIdApprovedReturnNotification()
                        hostController.flushPendingShareIfReady()
                        hostController.notifyAuthResumeIfActive()
                    }
                }
        }
    }
}
