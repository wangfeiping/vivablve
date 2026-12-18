package com.wangfeiping.vivablve.commerce

import android.app.Activity

/** 购买的结果。 */
enum class BuyResult(val id: String) { PURCHASED("purchased"), PENDING("pending"), CANCELED("canceled") }

/** 商店确认的购买，交给 [CommerceSystem] 记账。 */
interface PurchaseSink {
    /** 消耗品到账；返回后可以向商店确认消耗。 */
    fun consumable(token: String, product: Product, quantity: Int)
    fun owned(product: Product)
    /** 一次完整的核对：当前拥有的全部非消耗品和订阅。 */
    fun ownedAll(products: Set<Product>)
}

/** 应用商店：Google Play；以后可以加国内安卓商店、iOS 则在 iOS 工程里另写。 */
interface Store {
    /** play | simulated | unavailable */
    val kind: String

    /** 各商品的本地化价格；连不上商店时为空。 */
    suspend fun prices(): Map<Product, String>
    suspend fun buy(activity: Activity, product: Product): BuyResult
    /** 补处理未完成的购买（付款处理中、确认失败），核对拥有的商品。 */
    suspend fun sync()
}

/** 激励广告。 */
interface RewardedAds {
    /** 展示一条广告；用户看完（应得奖励）返回 true。 */
    suspend fun show(activity: Activity): Boolean
    /** 法规要求提供“广告隐私选项”入口（如欧洲经济区）。 */
    val privacyOptionsRequired: Boolean get() = false
    fun showPrivacyOptions(activity: Activity) {}
}

class UnavailableStore(private val reason: String) : Store {
    override val kind = "unavailable"
    override suspend fun prices() = emptyMap<Product, String>()
    override suspend fun buy(activity: Activity, product: Product): BuyResult = error(reason)
    override suspend fun sync() {}
}
