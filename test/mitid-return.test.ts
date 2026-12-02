import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ANDROID_MAIN = join(ROOT, "android/app/src/main");
const KOTLIN_DIR = join(ANDROID_MAIN, "java/dk/taskero/app");

function readAndroidFile(relPath: string): string {
  return readFileSync(join(ANDROID_MAIN, relPath), "utf8");
}

function readKotlin(fileName: string): string {
  return readFileSync(join(KOTLIN_DIR, fileName), "utf8");
}

describe("taskero-mobile Android MitID return-to-app configuration & wiring", () => {
  it("configures MainActivity singleTask and MitIdReturnActivity VIEW/BROWSABLE taskero://mitid-return filter", () => {
    const manifest = readAndroidFile("AndroidManifest.xml");
    expect(manifest).toContain('android:name=".MainActivity"');
    expect(manifest).toContain('android:launchMode="singleTask"');
    expect(manifest).toContain('android:name="android.intent.action.MAIN"');
    expect(manifest).toContain('android:name="android.intent.action.SEND"');

    expect(manifest).toContain('android:name=".MitIdReturnActivity"');
    expect(manifest).toContain('android:name="android.intent.action.VIEW"');
    expect(manifest).toContain(
      'android:name="android.intent.category.DEFAULT"',
    );
    expect(manifest).toContain(
      'android:name="android.intent.category.BROWSABLE"',
    );
    expect(manifest).toContain('android:scheme="taskero"');
    expect(manifest).toContain('android:host="mitid-return"');
    expect(manifest).toContain('android:name=".AulaAuthActivity"');
    expect(manifest).toContain('android:launchMode="singleTop"');
    expect(manifest).toContain('<data android:scheme="mitid" />');
  });

  it("configures MitIdAppSwitchHelper with taskero return scheme and callback rewriting", () => {
    const helper = readKotlin("MitIdAppSwitchHelper.kt");
    expect(helper).toContain(
      'TASKERO_RETURN_URL = "https://taskero.dk/mitid-return"',
    );
    expect(helper).toContain('TASKERO_RETURN_SCHEME = "taskero"');
    expect(helper).toContain('TASKERO_RETURN_HOST = "mitid-return"');
    expect(helper).toContain("fun extractAndRewriteMitIdAppSwitchUrl");
    expect(helper).toContain("fun classifyWebNavigation");
    expect(helper).toContain("fun rewriteCallbackParamsForTaskero");
    expect(helper).toContain("fun extractIntentFallbackUrl");
  });

  it("wires return-link swallowing, WebView wakeup, and missing-app fallback cleanly", () => {
    const webHelper = readKotlin("AulaAuthWebHelper.kt");
    expect(webHelper).toContain("MitIdAppSwitchHelper.classifyWebNavigation");
    expect(webHelper).toContain("is MitIdWebNavAction.SwallowReturnLink ->");
    expect(webHelper).toContain("is MitIdWebNavAction.AllowInWebView -> false");
    expect(webHelper).toContain("MitIdKeepAliveService.stop(context)");

    const authActivity = readKotlin("AulaAuthActivity.kt");
    expect(authActivity).toContain("fun isAuthFlowActive()");
    expect(authActivity).toContain("override fun onNewIntent(intent: Intent)");
    expect(authActivity).toContain("wakeActiveAuthFlowAfterMitIdReturn()");

    const returnActivity = readKotlin("MitIdReturnActivity.kt");
    expect(returnActivity).toContain("AulaAuthActivity.isAuthFlowActive()");
    expect(returnActivity).toContain("Intent.FLAG_ACTIVITY_SINGLE_TOP");

    const mainActivity = readKotlin("MainActivity.kt");
    expect(mainActivity).toContain(
      "if (MitIdAppSwitchHelper.isTaskeroSchemeUri(url)) return true",
    );
    expect(mainActivity).toContain("MitIdAppSwitchHelper.isTaskeroReturnUri");
  });
});
