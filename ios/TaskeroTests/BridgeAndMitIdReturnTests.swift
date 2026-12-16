import UIKit
import XCTest
@testable import Taskero

final class BridgeAndMitIdReturnTests: XCTestCase {
    func testDeviceAndLlmInfoMatchesSchemaAndAppleDefaults() throws {
        let sixGbBytes: UInt64 = 6 * 1024 * 1024 * 1024
        let dict = TaskeroBridgeDispatcher.buildDeviceAndLlmInfoDict(
            model: "iPhone",
            osMajorVersion: 17,
            physicalMemoryBytes: sixGbBytes
        )
        XCTAssertTrue(JSONSerialization.isValidJSONObject(dict))

        let data = try JSONSerialization.data(withJSONObject: dict)
        let parsed = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        XCTAssertEqual(parsed["manufacturer"] as? String, "Apple")
        XCTAssertEqual(parsed["model"] as? String, "iPhone")
        XCTAssertEqual(parsed["sdkInt"] as? Int, 17)
        XCTAssertEqual(parsed["totalMemMb"] as? Int, 6144)
        XCTAssertTrue(parsed["activeModelKey"] is NSNull)
        XCTAssertEqual(parsed["modelFormat"] as? String, "none")
        XCTAssertEqual(parsed["backend"] as? String, "none")
        XCTAssertEqual(parsed["gpuInitFailed"] as? Bool, false)
        XCTAssertTrue(parsed["gpuInitError"] is NSNull)
        XCTAssertTrue(parsed["lastInitMs"] is NSNull)
        XCTAssertTrue(parsed["lastError"] is NSNull)
    }

    func testDispatcherNoOpsAndroidOtaAndLlmMethodsSafely() {
        let services = TaskeroNativeServices()
        let dispatcher = TaskeroBridgeDispatcher(services: services, uiHost: nil, webViewProvider: { nil })

        let promptRes = dispatcher.executeSyncMethod(method: "runLocalGemmaPrompt", args: ["prompt": "test"]) as? [String: Any]
        XCTAssertEqual(promptRes?["available"] as? Bool, false)

        let pickRes = dispatcher.executeSyncMethod(method: "pickLocalGemmaModel", args: [:]) as? [String: Any]
        XCTAssertEqual(pickRes?["ok"] as? Bool, false)

        let dlRes = dispatcher.executeSyncMethod(method: "startGemmaModelDownload", args: [:]) as? [String: Any]
        XCTAssertEqual(dlRes?["ok"] as? Bool, false)

        for method in ["getAppUpdateStatus", "checkAppUpdate", "downloadAndInstallAppUpdate", "installDownloadedAppUpdate"] {
            let ota = dispatcher.executeSyncMethod(method: method, args: [:]) as? [String: Any]
            XCTAssertEqual(ota?["state"] as? String, "idle", "Expected idle state for \(method)")
            XCTAssertEqual(ota?["canInstallPackages"] as? Bool, false)
            XCTAssertEqual(ota?["hasDownloadedApk"] as? Bool, false)
            XCTAssertNil(ota?["error"] as? String)
        }

        let devInfo = dispatcher.executeSyncMethod(method: "getDeviceInfo", args: [:]) as? [String: Any]
        XCTAssertEqual(devInfo?["platform"] as? String, "ios")
        XCTAssertEqual(devInfo?["appVersion"] as? String, "0.3.23")
        XCTAssertEqual(devInfo?["versionCode"] as? Int, 63)
    }

