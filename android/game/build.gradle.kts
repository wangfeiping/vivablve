plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

android { namespace = "com.wangfeiping.vivablve.game" }

dependencies {
    implementation(project(":core"))
    implementation(libs.activity)
}
