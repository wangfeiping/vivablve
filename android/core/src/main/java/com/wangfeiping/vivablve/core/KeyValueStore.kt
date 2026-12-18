package com.wangfeiping.vivablve.core

import android.content.Context
import androidx.core.content.edit

/** 简单的持久化键值。[put] 返回时已写入磁盘：发放权益后才能向商店确认，不能丢。 */
interface KeyValueStore {
    operator fun get(key: String): String?
    fun put(key: String, value: String)
}

class PreferencesStore(context: Context, name: String) : KeyValueStore {
    private val prefs = context.applicationContext.getSharedPreferences(name, Context.MODE_PRIVATE)
    override fun get(key: String): String? = prefs.getString(key, null)
    override fun put(key: String, value: String) = prefs.edit(commit = true) { putString(key, value) }
}