    func testBetaFeedbackReminderNotifierAndDispatcherParity() {
        let nowMs: Int64 = 1_796_655_600_000
        let dayMs: Int64 = 24 * 3_600_000
        let cphHour = 17
        XCTAssertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer: false, hasAulaSession: true, notificationsPermitted: true,
                firstSeenAtMs: nowMs - 2 * dayMs, lastPromptedAtMs: 0, lastSubmittedAtMs: 0,
                nowMs: nowMs, copenhagenHour: cphHour
            )
        )
        XCTAssertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer: true, hasAulaSession: true, notificationsPermitted: true,
                firstSeenAtMs: nowMs - 3_600_000, lastPromptedAtMs: 0, lastSubmittedAtMs: 0,
                nowMs: nowMs, copenhagenHour: cphHour
            )
        )
        XCTAssertFalse(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer: true, hasAulaSession: true, notificationsPermitted: true,
                firstSeenAtMs: nowMs - 5 * dayMs, lastPromptedAtMs: 0, lastSubmittedAtMs: 0,
                nowMs: nowMs, copenhagenHour: 11
            )
        )
        XCTAssertTrue(
            BetaFeedbackReminderNotifier.shouldPostReminder(
                isBetaOrPioneer: true, hasAulaSession: true, notificationsPermitted: true,
                firstSeenAtMs: nowMs - 5 * dayMs, lastPromptedAtMs: nowMs - 85 * 3_600_000, lastSubmittedAtMs: 0,
                nowMs: nowMs, copenhagenHour: cphHour
            )
        )

        let services = TaskeroNativeServices()
        let dispatcher = TaskeroBridgeDispatcher(services: services, uiHost: nil, webViewProvider: { nil })
        services.store.setPendingBetaFeedbackPrompt(true)
        XCTAssertEqual(dispatcher.executeSyncMethod(method: "consumePendingBetaFeedbackPrompt", args: [:]) as? Bool, true)
        XCTAssertEqual(dispatcher.executeSyncMethod(method: "consumePendingBetaFeedbackPrompt", args: [:]) as? Bool, false)
        XCTAssertEqual(dispatcher.executeSyncMethod(method: "recordBetaFeedbackSubmitted", args: [:]) as? Bool, true)
        XCTAssertGreaterThan(services.store.getBetaFeedbackLastSubmittedAtMs(), 0)
    }

    func testMitIdAppSwitchRewritesBrowserCallbackParamsToTaskeroReturn() {
        let encodedReturn = "taskero%3A%2F%2Fmitid-return"

        let appswitch = MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(
            "https://appswitch.mitid.dk?ticket=abc%2B1&returnUrl=googlechromes%3A%2F%2F"
        )
        XCTAssertEqual(appswitch, "https://appswitch.mitid.dk?ticket=abc%2B1&returnUrl=\(encodedReturn)")

        let redirectParam = MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(
            "https://appswitch.mitid.dk/?ticket=xyz&redirectUrl=https%3A%2F%2Fnemlog-in.mitid.dk%2Fback"
        )
        XCTAssertEqual(redirectParam, "https://appswitch.mitid.dk/?ticket=xyz&redirectUrl=\(encodedReturn)")

        let dynamicLink = "https://appswitchmitid.page.link/?link=https%3A%2F%2Fappswitch.mitid.dk%3Fticket%3Dt2%26returnUrl%3Dcom.apple.mobilesafari%253A%252F%252F&afl=https%3A%2F%2Fnemlog-in.mitid.dk%2Flogin"
        XCTAssertEqual(
            MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl(dynamicLink),
            "https://appswitch.mitid.dk?ticket=t2&returnUrl=\(encodedReturn)"
        )
        XCTAssertEqual(MitIdAppSwitchHelper.extractFallbackUrl(dynamicLink), "https://nemlog-in.mitid.dk/login")

        let mitIdScheme = MitIdAppSwitchHelper.extractAndRewriteMitIdAppSwitchUrl("mitid-app://authenticate?ticket=tok123")
        XCTAssertEqual(mitIdScheme, "mitid-app://authenticate?ticket=tok123&returnUrl=\(encodedReturn)")

        XCTAssertTrue(MitIdAppSwitchHelper.isTaskeroReturnUri("taskero://mitid-return"))
        XCTAssertTrue(MitIdAppSwitchHelper.isTaskeroReturnUri("taskero://mitid-return?ok=1"))
        XCTAssertTrue(MitIdAppSwitchHelper.isTaskeroReturnUri("https://taskero.dk/mitid-return?ok=1"))
        XCTAssertTrue(MitIdAppSwitchHelper.isTaskeroReturnUri("https://www.taskero.dk/mitid-return/"))
        XCTAssertFalse(MitIdAppSwitchHelper.isTaskeroReturnUri("taskero://app/index.html"))
        XCTAssertFalse(MitIdAppSwitchHelper.isTaskeroReturnUri("taskero://share-intake"))
        XCTAssertFalse(MitIdAppSwitchHelper.isTaskeroReturnUri("https://taskero.dk/#pris"))
    }

    func testClassifyWebNavigationProtectsAuthStateAndOAuthCallback() {
        let redirect = AulaSessionStore.redirectUri
        XCTAssertEqual(
            MitIdAppSwitchHelper.classifyWebNavigation("taskero://mitid-return", isPortalMode: false, oauthRedirectUri: redirect),
            .swallowReturnLink
        )
        XCTAssertEqual(
            MitIdAppSwitchHelper.classifyWebNavigation("https://taskero.dk/mitid-return?ok=1", isPortalMode: false, oauthRedirectUri: redirect),
            .swallowReturnLink
        )
        XCTAssertEqual(
            MitIdAppSwitchHelper.classifyWebNavigation("\(redirect)?code=c1&state=s1", isPortalMode: false, oauthRedirectUri: redirect),
            .completeOAuth("\(redirect)?code=c1&state=s1")
        )
        XCTAssertEqual(
            MitIdAppSwitchHelper.classifyWebNavigation("\(redirect)?code=c1&state=s1", isPortalMode: true, oauthRedirectUri: redirect),
            .allowInWebView
        )
        XCTAssertEqual(
            MitIdAppSwitchHelper.classifyWebNavigation("x-safari-https://login.aula.dk/simplesaml/step", isPortalMode: false, oauthRedirectUri: redirect),
            .loadInWebView("https://login.aula.dk/simplesaml/step")
        )
        XCTAssertEqual(
            MitIdAppSwitchHelper.classifyWebNavigation("googlechromes://evil.example/steal", isPortalMode: false, oauthRedirectUri: redirect),
            .swallowUnsupportedAppSwitch
        )
    }

    func testExternalUrlHelperRewritesSmsAndBlocksUnsafeSchemes() {
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("sms:12345678?body=Hej%20med%20jer")?.absoluteString,
            "sms:12345678&body=Hej%20med%20jer"
        )
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("smsto:+4512345678?body=Vi%20kommer")?.absoluteString,
            "sms:+4512345678&body=Vi%20kommer"
        )
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("smsto:12345678")?.absoluteString,
            "sms:12345678"
        )
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("sms://12345678?body=Hej")?.absoluteString,
            "sms:12345678&body=Hej"
        )
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("sms:12345678&body=Allerede%20OK")?.absoluteString,
            "sms:12345678&body=Allerede%20OK"
        )
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("mobilepay://send?phone=12345678")?.absoluteString,
            "mobilepay://send?phone=12345678"
        )
        XCTAssertEqual(
            IosUrlAndImageHelper.normalizeExternalUrl("https://taskero.dk/hjaelp")?.absoluteString,
            "https://taskero.dk/hjaelp"
        )
        XCTAssertNotNil(IosUrlAndImageHelper.normalizeExternalUrl("mailto:kontakt@taskero.dk"))
        XCTAssertNotNil(IosUrlAndImageHelper.normalizeExternalUrl("tel:+4512345678"))
        XCTAssertNil(IosUrlAndImageHelper.normalizeExternalUrl("javascript:alert(1)"))
        XCTAssertNil(IosUrlAndImageHelper.normalizeExternalUrl("data:text/html,hi"))
        XCTAssertNil(IosUrlAndImageHelper.normalizeExternalUrl("file:///etc/passwd"))
        XCTAssertNil(IosUrlAndImageHelper.normalizeExternalUrl("taskero://mitid-return"))
        XCTAssertNil(IosUrlAndImageHelper.normalizeExternalUrl("   "))
    }

    func testNormalizeImageOrientationUpRedrawsRightToUp() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = true
        let base = UIGraphicsImageRenderer(size: CGSize(width: 120, height: 80), format: format).image { ctx in
            UIColor.systemBlue.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 120, height: 80))
        }
        let cg = try XCTUnwrap(base.cgImage)
        let rotated = UIImage(cgImage: cg, scale: 1, orientation: .right)
        XCTAssertEqual(rotated.imageOrientation, .right)

        let upright = IosUrlAndImageHelper.normalizeImageOrientationUp(rotated)
        XCTAssertEqual(upright.imageOrientation, .up)
        XCTAssertEqual(upright.size, rotated.size)
        XCTAssertNotNil(upright.cgImage)
        XCTAssertEqual(IosUrlAndImageHelper.normalizeImageOrientationUp(upright).imageOrientation, .up)
    }

    func testNotificationBridgeResolvesPakketDoneAndSeenCategories() {
        XCTAssertEqual(
            NotificationAndWidgetBridge.resolveCategoryIdentifier(["completionKind": "set"]),
            NotificationAndWidgetBridge.seenCategoryId
        )
        XCTAssertEqual(
            NotificationAndWidgetBridge.resolveCategoryIdentifier(["completionKind": "udfoert"]),
            NotificationAndWidgetBridge.doneCategoryId
        )
        XCTAssertEqual(
            NotificationAndWidgetBridge.resolveCategoryIdentifier(["completionKind": "pakket"]),
            NotificationAndWidgetBridge.packCategoryId
        )
        XCTAssertEqual(
            NotificationAndWidgetBridge.resolveCategoryIdentifier(["title": "📌 Godt at vide til i morgen", "body": "Ingen idræt"]),
            NotificationAndWidgetBridge.seenCategoryId
        )
        XCTAssertEqual(
            NotificationAndWidgetBridge.resolveCategoryIdentifier(["title": "📋 Husk inden i morgen", "body": "Betal via MobilePay"]),
            NotificationAndWidgetBridge.doneCategoryId
        )
        XCTAssertEqual(
            NotificationAndWidgetBridge.resolveCategoryIdentifier(["title": "🎒 Forbered til i morgen", "body": "Drikkedunk i tasken"]),
            NotificationAndWidgetBridge.packCategoryId
        )
    }

    func testAppleIntelligenceBridgeStateAndBackgroundGuard() async {
        let eightGbBytes: UInt64 = 8 * 1024 * 1024 * 1024
        let ready = TaskeroBridgeDispatcher.buildDeviceAndLlmInfoDict(
            model: "iPhone",
            osMajorVersion: 26,
            physicalMemoryBytes: eightGbBytes,
            aiState: .available
        )
        XCTAssertEqual(ready["modelFormat"] as? String, "foundation-models")
        XCTAssertEqual(ready["backend"] as? String, "ANE")
        XCTAssertEqual(ready["activeModelKey"] as? String, "apple-foundation-models")
        XCTAssertTrue(ready["lastError"] is NSNull)

        let disabled = TaskeroBridgeDispatcher.buildDeviceAndLlmInfoDict(
            model: "iPhone",
            osMajorVersion: 26,
            physicalMemoryBytes: eightGbBytes,
            aiState: .notEnabled
        )
        XCTAssertEqual(disabled["modelFormat"] as? String, "none")
        XCTAssertEqual(disabled["backend"] as? String, "none")
        XCTAssertEqual(disabled["lastError"] as? String, "apple_intelligence_not_enabled")

        let bgResult = await AppleIntelligenceBridge.shared.runPrompt("Husk madpakke", isBackgroundSync: true)
        XCTAssertEqual(bgResult["available"] as? Bool, false)
    }
}
