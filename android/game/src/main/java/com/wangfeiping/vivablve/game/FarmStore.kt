package com.wangfeiping.vivablve.game

import android.content.Context
import android.util.AtomicFile
import android.util.Log
import com.wangfeiping.vivablve.core.BridgeModule
import com.wangfeiping.vivablve.core.unknownMethod
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.FileNotFoundException

/** 养殖存档。内容由 html5/game/farm.js 解释，这里只负责可靠地保存（写到一半断电不会损坏旧存档）。 */
class FarmStore(context: Context) {
    private val file = AtomicFile(File(context.filesDir, "farm.json"))

    fun load(): JSONObject? = try {
        JSONObject(file.readFully().decodeToString())
    } catch (_: FileNotFoundException) {
        null
    } catch (e: JSONException) {
        Log.e("Whale", "存档损坏，重新开始", e)
        null
    }

    fun save(state: JSONObject) {
        val out = file.startWrite()
        try {
            out.write(state.toString().encodeToByteArray())
            file.finishWrite(out)
        } catch (e: Exception) {
            file.failWrite(out)
            throw e
        }
    }
}

/** 网页的 `game.*`。壁纸和屏保只能读存档（显示同一头鲸鱼），不能写。 */
class GameModule(private val store: FarmStore, private val writable: Boolean) : BridgeModule {
    override val name = "game"
    override suspend fun call(method: String, params: JSONObject): Any? = when (method) {
        "load" -> store.load()
        "save" -> { check(writable) { "只读" }; store.save(params.getJSONObject("state")) }
        else -> unknownMethod("game.$method")
    }
}
