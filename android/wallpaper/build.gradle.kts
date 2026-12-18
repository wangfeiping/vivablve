plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

android { namespace = "com.wangfeiping.vivablve.wallpaper" }

dependencies { implementation(project(":core")) }
