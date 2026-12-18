package com.wangfeiping.vivablve.commerce

import android.app.Activity
import android.content.Context
import android.util.Base64
import android.util.Log
import com.android.billingclient.api.AcknowledgePurchaseParams
import com.android.billingclient.api.BillingClient
import com.android.billingclient.api.BillingClient.BillingResponseCode
import com.android.billingclient.api.BillingClient.ProductType
import com.android.billingclient.api.BillingClientStateListener
import com.android.billingclient.api.BillingFlowParams
import com.android.billingclient.api.BillingResult
import com.android.billingclient.api.ConsumeParams
import com.android.billingclient.api.PendingPurchasesParams
import com.android.billingclient.api.ProductDetails
import com.android.billingclient.api.Purchase
import com.android.billingclient.api.QueryProductDetailsParams
import com.android.billingclient.api.QueryPurchasesParams
import com.android.billingclient.api.acknowledgePurchase
import com.android.billingclient.api.consumePurchase
import com.android.billingclient.api.queryProductDetails
import com.android.billingclient.api.queryPurchasesAsync
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.security.KeyFactory
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

/**
 * Google Play 结算。购买在本机用许可公钥核对签名（[licenseKey]，Play 控制台 → 创收设置）；
 * 有自己的服务器时，应改为把 purchaseToken 发到服务器，用 Google Play Developer API 核实后再发放。
 */
class PlayStore(context: Context, private val licenseKey: String, private val sink: PurchaseSink) : Store {
    override val kind = "play"
    private val scope = MainScope()
    private val lock = Mutex()
    private var details = emptyMap<Product, ProductDetails>()
    private var flow: CompletableDeferred<BuyResult>? = null
    private var connected: CompletableDeferred<BillingResult>? = null

    private val client = BillingClient.newBuilder(context)
        .setListener { result, purchases -> scope.launch { onPurchasesUpdated(result, purchases.orEmpty()) } }
        .enablePendingPurchases(PendingPurchasesParams.newBuilder().enableOneTimeProducts().build())
        .enableAutoServiceReconnection()
        .build()

    private suspend fun connect() {
        if (client.isReady) return
        val wait = connected ?: CompletableDeferred<BillingResult>().also { d ->
            connected = d
            client.startConnection(object : BillingClientStateListener {
                override fun onBillingSetupFinished(result: BillingResult) { d.complete(result) }
                override fun onBillingServiceDisconnected() { connected = null }
            })
        }
        val result = wait.await()
        if (result.responseCode != BillingResponseCode.OK) { connected = null; fail("连接 Google Play", result) }
    }

    override suspend fun prices(): Map<Product, String> {
        connect()
        if (details.isEmpty()) {
            val found = mutableMapOf<Product, ProductDetails>()
            for (type in listOf(ProductType.INAPP, ProductType.SUBS)) {
                val ids = Product.entries.filter { (it.type == Product.Type.SUBSCRIPTION) == (type == ProductType.SUBS) }
                val params = QueryProductDetailsParams.newBuilder()
                    .setProductList(ids.map { QueryProductDetailsParams.Product.newBuilder().setProductId(it.id).setProductType(type).build() })
                    .build()
                val r = withContext(Dispatchers.IO) { client.queryProductDetails(params) }
                if (r.billingResult.responseCode != BillingResponseCode.OK) fail("读取商品", r.billingResult)
                r.productDetailsList.orEmpty().forEach { d -> Product.of(d.productId)?.let { found[it] = d } }
            }
            details = found
        }
        return details.mapValues { (_, d) ->
            d.oneTimePurchaseOfferDetails?.formattedPrice
                ?: d.subscriptionOfferDetails?.firstOrNull()?.pricingPhases?.pricingPhaseList?.lastOrNull()?.formattedPrice.orEmpty()
        }
    }

