package com.wangfeiping.vivablve.commerce

import android.app.Activity
import android.content.Intent
import android.net.Uri
import com.wangfeiping.vivablve.core.BridgeModule
import com.wangfeiping.vivablve.core.unknownMethod
import org.json.JSONObject

/** 网页的 `commerce.*`。壁纸、屏保没有 [activity]，只能查询权益。 */
class CommerceModule(private val system: CommerceSystem, private val activity: Activity?) : BridgeModule {
    override val name = "commerce"
    private val onChange: () -> Unit = { emit("commerce.changed", null) }
    private var emit: (String, Any?) -> Unit = { _, _ -> }

    override fun attach(emit: (event: String, data: Any?) -> Unit) {
        this.emit = emit
        system.addListener(onChange)
        if (activity != null) system.refresh()
    }

    override fun detach() { system.removeListener(onChange) }

    override suspend fun call(method: String, params: JSONObject): Any? = when (method) {
        "perks" -> system.perks.toMap()
        "claims" -> system.pending.map { mapOf("id" to it.id, "food" to it.food) }
        "ack" -> params.getJSONArray("ids").let { a -> system.ack((0 until a.length()).map(a::getString)) }
        "catalog" -> catalog()
        "buy" -> system.buy(requireActivity(), Product.of(params.getString("id")) ?: error("没有这件商品")).id
        "restore" -> system.store.sync()
        "reward" -> system.takeSupply(requireActivity())
        "privacy" -> system.ads?.showPrivacyOptions(requireActivity())
        "manage" -> requireActivity().let {
            it.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse("https://play.google.com/store/account/subscriptions?package=${it.packageName}")))
        }
        else -> unknownMethod("commerce.$method")
    }

    private suspend fun catalog(): Map<String, Any?> {
        val prices = runCatching { system.store.prices() }.getOrDefault(emptyMap())
        val owned = system.perks
        val store = if (prices.isEmpty()) "unavailable" else system.store.kind
        return mapOf(
            "store" to store,
            "products" to Product.entries.filter { it in prices }.map {
                mapOf("id" to it.id, "title" to it.title, "description" to it.description, "price" to prices[it],
                    "owned" to when (it) { Product.PASS -> owned.noAds; Product.GUARDIAN -> owned.doubleFood; else -> false })
            },
            "ad" to mapOf("available" to (system.ads != null || owned.noAds), "left" to system.suppliesLeft(), "food" to DailySupply.FOOD),
            "privacy" to (system.ads?.privacyOptionsRequired == true),
        )
    }

    private fun requireActivity() = activity ?: error("请在应用里操作")
}
