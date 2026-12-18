plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

android { namespace = "com.wangfeiping.whale.game" }

dependencies {
    implementation(project(":core"))
    implementation(libs.activity)
}
