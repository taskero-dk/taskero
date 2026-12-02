-keep class dk.taskero.app.** { *; }
-keepclassmembers class dk.taskero.app.TaskeroJsInterface {
    @android.webkit.JavascriptInterface <methods>;
}
