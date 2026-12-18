package com.wangfeiping.vivablve.commerce

/** 商品。[id] 与 Google Play 控制台里建的商品 ID 一致。 */
enum class Product(
    val id: String,
    val type: Type,
    val title: String,
    val description: String,
    val food: Int = 0,
    val simulatedPrice: String,
) {
    FOOD_PACK("whale_food_pack", Type.CONSUMABLE, "一大群沙丁鱼", "20 群沙丁鱼，随时投喂", food = 20, simulatedPrice = "¥6"),
    PASS("whale_pass", Type.LIFETIME, "海湾通行证", "永久解锁全部场景和高清录制，每日补给免看广告", simulatedPrice = "¥30"),
    GUARDIAN("whale_guardian_monthly", Type.SUBSCRIPTION, "鲸鱼守护者（月度）", "包含通行证的全部权益，沙丁鱼产量翻倍", simulatedPrice = "¥12/月");

    enum class Type { CONSUMABLE, LIFETIME, SUBSCRIPTION }

    companion object { fun of(id: String) = entries.find { it.id == id } }
}

/** 用户权益：由拥有的商品推出，各子系统只看这里，不关心是怎么买的。 */
data class Perks(val allScenes: Boolean = false, val hd: Boolean = false, val noAds: Boolean = false, val doubleFood: Boolean = false) {
    fun toMap() = mapOf("allScenes" to allScenes, "hd" to hd, "noAds" to noAds, "doubleFood" to doubleFood)

    companion object {
        fun of(owned: Set<Product>): Perks {
            val pass = Product.PASS in owned || Product.GUARDIAN in owned
            return Perks(allScenes = pass, hd = pass, noAds = pass, doubleFood = Product.GUARDIAN in owned)
        }
    }
}

/** 每日补给（激励广告）：每天 [PER_DAY] 次，每次 [FOOD] 群鱼。 */
object DailySupply {
    const val PER_DAY = 5
    const val FOOD = 2
}
