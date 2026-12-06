import org.gradle.api.GradleException

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dk.taskero.app"
    compileSdk = 35

    buildFeatures {
        buildConfig = true
    }

    flavorDimensions += "distribution"
    productFlavors {
        create("beta") {
            dimension = "distribution"
            buildConfigField("boolean", "ENABLE_BETA_OTA", "true")
            buildConfigField("String", "DISTRIBUTION_CHANNEL", "\"beta\"")
        }
        create("play") {
            dimension = "distribution"
            buildConfigField("boolean", "ENABLE_BETA_OTA", "false")
            buildConfigField("String", "DISTRIBUTION_CHANNEL", "\"play\"")
        }
    }

    defaultConfig {
        applicationId = "dk.taskero.app"
        minSdk = 26
        targetSdk = 35
        versionCode = 53
        versionName = "0.3.14-beta"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        ndk {
            abiFilters += (System.getenv("TASKERO_ABIS") ?: "arm64-v8a").split(",")
        }
    }

    sourceSets {
        getByName("main") {
            jniLibs.srcDirs("src/main/jniLibs", "prebuilt-jni")
        }
    }

    val ksFile = rootProject.file("keystore/taskero-mvp.p12")
    val ksPass = System.getenv("TASKERO_KEYSTORE_PASS") ?: ""
    val hasSigningKey = ksFile.exists() && ksPass.isNotBlank()

    signingConfigs {
        if (hasSigningKey) {
            create("release") {
                storeFile = ksFile
                storePassword = ksPass
                keyAlias = "taskeromvp"
                keyPassword = ksPass
                storeType = "PKCS12"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            isShrinkResources = false
            if (hasSigningKey) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
        debug {
            // Always use standard Android debug signing key, never the release keystore.
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
            excludes += "/META-INF/DEPENDENCIES"
        }
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

gradle.taskGraph.whenReady {
    val needsReleaseSigning = allTasks.any { task ->
        val name = task.name.lowercase()
        name.contains("release") && (
            name.startsWith("assemble") ||
                name.startsWith("bundle") ||
                name.startsWith("package") ||
                name.startsWith("sign") ||
                name.startsWith("validatesigning")
        )
    }
    if (needsReleaseSigning) {
        val ksFile = rootProject.file("keystore/taskero-mvp.p12")
        val ksPass = System.getenv("TASKERO_KEYSTORE_PASS") ?: ""
        if (ksPass.isBlank() || !ksFile.exists()) {
            throw GradleException(
                "Release signing requires a non-empty TASKERO_KEYSTORE_PASS and existing keystore at ${ksFile.path}."
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.google.mlkit:text-recognition:16.0.1")
    implementation("com.tom-roush:pdfbox-android:2.0.27.0")
    implementation("com.google.ai.edge.litertlm:litertlm-android:0.19.1")
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.32.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}

afterEvaluate {
    tasks.withType<Test>().configureEach {
        val flavorPrefix = when {
            name.contains("Beta", ignoreCase = true) -> "beta"
            name.contains("Play", ignoreCase = true) -> "play"
            else -> null
        }
        val typeSuffix = if (name.contains("Release", ignoreCase = true)) "Release" else "Debug"
        val configName = if (flavorPrefix != null) {
            "${flavorPrefix}${typeSuffix}RuntimeClasspath"
        } else {
            "${typeSuffix.lowercase()}RuntimeClasspath"
        }
        val runtimeCfg = configurations.findByName(configName)
        if (runtimeCfg != null) {
            val pdfboxAssets = runtimeCfg.incoming.artifactView {
                componentFilter { id ->
                    id is org.gradle.api.artifacts.component.ModuleComponentIdentifier &&
                        id.group == "com.tom-roush" &&
                        id.module == "pdfbox-android"
                }
                attributes {
                    attribute(Attribute.of("artifactType", String::class.java), "android-assets")
                }
            }.files
            classpath += pdfboxAssets
        }
    }
}

tasks.register("testDebugUnitTest") {
    group = "verification"
    description = "Runs unit tests for both beta and play debug flavors."
    dependsOn("testBetaDebugUnitTest", "testPlayDebugUnitTest")
}
