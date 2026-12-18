package com.wangfeiping.whale

import android.app.Activity
import android.app.Application
import com.wangfeiping.whale.commerce.CommerceModule
import com.wangfeiping.whale.commerce.CommerceSystem
import com.wangfeiping.whale.core.StageHost
import com.wangfeiping.whale.core.StageKind
import com.wangfeiping.whale.game.FarmStore
import com.wangfeiping.whale.game.GameModule
import com.wangfeiping.whale.wallpaper.WallpaperModule
import com.wangfeiping.whale.wallpaper.WallpaperSystem

/** 组装三个子系统。它们互不依赖，只在这里相连（例如高清录制需要会员权益）。 */
class WhaleApplication : Application(), StageHost, WallpaperSystem.Owner {
    private val farm by lazy { FarmStore(this) }
    private val commerce by lazy { CommerceSystem(this) }
    override val wallpaperSystem by lazy { WallpaperSystem(this, hdAllowed = { commerce.perks.hd }) }

    override fun bridgeModules(kind: StageKind, activity: Activity?) = listOf(
        GameModule(farm, writable = kind == StageKind.GAME),
        WallpaperModule(wallpaperSystem, activity),
        CommerceModule(commerce, activity),
    )
}
