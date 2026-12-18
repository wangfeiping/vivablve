package com.wangfeiping.vivablve.commerce

import android.app.Activity
import android.content.Context
import android.util.Log
import com.wangfeiping.vivablve.core.PreferencesStore
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.util.UUID

/**
 * 商业系统：购买（消耗品 / 永久 / 订阅）、激励广告、用户权益。
 * 发放的东西先记进 [Ledger]，游戏通过 claims / ack 领取，权益通过 [perks] 查询。
 */
class CommerceSystem(context: Context) : PurchaseSink {
    private val ledger = Ledger(PreferencesStore(context, "commerce"))
    private val listeners = LinkedHashSet<() -> Unit>()
    private val scope = MainScope()

    val store: Store = when {
        BuildConfig.SIMULATED -> SimulatedStore(this) { ledger.owned(now()) }
        BuildConfig.PLAY_LICENSE_KEY.isBlank() -> UnavailableStore("商店还没有配置")
        else -> PlayStore(context.applicationContext, BuildConfig.PLAY_LICENSE_KEY, this)
    }
    val ads: RewardedAds? = when {
        BuildConfig.SIMULATED -> SimulatedAds()
        BuildConfig.ADMOB_REWARDED_ID.isBlank() -> null
        else -> AdMobAds(context.applicationContext, BuildConfig.ADMOB_REWARDED_ID)
    }

    val perks get() = Perks.of(ledger.owned(now()))
    val pending get() = ledger.pending

    fun addListener(fn: () -> Unit) = listeners.add(fn)
    fun removeListener(fn: () -> Unit) = listeners.remove(fn)
    private fun changed() = listeners.toList().forEach { it() }

    /** 后台核对购买（启动、回到前台时）；失败（离线）不影响已有权益。 */
    fun refresh() = scope.launch { runCatching { store.sync() }.onFailure { Log.i("Whale", "核对购买：${it.message}") } }

    suspend fun buy(activity: Activity, product: Product) = store.buy(activity, product)

    fun suppliesLeft() = ledger.suppliesLeft(today())

    /** 领每日补给：没有通行证时看一段广告。 */
    suspend fun takeSupply(activity: Activity) {
        check(suppliesLeft() > 0) { "今天的补给领完了" }
        if (!perks.noAds) {
            val ads = checkNotNull(ads) { "广告暂不可用" }
            check(ads.show(activity)) { "看完广告才能领取" }
        }
        ledger.grantSupply(UUID.randomUUID().toString(), today())
        changed()
    }

    fun ack(ids: Collection<String>) = ledger.ack(ids)

    // ---------- PurchaseSink
    override fun consumable(token: String, product: Product, quantity: Int) {
        if (ledger.grantPurchase(token, product, quantity)) changed()
    }

    override fun owned(product: Product) {
        val before = perks
        ledger.addOwned(product, now())
        if (perks != before) changed()
    }

    override fun ownedAll(products: Set<Product>) {
        val before = perks
        ledger.setOwned(products, now())
        if (perks != before) changed()
    }

    private fun now() = System.currentTimeMillis()
    private fun today() = LocalDate.now().toString()
}
