import XCTest

final class TaskeroSmokeUITests: XCTestCase {
    override func setUpWithError() throws {
        continueAfterFailure = false
    }

    func testDemoFlowAndCaptureSimulatorScreenshots() throws {
        let app = XCUIApplication()
        app.launch()

        // Account-free launch (Build 61+): lands directly in Demo Overblik without a login gate
        let overblikMarker = app.buttons.matching(
            NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@", "Taske (", "Scan seddel")
        ).firstMatch
        XCTAssertTrue(overblikMarker.waitForExistence(timeout: 25), "Overblik demo view did not render in WKWebView")

        // Apple Guideline 3.1.1 hygiene: external signup/pricing links must stay hidden on iOS
        let extSignupBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Opret på taskero.dk")).firstMatch
        XCTAssertFalse(extSignupBtn.exists)
        attachScreenshot(name: "01-overblik-launch.png", app: app)
        attachScreenshot(name: "02-overblik.png", app: app)

        let aulaTab = app.buttons.matching(NSPredicate(format: "label == %@", "Aula")).firstMatch
        XCTAssertTrue(aulaTab.waitForExistence(timeout: 6))
        aulaTab.tap()
        let ugeplanBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Ugeplaner")).firstMatch
        XCTAssertTrue(ugeplanBtn.waitForExistence(timeout: 8))
        attachScreenshot(name: "03-aula.png", app: app)

        let calTab = app.buttons.matching(NSPredicate(format: "label == %@", "Kalender")).firstMatch
        XCTAssertTrue(calTab.waitForExistence(timeout: 6))
        calTab.tap()
        let calSyncBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Kalender-synk")).firstMatch
        XCTAssertTrue(calSyncBtn.waitForExistence(timeout: 8), "Expected Kalender-synk button on Kalender tab")
        attachScreenshot(name: "04-kalender.png", app: app)

        if calSyncBtn.isHittable {
            calSyncBtn.tap()
        } else {
            let settingsTab = app.buttons.matching(NSPredicate(format: "label == %@", "Indstillinger")).firstMatch
            XCTAssertTrue(settingsTab.waitForExistence(timeout: 6))
            settingsTab.tap()
        }
        let settingsMarker = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS[c] %@ OR label CONTAINS[c] %@", "Kalender-synk, Push", "Log ind med MitID")
        ).firstMatch
        if !settingsMarker.waitForExistence(timeout: 8) {
            let settingsTab = app.buttons.matching(NSPredicate(format: "label == %@", "Indstillinger")).firstMatch
            if settingsTab.exists && settingsTab.isHittable {
                settingsTab.tap()
            }
        }
        XCTAssertTrue(settingsMarker.waitForExistence(timeout: 8), "Expected Indstillinger settings content")
        let delebarnSummary = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS[c] %@", "Delebarn, samvær")
        ).firstMatch
        XCTAssertTrue(delebarnSummary.waitForExistence(timeout: 6), "Expected collapsible Delebarn summary in Indstillinger")
        attachScreenshot(name: "05-mitid-ai.png", app: app)

        let overblikTab = app.buttons.matching(NSPredicate(format: "label == %@", "Overblik")).firstMatch
        XCTAssertTrue(overblikTab.waitForExistence(timeout: 6))
        overblikTab.tap()

        let scanBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Scan seddel")).firstMatch
        XCTAssertTrue(scanBtn.waitForExistence(timeout: 8), "Expected Scan seddel button on Overblik tab")
        scanBtn.tap()

        let slipHeading = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS[c] %@", "Indscan seddel eller del tekst")
        ).firstMatch
        XCTAssertTrue(slipHeading.waitForExistence(timeout: 8), "Expected 2-step slip capture modal")

        let textView = app.textViews.firstMatch
        XCTAssertTrue(textView.waitForExistence(timeout: 6), "Expected slip text area")
        textView.tap()
        textView.typeText("Skovtur fredag kl. 09:00 ved Dyrehaven. Husk madpakke.")
        for doneTitle in ["Done", "Færdig", "OK"] {
            let toolbarBtn = app.toolbars.buttons[doneTitle]
            if toolbarBtn.exists && toolbarBtn.isHittable {
                toolbarBtn.tap()
                break
            }
        }

        let reviewBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Gennemgå udtrukne felter")).firstMatch
        XCTAssertTrue(reviewBtn.waitForExistence(timeout: 6))
        for _ in 0..<2 where !reviewBtn.isHittable {
            app.swipeUp()
        }
        reviewBtn.tap()

        let confirmHeading = app.descendants(matching: .any).matching(
            NSPredicate(format: "label CONTAINS[c] %@", "Bekræft oplysninger fra seddel")
        ).firstMatch
        XCTAssertTrue(confirmHeading.waitForExistence(timeout: 8), "Expected 2-step slip review confirmation")
        attachScreenshot(name: "06-slip-confirm.png", app: app)

        let confirmBtn = app.buttons.matching(NSPredicate(format: "label CONTAINS[c] %@", "Bekræft")).firstMatch
        XCTAssertTrue(confirmBtn.waitForExistence(timeout: 6))
        for _ in 0..<4 where !confirmBtn.isHittable {
            app.swipeUp()
        }
        confirmBtn.tap()
    }

    private func attachScreenshot(name: String, app: XCUIApplication) {
        let att = XCTAttachment(screenshot: app.screenshot())
        att.name = name
        att.lifetime = .keepAlways
        add(att)
    }
}
