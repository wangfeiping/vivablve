plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

android { namespace = "com.wangfeiping.whale.wallpaper" }

dependencies { implementation(project(":core")) }
