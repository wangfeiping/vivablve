package com.wangfeiping.vivablve.core

import android.net.Uri
import android.util.Log
import android.webkit.WebView
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebMessageCompat
import androidx.webkit.WebViewCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

/** 一个子系统向网页开放的方法，网页用 `名字.方法` 调用。在主线程上执行。 */
interface BridgeModule {
    val name: String

    /** 返回 null、Boolean、数字、String、Map、List 或 JSONObject / JSONArray；抛出的异常信息会显示给用户。 */
    suspend fun call(method: String, params: JSONObject): Any?

    /** 网页就绪后调用一次：可以保存 [emit] 以便主动通知网页。 */
    fun attach(emit: (event: String, data: Any?) -> Unit) {}

    /** 界面退到后台。 */
    fun onStop() {}

    /** 网页关闭：取消订阅、停止未完成的工作。 */
    fun detach() {}
}

fun unknownMethod(method: String): Nothing = throw IllegalArgumentException("未知的方法：$method")

/** 网页 ↔ 应用的 JSON 消息，协议见 html5/game/host.js。只接受 [ORIGIN] 的主框架发来的消息。 */
internal class Bridge(private val webView: WebView, private val modules: List<BridgeModule>, private val scope: CoroutineScope) {
    private var reply: JavaScriptReplyProxy? = null

    init {
        WebViewCompat.addWebMessageListener(webView, "whaleHost", setOf(ORIGIN)) { _, message, _, isMainFrame, proxy ->
            if (isMainFrame) receive(message, proxy)
        }
        modules.forEach { it.attach(::emit) }
    }

    fun emit(event: String, data: Any?) {
        reply?.postMessage(JSONObject().put("event", event).put("data", JSONObject.wrap(data)).toString())
    }

    private fun receive(message: WebMessageCompat, proxy: JavaScriptReplyProxy) {
        reply = proxy
        val request = JSONObject(message.data ?: return)
        val (module, method) = request.getString("method").split('.', limit = 2)
        scope.launch {
            val answer = JSONObject().put("id", request.getInt("id"))
            try {
                val target = modules.find { it.name == module } ?: unknownMethod("$module.$method")
                answer.put("result", JSONObject.wrap(target.call(method, request.optJSONObject("params") ?: JSONObject())))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "$module.$method", e)
                answer.put("error", e.message ?: e.javaClass.simpleName)
            }
            proxy.postMessage(answer.toString())
        }
    }

    fun close() = modules.forEach { it.detach() }

    companion object {
        const val ORIGIN = "https://appassets.androidplatform.net"
        const val TAG = "Whale"
        val HOST: String = Uri.parse(ORIGIN).host!!
    }
}
