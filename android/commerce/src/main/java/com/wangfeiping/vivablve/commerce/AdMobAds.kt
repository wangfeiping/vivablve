package com.wangfeiping.vivablve.commerce

import android.app.Activity
import android.content.Context
import com.google.android.gms.ads.AdError
import com.google.android.gms.ads.AdRequest
import com.google.android.gms.ads.FullScreenContentCallback
import com.google.android.gms.ads.LoadAdError
import com.google.android.gms.ads.MobileAds
import com.google.android.gms.ads.rewarded.RewardedAd
import com.google.android.gms.ads.rewarded.RewardedAdLoadCallback
import com.google.android.ump.ConsentInformation
import com.google.android.ump.ConsentRequestParameters
import com.google.android.ump.UserMessagingPlatform
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

/** AdMob 激励广告。先按 UMP 征求同意（欧洲经济区等地区法规要求），同意后才初始化 SDK、请求广告。 */
class AdMobAds(context: Context, private val unitId: String) : RewardedAds {
    private val consent: ConsentInformation = UserMessagingPlatform.getConsentInformation(context)
    private var initialized = false

    override val privacyOptionsRequired
        get() = consent.privacyOptionsRequirementStatus == ConsentInformation.PrivacyOptionsRequirementStatus.REQUIRED

    override fun showPrivacyOptions(activity: Activity) = UserMessagingPlatform.showPrivacyOptionsForm(activity) {}

    override suspend fun show(activity: Activity): Boolean {
        askConsent(activity)
        check(consent.canRequestAds()) { "需要先在广告隐私选项里同意" }
        if (!initialized) {
            withContext(Dispatchers.IO) { MobileAds.initialize(activity.applicationContext) }
            initialized = true
        }
        val ad = suspendCancellableCoroutine { c ->
            RewardedAd.load(activity, unitId, AdRequest.Builder().build(), object : RewardedAdLoadCallback() {
                override fun onAdLoaded(ad: RewardedAd) = c.resume(ad)
                override fun onAdFailedToLoad(e: LoadAdError) = c.resumeWithException(IllegalStateException("暂时没有广告，请稍后再试（${e.code}）"))
            })
        }
        return suspendCancellableCoroutine { c ->
            var earned = false
            ad.fullScreenContentCallback = object : FullScreenContentCallback() {
                override fun onAdDismissedFullScreenContent() = c.resume(earned)
                override fun onAdFailedToShowFullScreenContent(e: AdError) = c.resumeWithException(IllegalStateException("广告播放失败"))
            }
            ad.show(activity) { earned = true }
        }
    }

    private suspend fun askConsent(activity: Activity) = suspendCancellableCoroutine { c ->
        consent.requestConsentInfoUpdate(activity, ConsentRequestParameters.Builder().build(), {
            UserMessagingPlatform.loadAndShowConsentFormIfRequired(activity) { c.resume(Unit) }
        }, { c.resume(Unit) })      // 查询失败：沿用上次的同意状态
    }
}
