package com.wangfeiping.vivablve.wallpaper

import android.media.MediaPlayer
import android.view.Surface
import java.io.File

/** 在 Surface 上无声循环播放录好的视频，铺满画面（多出的部分裁掉）。 */
class ClipPlayer(file: File, surface: Surface) {
    private val player = MediaPlayer().apply {
        setDataSource(file.path)
        setSurface(surface)
        isLooping = true
        setVolume(0f, 0f)
        setVideoScalingMode(MediaPlayer.VIDEO_SCALING_MODE_SCALE_TO_FIT_WITH_CROPPING)
        prepare()
    }

    fun setPlaying(playing: Boolean) = if (playing) player.start() else player.pause()

    fun close() = player.release()
}
