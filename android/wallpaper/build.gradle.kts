plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

android { namespace = "com.wangfeiping.vivorb.wallpaper" }

dependencies { implementation(project(":core")) }
