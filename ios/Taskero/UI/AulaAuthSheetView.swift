import SwiftUI
import UIKit

public enum AulaAuthMode: String {
    case oauth
    case cookie

    public static func from(rawMode: String?) -> AulaAuthMode {
        rawMode == "cookie" ? .cookie : .oauth
    }

    var switchButtonTitle: String {
        switch self {
        case .oauth: return "Web-session"
        case .cookie: return "MitID-app"
        }
    }
}

final class AulaAuthSheetModel: ObservableObject {
    @Published var mode: AulaAuthMode
    @Published var webTargetUrl: URL?
    @Published var errorBannerText: String?
    @Published var flowRunning = false

    private let services: TaskeroNativeServices
    private let onComplete: ([String: Any]) -> Void
    private var oauthAuth: AulaOAuthPkceClient?
    private var bgTaskId: UIBackgroundTaskIdentifier = .invalid
    private var cancelled = false
    private var completed = false

    init(initialMode: String, services: TaskeroNativeServices, onComplete: @escaping ([String: Any]) -> Void) {
        self.services = services
        self.onComplete = onComplete
        self.mode = AulaAuthMode.from(rawMode: initialMode)
        loadCurrentMode()
    }

    func toggleMode() {
        cancelled = true
        flowRunning = false
        endKeepAlive()
        mode = mode == .oauth ? .cookie : .oauth
        loadCurrentMode()
    }

    func cancelAndClose() {
        cancelled = true
        endKeepAlive()
        onComplete(["ok": false, "error": "Login annulleret"])
    }

    private func loadCurrentMode() {
        cancelled = false
        flowRunning = false
        errorBannerText = nil
        switch mode {
        case .oauth:
            let auth = AulaOAuthPkceClient()
            oauthAuth = auth
            webTargetUrl = URL(string: auth.createOAuthAuthorizeUrl())
        case .cookie:
            oauthAuth = nil
            webTargetUrl = URL(string: "https://www.aula.dk/portal/")
        }
    }

    func handleExternalMitId(_ urlStr: String, fallbackUrl: String? = nil, onFallbackLoad: ((URL) -> Void)? = nil) {
        beginKeepAlive()
        AulaAuthWebHelper.launchExternalMitIdApp(urlStr) { [weak self] ok in
            guard !ok else { return }
            self?.endKeepAlive()
            if let fb = fallbackUrl, let fbUrl = URL(string: fb) {
                DispatchQueue.main.async { onFallbackLoad?(fbUrl) }
            }
        }
    }

    func handleOAuthCallback(_ url: URL) {
        guard !completed, !flowRunning, let auth = oauthAuth else { return }
        flowRunning = true
        errorBannerText = nil
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            do {
                let tokens = try auth.exchangeOAuthCode(callbackUrl: url.absoluteString)
                self.services.store.saveOAuthTokens(
                    accessToken: tokens.accessToken,
                    refreshToken: tokens.refreshToken,
                    expiresInSec: tokens.expiresInSec
                )
                self.finishSuccess(mode: "oauth")
            } catch {
                DispatchQueue.main.async {
                    self.flowRunning = false
                    self.endKeepAlive()
                    self.errorBannerText = "Aula token-fejl: \(error.localizedDescription)"
                }
            }
        }
    }

    func probePortalSession() {
        guard !completed else { return }
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            guard let self else { return }
            if AulaAuthWebHelper.probePortalCookieSession(store: self.services.store, httpBridge: self.services.httpBridge) {
                self.finishSuccess(mode: "cookie")
            }
        }
    }

    private func finishSuccess(mode: String) {
        completed = true
        services.store.clearReauthNotified()
        services.notifyBridge.dismissSessionExpiredNotification()
        services.notifyBridge.dismissMitIdApprovedReturnNotification()
        endKeepAlive()
        DispatchQueue.main.async {
            if UIApplication.shared.applicationState != .active {
                self.services.notifyBridge.postMitIdApprovedReturnNotification()
            }
            self.onComplete(["ok": true, "authMode": mode])
        }
    }

    private func beginKeepAlive() {
        DispatchQueue.main.async {
            guard self.bgTaskId == .invalid else { return }
            self.bgTaskId = UIApplication.shared.beginBackgroundTask(withName: "TaskeroMitIDAuth") { [weak self] in
                self?.endKeepAlive()
            }
        }
    }

    private func endKeepAlive() {
        DispatchQueue.main.async {
            guard self.bgTaskId != .invalid else { return }
            UIApplication.shared.endBackgroundTask(self.bgTaskId)
            self.bgTaskId = .invalid
        }
    }
}

struct AulaAuthSheetView: View {
    @StateObject var model: AulaAuthSheetModel

    init(initialMode: String, services: TaskeroNativeServices, onComplete: @escaping ([String: Any]) -> Void) {
        _model = StateObject(wrappedValue: AulaAuthSheetModel(initialMode: initialMode, services: services, onComplete: onComplete))
    }

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Text("Aula MitID-login")
                    .font(.headline)
                Spacer()
                Button(model.mode.switchButtonTitle) { model.toggleMode() }
                    .font(.caption.weight(.bold))
                Button("Luk") { model.cancelAndClose() }
                    .font(.caption.weight(.bold))
                    .padding(.leading, 8)
            }
            .padding()
            .background(Color(.secondarySystemBackground))

            if let errorText = model.errorBannerText {
                Text(errorText)
                    .font(.footnote)
                    .foregroundStyle(Color.red)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal)
                    .padding(.vertical, 8)
                    .background(Color.red.opacity(0.08))
            }

            AuthWebViewRepresentable(
                targetUrl: model.webTargetUrl,
                isPortalMode: model.mode == .cookie,
                httpBridge: TaskeroServicesContainer.shared.services.httpBridge,
                onOAuthCallback: { model.handleOAuthCallback($0) },
                onPortalLoaded: { model.probePortalSession() },
                onExternalMitId: { switchUrl, fallbackUrl, loadFallback in
                    model.handleExternalMitId(switchUrl, fallbackUrl: fallbackUrl, onFallbackLoad: loadFallback)
                }
            )
        }
    }
}
