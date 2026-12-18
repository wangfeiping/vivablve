package com.wangfeiping.vivablve.game

import android.os.Bundle
import android.view.WindowManager
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.wangfeiping.vivablve.core.BridgeModule
import com.wangfeiping.vivablve.core.StageKind
import com.wangfeiping.vivablve.core.StageView
import com.wangfeiping.vivablve.core.stageHost
import com.wangfeiping.vivablve.core.unknownMethod
import org.json.JSONObject

/** 养殖游戏：全屏显示舞台。玩法和界面都在 html5/game/ 里。 */
class GameActivity : ComponentActivity() {
    private var stage: StageView? = null
    private var modules = emptyList<BridgeModule>()
    private var started = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        window.attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        WindowInsetsControllerCompat(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.systemBars())
        }
        onBackPressedDispatcher.addCallback(this) {
            // 先让网页关闭打开的面板；画面还没就绪时直接退到后台
            stage?.takeIf { it.ready.isCompleted && !it.ready.isCancelled }?.emit("app.back") ?: moveTaskToBack(true)
        }
        openStage()
    }

    private fun openStage() {
        modules = stageHost.bridgeModules(StageKind.GAME, this) + AppModule()
        val view = try {
            StageView(this, StageKind.GAME, modules)
        } catch (e: Exception) {            // 系统没有 WebView，或版本太旧
            setContentView(TextView(this).apply { text = e.message; textSize = 18f; setPadding(64, 200, 64, 64) })
            return
        }
        stage = view
        view.onCrash = { closeStage(); if (!isDestroyed) openStage() }
        setContentView(view)
        ViewCompat.setOnApplyWindowInsetsListener(view) { _, insets ->
            val cut = insets.getInsets(WindowInsetsCompat.Type.displayCutout())
            view.setSafeArea(cut.left, cut.top, cut.right, cut.bottom)
            insets
        }
        ViewCompat.requestApplyInsets(view)
        view.setPlaying(started)
    }

    private fun closeStage() { stage?.close(); stage = null }

    override fun onStart() { super.onStart(); started = true; stage?.setPlaying(true) }

    override fun onStop() {
        started = false
        modules.forEach { it.onStop() }
        stage?.setPlaying(false)
        super.onStop()
    }

    override fun onDestroy() { closeStage(); super.onDestroy() }

    private inner class AppModule : BridgeModule {
        override val name = "app"
        override suspend fun call(method: String, params: JSONObject): Any? = when (method) {
            "exit" -> moveTaskToBack(true)
            else -> unknownMethod("app.$method")
        }
    }
}
