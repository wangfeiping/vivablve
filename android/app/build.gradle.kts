plugins {
    alias(libs.plugins.application)
    alias(libs.plugins.kotlin)
}

// 版本号取自最近的 *-android 标签：v0.1.x-android 之后第 N 次提交 → 0.1.N
val gitVersion: String = runCatching {
    providers.exec {
        commandLine("git", "describe", "--tags", "--match", "*-android")
        isIgnoreExitValue = true
    }.standardOutput.asText.get().trim()
}.getOrDefault("")
val versionParts: List<Int> = Regex("""^v?(\d+)\.(\d+)\.x-android(?:-(\d+)-g[0-9a-f]+)?$""")
    .find(gitVersion)?.destructured
    ?.let { (major, minor, patch) -> listOf(major.toInt(), minor.toInt(), patch.toIntOrNull() ?: 0) }
    ?: listOf(0, 1, 0)

android {
    namespace = "com.wangfeiping.vivablve"
    defaultConfig {
        applicationId = "com.wangfeiping.vivablve"
        versionCode = versionParts[0] * 1_000_000 + versionParts[1] * 10_000 + versionParts[2]
        versionName = versionParts.joinToString(".")
    }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }
}

dependencies {
    implementation(project(":core"))
    implementation(project(":game"))
    implementation(project(":wallpaper"))
    implementation(project(":commerce"))
}
