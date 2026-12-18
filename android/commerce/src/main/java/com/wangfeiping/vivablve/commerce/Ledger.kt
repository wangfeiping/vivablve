package com.wangfeiping.vivablve.commerce

import com.wangfeiping.vivablve.core.KeyValueStore
import org.json.JSONArray
import org.json.JSONObject

/** 一笔待游戏领取的奖励。[id] 唯一：游戏记下领过的编号，重复领取无效。 */
data class Grant(val id: String, val food: Int)

/**
 * 商业系统的账本（持久化）：
 * - 待领取的奖励：购买的消耗品、看完的广告。先写进账本，再向商店确认消耗，崩溃也不会丢；
 * - 处理过的购买凭证：同一笔购买只发一次；
 * - 拥有的非消耗品 / 订阅，以及上次向商店核实的时间（离线时继续有效，订阅最多 [OFFLINE_GRACE] 毫秒）；
 * - 今天领了几次每日补给。
 */
class Ledger(private val store: KeyValueStore) {
    val pending: List<Grant>
        get() = array("grants").objects().map { Grant(it.getString("id"), it.getInt("food")) }

    /** 购买的消耗品到账；这笔凭证处理过就返回 false。 */
    fun grantPurchase(token: String, product: Product, quantity: Int): Boolean {
        val tokens = array("tokens").strings()
        if (token in tokens) return false
        addGrant(Grant("p:${token.hashCode().toUInt()}:${token.length}:${token.takeLast(12)}", product.food * quantity))
        store.put("tokens", JSONArray((tokens + token).takeLast(200)).toString())
        return true
    }

    fun handled(token: String) = token in array("tokens").strings()

    fun grantSupply(id: String, day: String) {
        addGrant(Grant("ad:$id", DailySupply.FOOD))
        store.put("supply", JSONObject().put("day", day).put("count", suppliesTaken(day) + 1).toString())
    }

    fun suppliesLeft(day: String) = (DailySupply.PER_DAY - suppliesTaken(day)).coerceAtLeast(0)

    private fun suppliesTaken(day: String) = store["supply"]?.let { JSONObject(it) }?.takeIf { it.optString("day") == day }?.optInt("count") ?: 0

    /** 游戏已经领取（并存档）的奖励。 */
    fun ack(ids: Collection<String>) {
        store.put("grants", JSONArray(array("grants").objects().filter { it.getString("id") !in ids }).toString())
    }

    private fun addGrant(g: Grant) {
        store.put("grants", JSONArray(array("grants").objects() + JSONObject().put("id", g.id).put("food", g.food)).toString())
    }

    /** 商店核实过的全部非消耗品 / 订阅（替换原来的记录）。 */
    fun setOwned(products: Set<Product>, now: Long) {
        store.put("owned", JSONObject(products.associate { it.id to now }).toString())
    }

    fun addOwned(product: Product, now: Long) {
        store.put("owned", JSONObject(store["owned"] ?: "{}").put(product.id, now).toString())
    }

    fun owned(now: Long): Set<Product> {
        val o = JSONObject(store["owned"] ?: "{}")
        return o.keys().asSequence().mapNotNull { id ->
            Product.of(id)?.takeIf { it.type != Product.Type.SUBSCRIPTION || now - o.getLong(id) < OFFLINE_GRACE }
        }.toSet()
    }

    private fun array(key: String) = JSONArray(store[key] ?: "[]")
    private fun JSONArray.objects() = (0 until length()).map { getJSONObject(it) }
    private fun JSONArray.strings() = (0 until length()).map { getString(it) }

    companion object { const val OFFLINE_GRACE = 7 * 24 * 3600_000L }
}
