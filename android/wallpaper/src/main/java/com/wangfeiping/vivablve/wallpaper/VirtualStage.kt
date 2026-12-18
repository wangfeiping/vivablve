package com.wangfeiping.vivablve.wallpaper

import android.app.Presentation
import android.content.Context
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.view.MotionEvent
import android.view.Surface
import android.view.WindowManager
import com.wangfeiping.vivablve.core.StageKind
import com.wangfeiping.vivablve.core.StageView
import com.wangfeiping.vivablve.core.stageHost

/**
 * 把舞台画到任意 Surface 上（壁纸的画布、视频编码器的输入）：建一个只属于本应用的虚拟显示屏，
 * 在上面放一个 Presentation 窗口显示 [StageView]。WebView 照常以硬件加速渲染 WebGL。
 */
class VirtualStage(context: Context, surface: Surface, width: Int, height: Int, densityDpi: Int) {
    private val display: VirtualDisplay = context.getSystemService(DisplayManager::class.java)
        .createVirtualDisplay("whale-stage", width, height, densityDpi, surface, 0)    // flags 0：私有，不会出现在别处
    private val presentation = Presentation(context, display.display)
    val stage: StageView

    init {
        presentation.window!!.addFlags(WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED)
        val ctx = presentation.context
        stage = StageView(ctx, StageKind.WALLPAPER, ctx.stageHost.bridgeModules(StageKind.WALLPAPER, null))
        presentation.setContentView(stage)
        presentation.show()
    }

    fun resize(surface: Surface, width: Int, height: Int, densityDpi: Int) {
        display.resize(width, height, densityDpi)
        display.surface = surface
    }

    fun dispatchTouch(event: MotionEvent) = presentation.window!!.decorView.dispatchTouchEvent(event)

    fun close() {
        stage.close()
        presentation.dismiss()
        display.release()
    }
}
