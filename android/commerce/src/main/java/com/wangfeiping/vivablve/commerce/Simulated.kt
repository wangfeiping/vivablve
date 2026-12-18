package com.wangfeiping.vivablve.commerce

import android.app.Activity
import android.app.AlertDialog
import kotlinx.coroutines.suspendCancellableCoroutine
import java.util.UUID
import kotlin.coroutines.resume

/** 调试用：不连商店、不扣款，弹个对话框代替付款页和广告。只在 debug 版、且 vivablve.simulateCommerce=true 时使用。 */
class SimulatedStore(private val sink: PurchaseSink, private val owned: () -> Set<Product>) : Store {
    override val kind = "simulated"
    override suspend fun prices() = Product.entries.associateWith { it.simulatedPrice }

    override suspend fun buy(activity: Activity, product: Product): BuyResult {
        if (!confirm(activity, "模拟购买", "${product.title}（${product.simulatedPrice}）\n不会真的扣款。", "购买")) return BuyResult.CANCELED
        if (product.type == Product.Type.CONSUMABLE) sink.consumable("sim-${UUID.randomUUID()}", product, 1) else sink.owned(product)
        return BuyResult.PURCHASED
    }

    override suspend fun sync() = sink.ownedAll(owned())     // 模拟的订阅一直有效
}

class SimulatedAds : RewardedAds {
    override suspend fun show(activity: Activity) = confirm(activity, "模拟广告", "这里会播放一段激励广告。", "看完了")
}

private suspend fun confirm(activity: Activity, title: String, message: String, ok: String) = suspendCancellableCoroutine { c ->
    val dialog = AlertDialog.Builder(activity).setTitle(title).setMessage(message)
        .setPositiveButton(ok) { _, _ -> if (c.isActive) c.resume(true) }
        .setNegativeButton("取消") { _, _ -> if (c.isActive) c.resume(false) }
        .setOnCancelListener { if (c.isActive) c.resume(false) }
        .show()
    c.invokeOnCancellation { dialog.dismiss() }
}
