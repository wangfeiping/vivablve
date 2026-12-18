plugins {
    alias(libs.plugins.library)
    alias(libs.plugins.kotlin)
}

android { namespace = "com.wangfeiping.vivablve.core" }

dependencies {
    api(libs.coroutines)
    api(libs.webkit)
    api(libs.core)
}

// 把仓库里的 html5/ 打包进 assets/www（只要应用用得到的文件）。网页只有一份源码，改了 html5/ 重新构建即可
abstract class StageAssets : DefaultTask() {
    @get:InputFiles @get:PathSensitive(PathSensitivity.RELATIVE) abstract val pages: ConfigurableFileCollection
    @get:OutputDirectory abstract val output: DirectoryProperty
    @get:Inject abstract val fs: FileSystemOperations

    @TaskAction fun copy() {
        fs.sync { from(pages.asFileTree); into(output.dir("www")) }
    }
}

val stageAssets = tasks.register<StageAssets>("stageAssets") {
    pages.from(fileTree(rootDir.resolve("../html5")) {
        include("whale.html", "game/*.js", "game/*.css", "env/**", "school/sardine-school.js", "sounds/*.ogg", "textures/*.jpg", "vendor/**",
            "models/humpback-whale-rigged.glb", "models/sardine-fish-lod.glb")
    })
}
androidComponents.onVariants { it.sources.assets?.addGeneratedSourceDirectory(stageAssets, StageAssets::output) }
