package com.wangfeiping.vivablve

import android.app.Activity
import android.app.Application
import com.wangfeiping.vivablve.commerce.CommerceModule
import com.wangfeiping.vivablve.commerce.CommerceSystem
import com.wangfeiping.vivablve.core.StageHost
import com.wangfeiping.vivablve.core.StageKind
import com.wangfeiping.vivablve.game.FarmStore
import com.wangfeiping.vivablve.game.GameModule
import com.wangfeiping.vivablve.wallpaper.WallpaperModule
import com.wangfeiping.vivablve.wallpaper.WallpaperSystem

/** 组装三个子系统。它们互不依赖，只在这里相连（例如高清录制需要会员权益）。 */
class VivaBlveApplication : Application(), StageHost, WallpaperSystem.Owner {
    private val farm by lazy { FarmStore(this) }
    private val commerce by lazy { CommerceSystem(this) }
    override val wallpaperSystem by lazy { WallpaperSystem(this, hdAllowed = { commerce.perks.hd }) }

    override fun bridgeModules(kind: StageKind, activity: Activity?) = listOf(
        GameModule(farm, writable = kind == StageKind.GAME),
        WallpaperModule(wallpaperSystem, activity),
        CommerceModule(commerce, activity),
    )
}
