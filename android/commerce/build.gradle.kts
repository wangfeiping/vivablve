plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

fun prop(name: String) = providers.gradleProperty("vivablve.$name").getOrElse("")

android {
    namespace = "com.wangfeiping.vivablve.commerce"
    buildFeatures { buildConfig = true }
    defaultConfig {
        buildConfigField("String", "PLAY_LICENSE_KEY", "\"${prop("playLicenseKey")}\"")
        buildConfigField("String", "ADMOB_REWARDED_ID", "\"${prop("admobRewardedId")}\"")
        manifestPlaceholders["admobAppId"] = prop("admobAppId")
    }
    buildTypes {
        debug { buildConfigField("boolean", "SIMULATED", prop("simulateCommerce").toBoolean().toString()) }
        release { buildConfigField("boolean", "SIMULATED", "false") }
    }
}

dependencies {
    implementation(project(":core"))
    implementation(libs.billing)
    implementation(libs.ads)
    implementation(libs.ump)
    testImplementation(libs.junit)
    testImplementation(libs.json)
}