    override suspend fun buy(activity: Activity, product: Product): BuyResult {
        prices()
        val d = details[product] ?: error("商店里没有这件商品")
        val p = BillingFlowParams.ProductDetailsParams.newBuilder().setProductDetails(d)
        d.subscriptionOfferDetails?.firstOrNull()?.let { p.setOfferToken(it.offerToken) }
        flow?.cancel()
        val wait = CompletableDeferred<BuyResult>().also { flow = it }
        val r = client.launchBillingFlow(activity, BillingFlowParams.newBuilder().setProductDetailsParamsList(listOf(p.build())).build())
        if (r.responseCode != BillingResponseCode.OK) { flow = null; fail("打开付款", r) }
        return wait.await()
    }

    private suspend fun onPurchasesUpdated(result: BillingResult, purchases: List<Purchase>) {
        val wait = flow
        flow = null
        when (result.responseCode) {
            BillingResponseCode.OK -> {
                purchases.forEach { handle(it) }
                wait?.complete(if (purchases.any { it.purchaseState == Purchase.PurchaseState.PURCHASED }) BuyResult.PURCHASED else BuyResult.PENDING)
            }
            BillingResponseCode.USER_CANCELED -> wait?.complete(BuyResult.CANCELED)
            BillingResponseCode.ITEM_ALREADY_OWNED -> { runCatching { sync() }; wait?.complete(BuyResult.PURCHASED) }
            else -> wait?.completeExceptionally(IllegalStateException(message("付款", result)))
        }
    }

    override suspend fun sync() = lock.withLock {
        connect()
        val owned = mutableSetOf<Product>()
        for (type in listOf(ProductType.INAPP, ProductType.SUBS)) {
            val r = client.queryPurchasesAsync(QueryPurchasesParams.newBuilder().setProductType(type).build())
            if (r.billingResult.responseCode != BillingResponseCode.OK) fail("读取购买记录", r.billingResult)
            for (purchase in r.purchasesList) owned += handle(purchase)
        }
        sink.ownedAll(owned)
    }

    /** 处理一笔购买，返回其中仍然拥有的非消耗品 / 订阅。 */
    private suspend fun handle(purchase: Purchase): Set<Product> {
        if (purchase.purchaseState != Purchase.PurchaseState.PURCHASED) return emptySet()
        if (!verify(purchase)) { Log.e("Whale", "购买签名不对，忽略：${purchase.orderId}"); return emptySet() }
        val owned = mutableSetOf<Product>()
        for (product in purchase.products.mapNotNull(Product::of)) {
            if (product.type == Product.Type.CONSUMABLE) {
                sink.consumable(purchase.purchaseToken, product, purchase.quantity)    // 先记账，再消耗
                val r = client.consumePurchase(ConsumeParams.newBuilder().setPurchaseToken(purchase.purchaseToken).build())
                if (r.billingResult.responseCode != BillingResponseCode.OK) Log.w("Whale", message("确认消耗", r.billingResult))
            } else {
                owned += product
                sink.owned(product)
            }
        }
        if (owned.isNotEmpty() && !purchase.isAcknowledged) {     // 三天内不确认，Google Play 会自动退款
            val r = client.acknowledgePurchase(AcknowledgePurchaseParams.newBuilder().setPurchaseToken(purchase.purchaseToken).build())
            if (r.responseCode != BillingResponseCode.OK) Log.w("Whale", message("确认购买", r))
        }
        return owned
    }

    private fun verify(purchase: Purchase): Boolean = try {
        val key = KeyFactory.getInstance("RSA").generatePublic(X509EncodedKeySpec(Base64.decode(licenseKey, Base64.DEFAULT)))
        Signature.getInstance("SHA1withRSA").run {
            initVerify(key)
            update(purchase.originalJson.toByteArray())
            verify(Base64.decode(purchase.signature, Base64.DEFAULT))
        }
    } catch (e: Exception) {
        Log.e("Whale", "无法核对签名", e)
        false
    }

    private fun message(what: String, r: BillingResult) = when (r.responseCode) {
        BillingResponseCode.SERVICE_UNAVAILABLE, BillingResponseCode.NETWORK_ERROR -> "$what 失败：网络不通"
        BillingResponseCode.BILLING_UNAVAILABLE -> "$what 失败：这台设备不能使用 Google Play 付款"
        else -> "$what 失败（${r.responseCode}）${r.debugMessage}"
    }

    private fun fail(what: String, r: BillingResult): Nothing = throw IllegalStateException(message(what, r))
}
