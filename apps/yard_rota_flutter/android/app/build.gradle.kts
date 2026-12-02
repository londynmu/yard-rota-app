import java.util.Properties

plugins {
    id("com.android.application")
    id("kotlin-android")
    // The Flutter Gradle Plugin must be applied after the Android and Kotlin Gradle plugins.
    id("dev.flutter.flutter-gradle-plugin")
    id("com.google.gms.google-services")
}

// Release signing: copy android/key.properties.example to android/key.properties
// (git-ignored) and point it at the upload keystore.
val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
val hasReleaseKeystore = keystorePropertiesFile.exists()
if (hasReleaseKeystore) {
    keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }
}

android {
    namespace = "com.shunters.rota"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        // Required by flutter_local_notifications (Java 8+ APIs on older Android).
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = JavaVersion.VERSION_17.toString()
    }

    defaultConfig {
        // Same ID as the previous Capacitor build so the Flutter app ships as an update.
        // Must match google-services.json (com.shunters.rota). Do not add a .dev suffix
        // until a matching Firebase Android app exists for that package.
        applicationId = "com.shunters.rota"
        // passkeys_android requires minSdk 23+.
        minSdk = maxOf(flutter.minSdkVersion, 23)
        targetSdk = maxOf(flutter.targetSdkVersion, 35)
        versionCode = flutter.versionCode
        versionName = flutter.versionName
        manifestPlaceholders["appName"] = "Yard Rota"
    }

    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        }
    }

    buildTypes {
        debug {
            manifestPlaceholders["appName"] = "Yard Rota Dev"
        }
        release {
            // Without key.properties the release build falls back to debug keys so
            // `flutter run --release` still works locally; Play rejects such uploads.
            signingConfig =
                if (hasReleaseKeystore) {
                    signingConfigs.getByName("release")
                } else {
                    signingConfigs.getByName("debug")
                }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}

flutter {
    source = "../.."
}

// Flutter regenerates GeneratedPluginRegistrant with IntegrationTestPlugin even
// for release, but that plugin is a Dart *dev* dependency and is missing from
// the release classpath. Strip it before release Java compile.
tasks.configureEach {
    if (name.contains("Release", ignoreCase = true) &&
        name.contains("JavaWithJavac", ignoreCase = true)
    ) {
        doFirst {
            val registrant =
                file("src/main/java/io/flutter/plugins/GeneratedPluginRegistrant.java")
            if (!registrant.exists()) return@doFirst
            val original = registrant.readText()
            val cleaned =
                original.replace(
                    Regex(
                        """\n\s*try \{\s*\n\s*flutterEngine\.getPlugins\(\)\.add\(new\s+dev\.flutter\.plugins\.integration_test\.IntegrationTestPlugin\(\)\);\s*\n\s*\} catch \(Exception e\) \{\s*\n\s*Log\.e\(TAG, "Error registering plugin integration_test,[^"]+", e\);\s*\n\s*\}""",
                    ),
                    "",
                )
            if (cleaned != original) {
                registrant.writeText(cleaned)
                logger.lifecycle("Stripped IntegrationTestPlugin from GeneratedPluginRegistrant for release")
            }
        }
    }
}
