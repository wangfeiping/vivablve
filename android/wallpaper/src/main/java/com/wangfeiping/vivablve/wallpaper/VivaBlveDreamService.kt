package com.wangfeiping.vivablve.wallpaper

import android.service.dreams.DreamService
import android.view.SurfaceHolder
import android.view.SurfaceView
import com.wangfeiping.vivablve.core.StageKind
import com.wangfeiping.vivablve.core.StageView
import com.wangfeiping.vivablve.core.stageHost

/** 屏保（互动屏保）：与壁纸相同的画面，可以拖动、双击；按返回键退出。 */
class VivaBlveDreamService : DreamService() {
    private val system get() = (application as WallpaperSystem.Owner).wallpaperSystem
    private var stage: StageView? = null
    private var video: ClipPlayer? = null
    private var dreaming = false

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        isInteractive = true
        isFullscreen = true
        val clip = system.clip
        if (system.config.mode == WallpaperConfig.Mode.VIDEO && clip != null) {
            setContentView(SurfaceView(this).apply {
                holder.addCallback(object : SurfaceHolder.Callback {
                    override fun surfaceCreated(h: SurfaceHolder) { video = ClipPlayer(clip.file, h.surface).also { it.setPlaying(dreaming) } }
                    override fun surfaceChanged(h: SurfaceHolder, format: Int, width: Int, height: Int) {}
                    override fun surfaceDestroyed(h: SurfaceHolder) { video?.close(); video = null }
                })
            })
        } else {
            stage = StageView(this, StageKind.WALLPAPER, stageHost.bridgeModules(StageKind.WALLPAPER, null)).also {
                it.setPlaying(false)
                it.onCrash = { finish() }
                setContentView(it)
            }
        }
    }

    override fun onDreamingStarted() {
        super.onDreamingStarted()
        dreaming = true
        stage?.setPlaying(true)
        video?.setPlaying(true)
    }

    override fun onDreamingStopped() {
        dreaming = false
        stage?.setPlaying(false)
        video?.setPlaying(false)
        super.onDreamingStopped()
    }

    override fun onDetachedFromWindow() {
        stage?.close(); stage = null
        video?.close(); video = null
        super.onDetachedFromWindow()
    }
}
