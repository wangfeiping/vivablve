package com.wangfeiping.vivablve.commerce

import com.wangfeiping.vivablve.core.KeyValueStore
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class LedgerTest {
    private class Memory : KeyValueStore {
        val map = HashMap<String, String>()
        override fun get(key: String) = map[key]
        override fun put(key: String, value: String) { map[key] = value }
    }

    private val mem = Memory()
    private val ledger = Ledger(mem)

    @Test fun sameTokenGrantedOnce() {
        assertTrue(ledger.grantPurchase("tok-1", Product.FOOD_PACK, 2))
        assertFalse(ledger.grantPurchase("tok-1", Product.FOOD_PACK, 2))
        assertEquals(listOf(40), ledger.pending.map { it.food })
        assertTrue(ledger.handled("tok-1"))
        // 重新打开账本（进程重启）后仍然认得
        assertFalse(Ledger(mem).grantPurchase("tok-1", Product.FOOD_PACK, 2))
    }

    @Test fun ackRemovesOnlyClaimed() {
        ledger.grantPurchase("a", Product.FOOD_PACK, 1)
        ledger.grantSupply("x", "2026-12-18")
        val ids = ledger.pending.map { it.id }
        assertEquals(2, ids.toSet().size)
        ledger.ack(listOf(ids[0]))
        assertEquals(listOf(ids[1]), ledger.pending.map { it.id })
    }

    @Test fun dailySupplyResetsNextDay() {
        repeat(DailySupply.PER_DAY) { ledger.grantSupply("s$it", "2026-12-18") }
        assertEquals(0, ledger.suppliesLeft("2026-12-18"))
        assertEquals(DailySupply.PER_DAY, ledger.suppliesLeft("2026-12-19"))
    }

    @Test fun subscriptionExpiresWhenNotVerified() {
        ledger.setOwned(setOf(Product.PASS, Product.GUARDIAN), 0)
        assertEquals(setOf(Product.PASS, Product.GUARDIAN), ledger.owned(Ledger.OFFLINE_GRACE - 1))
        assertEquals(setOf(Product.PASS), ledger.owned(Ledger.OFFLINE_GRACE))
        ledger.setOwned(emptySet(), 10)      // 商店核对：已退款
        assertEquals(emptySet<Product>(), ledger.owned(10))
    }

    @Test fun perks() {
        assertEquals(Perks(), Perks.of(emptySet()))
        assertEquals(Perks(allScenes = true, hd = true, noAds = true), Perks.of(setOf(Product.PASS)))
        assertTrue(Perks.of(setOf(Product.GUARDIAN)).doubleFood)
    }
}
