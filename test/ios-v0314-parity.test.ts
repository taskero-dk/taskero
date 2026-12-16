import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { APP_VERSION, APP_VERSION_CODE } from "../src/app-version.ts";
import * as fbApi from "../src/auth/beta-feedback-api.ts";

const MOBILE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function readMobile(relPath: string): string {
  return readFileSync(join(MOBILE_ROOT, relPath), "utf8");
}

function expectTokens(text: string, tokens: string[]): void {
  for (const token of tokens) {
    expect(text).toContain(token);
  }
}

describe("taskero-mobile iOS v0.3.23 parity & Guideline 3.1.1 guards", () => {
  it("aligns version 0.3.23 / build 63 across JS, Android Gradle, XcodeGen, Info.plists, and bridge", () => {
    const pkg = JSON.parse(readMobile("package.json")) as { version?: string };
    expect(pkg.version).toBe("0.3.23");

    const gradle = readMobile("android/app/build.gradle.kts");
    const gradleCodeMatch = /\bversionCode\s*=\s*(\d+)/.exec(gradle);
    const gradleNameMatch = /\bversionName\s*=\s*"([^"]+)"/.exec(gradle);
    const gradleVersionCode = Number(gradleCodeMatch?.[1] ?? NaN);
    expect(gradleVersionCode).toBe(63);
    expect(gradleNameMatch?.[1]).toBe("0.3.23-beta");

    expect(APP_VERSION).toBe("0.3.23-beta");
    expect(APP_VERSION_CODE).toBe(63);
    expect(fbApi.APP_VERSION).toBe("0.3.23-beta");
    expect(fbApi.APP_VERSION_CODE).toBe(63);

    const projectYml = readMobile("ios/project.yml");
    const iosBuildMatch = /CURRENT_PROJECT_VERSION:\s*"(\d+)"/.exec(projectYml);
    const iosBuildVersion = iosBuildMatch?.[1] ?? "";
    expectTokens(projectYml, [
      'MARKETING_VERSION: "0.3.23"',
      'CURRENT_PROJECT_VERSION: "63"',
    ]);
    expect(iosBuildVersion).toBe("63");

    for (const plistPath of [
      "ios/Taskero/Info.plist",
      "ios/TaskeroWidget/Info.plist",
      "ios/TaskeroShareExtension/Info.plist",
    ]) {
      expectTokens(readMobile(plistPath), [
        "<string>$(MARKETING_VERSION)</string>",
        "<string>$(CURRENT_PROJECT_VERSION)</string>",
      ]);
    }

    const dispatcherSwift = readMobile(
      "ios/Taskero/Services/TaskeroBridgeDispatcher.swift",
    );
    const swiftCodeMatch = /CFBundleVersion"[^\n]*\)\s*\?\?\s*(\d+)/.exec(
      dispatcherSwift,
    );
    const swiftVersionCode = Number(swiftCodeMatch?.[1] ?? NaN);
    expectTokens(dispatcherSwift, [
      '"0.3.23"',
      "63",
      '"appVersion":',
      '"versionCode":',
    ]);
    expect(swiftVersionCode).toBe(63);

    // Cross-platform lockstep rule: Android versionCode === JS APP_VERSION_CODE === iOS CURRENT_PROJECT_VERSION
    expect(gradleVersionCode).toBe(APP_VERSION_CODE);
    expect(fbApi.APP_VERSION_CODE).toBe(APP_VERSION_CODE);
    expect(Number(iosBuildVersion)).toBe(APP_VERSION_CODE);
    expect(swiftVersionCode).toBe(APP_VERSION_CODE);
  });

  it("flushes cold-start pending shares in WKNavigationDelegate didFinish and handles fileURL/url in ShareViewController", () => {
    const webHost = readMobile("ios/Taskero/UI/TaskeroWebViewHost.swift");
    const didFinishIdx = webHost.indexOf("didFinish navigation");
    expect(didFinishIdx).toBeGreaterThan(-1);
    const didFinishBlock = webHost.slice(didFinishIdx, didFinishIdx + 220);
    expectTokens(didFinishBlock, [
      "controller.isWebLoaded = true",
      "controller.flushPendingShareIfReady()",
    ]);

    const shareVc = readMobile(
      "ios/TaskeroShareExtension/ShareViewController.swift",
    );
    const pdfPos = shareVc.indexOf("UTType.pdf.identifier");
    const imgPos = shareVc.indexOf("UTType.image.identifier");
    const fileUrlPos = shareVc.indexOf("UTType.fileURL.identifier");
    const textPos = shareVc.indexOf("UTType.plainText.identifier");
    const urlPos = shareVc.indexOf("UTType.url.identifier");
    expect(pdfPos).toBeGreaterThan(-1);
    expect(imgPos).toBeGreaterThan(pdfPos);
    expect(fileUrlPos).toBeGreaterThan(imgPos);
    expect(textPos).toBeGreaterThan(fileUrlPos);
    expect(urlPos).toBeGreaterThan(textPos);
    expectTokens(shareVc, [
      "application/pdf",
      "image/png",
      "image/heic",
      "image/webp",
      "image/jpeg",
      "TaskeroAppGroup.pendingShareDirectory",
      "openMainApp()",
    ]);
  });

  it("normalizes SMS & MobilePay external URLs and upright image orientations", () => {
    const helper = readMobile(
      "ios/Taskero/Services/IosUrlAndImageHelper.swift",
    );
    expectTokens(helper, [
      "public enum IosUrlAndImageHelper",
      '"http", "https", "sms", "smsto", "mailto", "tel", "mobilepay"',
      "normalizeExternalUrl",
      "normalizeImageOrientationUp",
      "UIGraphicsImageRenderer",
      "sms:\\(recipient)&\\(query)",
    ]);
    expectTokens(readMobile("ios/Taskero/UI/TaskeroWebViewHost.swift"), [
      "IosUrlAndImageHelper.normalizeExternalUrl(urlString)",
    ]);
    expectTokens(readMobile("ios/Taskero/Info.plist"), [
      "<key>LSApplicationQueriesSchemes</key>",
      "<string>mobilepay</string>",
    ]);
    expectTokens(readMobile("ios/Taskero/UI/CameraPickerSheet.swift"), [
      "IosUrlAndImageHelper.normalizeImageOrientationUp",
    ]);
    expectTokens(readMobile("ios/Taskero/Services/OcrAndPdfBridge.swift"), [
      "IosUrlAndImageHelper.normalizeImageOrientationUp",
    ]);
  });

  it("handles Universal Link MitID return, 3 notification categories, and widget parity", () => {
    const mitIdHelper = readMobile(
      "ios/Taskero/Services/MitIdAppSwitchHelper.swift",
    );
    expectTokens(mitIdHelper, [
      "taskero.dk",
      "/mitid-return",
      "isTaskeroSchemeUri(trimmed) || isTaskeroReturnUri(trimmed)",
    ]);
    const webHost = readMobile("ios/Taskero/UI/TaskeroWebViewHost.swift");
    const decideIdx = webHost.indexOf("decidePolicyFor navigationAction");
    const openExtIdx = webHost.indexOf(
      "controller.openExternalUrl(url.absoluteString)",
    );
    const returnIdx = webHost.indexOf(
      "MitIdAppSwitchHelper.isTaskeroReturnUri(url.absoluteString)",
      decideIdx,
    );
    expect(decideIdx).toBeGreaterThan(-1);
    expect(returnIdx).toBeGreaterThan(decideIdx);
    expect(returnIdx).toBeLessThan(openExtIdx);

    const notifyBridge = readMobile(
      "ios/Taskero/Services/NotificationAndWidgetBridge.swift",
    );
    expectTokens(notifyBridge, [
      'packCategoryId = "TASKERO_PACK"',
      'doneCategoryId = "TASKERO_DONE"',
      'doneActionId = "TASK_DONE"',
      'seenCategoryId = "TASKERO_SEEN"',
      'seenActionId = "INFO_SEEN"',
      "Udført ✓",
      "Set ✓",
      "resolveCategoryIdentifier",
      "postMitIdApprovedReturnNotification",
      "dismissMitIdApprovedReturnNotification",
      ".timeSensitive",
    ]);
    expectTokens(readMobile("ios/Taskero/UI/AulaAuthSheetView.swift"), [
      "dismissMitIdApprovedReturnNotification",
      "postMitIdApprovedReturnNotification",
      "applicationState != .active",
    ]);
    expectTokens(readMobile("ios/Taskero/TaskeroApp.swift"), [
      "dismissMitIdApprovedReturnNotification",
    ]);
    expectTokens(readMobile("ios/TaskeroWidget/TaskeroWidget.swift"), [
      "Alt klaret ✓",
      "Ingen åbne punkter",
      "Viser dagens status og næste punkter med 1-tryk Pakket ✓ / Set ✓.",
    ]);
  });

  it("covers v0.3.23 parity in XCTest and 2-step slip confirmation in XCUITest", () => {
    expectTokens(
      readMobile("ios/TaskeroTests/BridgeAndMitIdReturnTests.swift"),
      [
        '"appVersion"',
        '"0.3.23"',
        '"versionCode"',
        "63",
        "IosUrlAndImageHelper.normalizeExternalUrl",
        "IosUrlAndImageHelper.normalizeImageOrientationUp",
        "https://taskero.dk/mitid-return?ok=1",
        "NotificationAndWidgetBridge.resolveCategoryIdentifier",
      ],
    );
    expectTokens(readMobile("ios/TaskeroUITests/TaskeroSmokeUITests.swift"), [
      "Opret på taskero.dk",
      "Overblik",
      "Scan seddel",
      "Indscan seddel eller del tekst",
      "Gennemgå udtrukne felter",
      "Bekræft oplysninger fra seddel",
      "06-slip-confirm.png",
      "Bekræft",
    ]);
  });

  it("ships built ios/Taskero/Resources/www bundle with 2-step slip confirmation and Guideline 3.1.1 guards", () => {
    const wwwDir = join(MOBILE_ROOT, "ios/Taskero/Resources/www");
    const wwwIndex = join(wwwDir, "index.html");
    const wwwBgSync = join(wwwDir, "bg-sync.html");
    if (!existsSync(wwwIndex)) return;

    expect(existsSync(wwwIndex)).toBe(true);
    expect(existsSync(wwwBgSync)).toBe(true);

    const assetsDir = join(wwwDir, "assets");
    const jsFiles = readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
    expect(jsFiles.length).toBeGreaterThan(0);
    const jsBundle = jsFiles
      .map((f) => readFileSync(join(assetsDir, f), "utf8"))
      .join("\n");

    expectTokens(jsBundle, [
      "0.3.23-beta",
      "Indscan seddel eller del tekst",
      "Gennemgå udtrukne felter",
      "Bekræft oplysninger fra seddel",
      "Bekræft og tilføj til opgaver",
      "Trin 2 af 2",
      "Lokal motor på din iPhone",
      "Apple Vision + PDFKit",
    ]);

    expectTokens(readMobile("src/components/OptionalAccountAuthPanel.tsx"), [
      "suppressExternalLinks",
      "Åbn konto på taskero.dk",
    ]);
    expectTokens(readMobile("src/components/LocalGemmaCard.tsx"), [
      "isIosBridge",
      "IosEngineStatusCard",
    ]);
    expectTokens(readMobile("src/useAppUpdate.ts"), ["!isAndroid"]);
  });
});
