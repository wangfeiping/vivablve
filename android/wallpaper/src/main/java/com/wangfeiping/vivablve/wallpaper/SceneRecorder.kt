package com.wangfeiping.vivablve.wallpaper

import android.content.Context
import android.media.MediaRecorder
import android.os.Build
import android.os.SystemClock
import kotlinx.coroutines.delay
import kotlinx.coroutines.withTimeout
import java.io.File

/** 把壁纸画面实时录成 H.264 MP4（无声）：舞台直接画在编码器的输入 Surface 上，不经过屏幕。 */
internal class SceneRecorder(private val context: Context, private val out: File, private val width: Int, private val height: Int, private val densityDpi: Int) {
    suspend fun record(seconds: Int, progress: (phase: String, value: Float) -> Unit) {
        @Suppress("DEPRECATION")
        val recorder = (if (Build.VERSION.SDK_INT >= 31) MediaRecorder(context) else MediaRecorder()).apply {
            setVideoSource(MediaRecorder.VideoSource.SURFACE)
            setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            setVideoEncoder(MediaRecorder.VideoEncoder.H264)
            setVideoSize(width, height)
            setVideoFrameRate(30)
            setVideoEncodingBitRate(width * height * 30 / 6)     // 约 0.17 比特/像素：720p 约 7 Mbps
            setOutputFile(out)
            prepare()
        }
        var stage: VirtualStage? = null
        var started = false
        try {
            progress("prepare", 0f)
            stage = VirtualStage(context, recorder.surface, width, height, densityDpi)
            stage.stage.setPlaying(true, 30)
            withTimeout(120_000) { stage.stage.ready.await() }
            recorder.start()
            started = true
            val t0 = SystemClock.elapsedRealtime()
            while (true) {
                val t = (SystemClock.elapsedRealtime() - t0) / 1000f
                progress("record", (t / seconds).coerceAtMost(1f))
                if (t >= seconds) break
                delay(250)
            }
            try {
                recorder.stop()
            } catch (e: RuntimeException) {
                throw IllegalStateException("没有录到画面", e)
            } finally {
                started = false
            }
        } finally {
            if (started) runCatching { recorder.stop() }
            recorder.release()
            stage?.close()
        }
    }
}
