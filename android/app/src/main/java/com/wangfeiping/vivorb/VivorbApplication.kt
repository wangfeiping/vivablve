package com.wangfeiping.vivorb

import android.app.Activity
import android.app.Application
import com.wangfeiping.vivorb.commerce.CommerceModule
import com.wangfeiping.vivorb.commerce.CommerceSystem
import com.wangfeiping.vivorb.core.StageHost
import com.wangfeiping.vivorb.core.StageKind
import com.wangfeiping.vivorb.game.FarmStore
import com.wangfeiping.vivorb.game.GameModule
import com.wangfeiping.vivorb.wallpaper.WallpaperModule
import com.wangfeiping.vivorb.wallpaper.WallpaperSystem

/** 组装三个子系统。它们互不依赖，只在这里相连（例如高清录制需要会员权益）。 */
class VivorbApplication : Application(), StageHost, WallpaperSystem.Owner {
    private val farm by lazy { FarmStore(this) }
    private val commerce by lazy { CommerceSystem(this) }
    override val wallpaperSystem by lazy { WallpaperSystem(this, hdAllowed = { commerce.perks.hd }) }

    override fun bridgeModules(kind: StageKind, activity: Activity?) = listOf(
        GameModule(farm, writable = kind == StageKind.GAME),
        WallpaperModule(wallpaperSystem, activity),
        CommerceModule(commerce, activity),
    )
}
