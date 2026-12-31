package expo.modules.guardianblocker

import android.view.accessibility.AccessibilityNodeInfo

/**
 * Detects addictive short-form feeds inside native apps across multiple OEM/app-version view IDs.
 */
object ShortsPlatformManager {
  const val KEY_IG_REELS = "ig_reels"
  const val KEY_IG_EXPLORE = "ig_explore"
  const val KEY_YT_SHORTS = "yt_shorts"
  const val KEY_SNAP_SPOTLIGHT = "snap_spotlight"
  const val KEY_REDDIT_SHORTS = "reddit_shorts"

  private const val INSTAGRAM_PKG = "com.instagram.android"
  private const val YOUTUBE_PKG = "com.google.android.youtube"
  private const val SNAPCHAT_PKG = "com.snapchat.android"
  private const val REDDIT_PKG = "com.reddit.frontpage"

  private val IG_REELS_IDS = listOf(
    "com.instagram.android:id/clips_video_container",
    "com.instagram.android:id/clips_viewer_view_pager2",
    "com.instagram.android:id/clips_swipe_refresh_container",
    "com.instagram.android:id/clips_media_component"
  )

  private val IG_EXPLORE_IDS = listOf(
    "com.instagram.android:id/action_bar_search_edit_text",
    "com.instagram.android:id/explore_grid_view",
    "com.instagram.android:id/search_tab"
  )

  private val YT_SHORTS_SUFFIXES = listOf(
    ":id/reel_player_underlay",
    ":id/reel_watch_fragment_root",
    ":id/reel_recycler",
    ":id/shorts_player_container"
  )

  private val INSTAGRAM_SHORTS_URLS = listOf("instagram.com/reels")
  private val INSTAGRAM_EXPLORE_URLS = listOf("instagram.com/explore")
  private val YOUTUBE_SHORTS_URLS = listOf("youtube.com/shorts", "m.youtube.com/shorts")
  private val SNAP_URLS = listOf("snapchat.com/spotlight", "snapchat.com/discover")

  fun isMonitoredPackage(pkg: String, enabledFeatures: Set<String>): Boolean {
    if (enabledFeatures.isEmpty()) return false
    return when {
      pkg == INSTAGRAM_PKG ->
        enabledFeatures.contains(KEY_IG_REELS) || enabledFeatures.contains(KEY_IG_EXPLORE)
      pkg == YOUTUBE_PKG || pkg.contains("youtube") ->
        enabledFeatures.contains(KEY_YT_SHORTS)
      pkg == SNAPCHAT_PKG ->
        enabledFeatures.contains(KEY_SNAP_SPOTLIGHT)
      pkg == REDDIT_PKG ->
        enabledFeatures.contains(KEY_REDDIT_SHORTS)
      else -> false
    }
  }

  fun detectOpenShortFeed(
    packageName: String,
    root: AccessibilityNodeInfo,
    enabledFeatures: Set<String>
  ): String? {
    if (enabledFeatures.isEmpty()) return null

    if (packageName == INSTAGRAM_PKG) {
      if (enabledFeatures.contains(KEY_IG_REELS) &&
        IG_REELS_IDS.any { hasNodeById(root, it) }
      ) {
        return "Instagram Reels"
      }
      if (enabledFeatures.contains(KEY_IG_EXPLORE) &&
        IG_EXPLORE_IDS.any { hasNodeById(root, it) }
      ) {
        return "Instagram Explore"
      }
    }

    if (packageName == YOUTUBE_PKG || packageName.contains("youtube")) {
      if (enabledFeatures.contains(KEY_YT_SHORTS) &&
        YT_SHORTS_SUFFIXES.any { hasNodeById(root, "$packageName$it") }
      ) {
        return "YouTube Shorts"
      }
    }

    if (packageName == SNAPCHAT_PKG && enabledFeatures.contains(KEY_SNAP_SPOTLIGHT)) {
      if (hasNodeById(root, "com.snapchat.android:id/spotlight_card_static_thumbnail") ||
        hasNodeById(root, "com.snapchat.android:id/df_large_story")
      ) {
        return "Snapchat Spotlight"
      }
    }

    if (packageName == REDDIT_PKG && enabledFeatures.contains(KEY_REDDIT_SHORTS)) {
      if (hasNodeById(root, "com.reddit.frontpage:id/feed_vertical_pager") ||
        root.viewIdResourceName == "feed_vertical_pager"
      ) {
        return "Reddit Video Feed"
      }
    }

    return null
  }

  fun detectBlockedShortUrl(normalizedUrl: String, enabledFeatures: Set<String>): String? {
    if (enabledFeatures.contains(KEY_IG_REELS) &&
      INSTAGRAM_SHORTS_URLS.any { normalizedUrl.contains(it) }
    ) {
      return "Instagram Reels"
    }
    if (enabledFeatures.contains(KEY_IG_EXPLORE) &&
      INSTAGRAM_EXPLORE_URLS.any { normalizedUrl.contains(it) }
    ) {
      return "Instagram Explore"
    }
    if (enabledFeatures.contains(KEY_YT_SHORTS) &&
      YOUTUBE_SHORTS_URLS.any { normalizedUrl.contains(it) }
    ) {
      return "YouTube Shorts"
    }
    if (enabledFeatures.contains(KEY_SNAP_SPOTLIGHT) &&
      SNAP_URLS.any { normalizedUrl.contains(it) }
    ) {
      return "Snapchat Spotlight"
    }
    return null
  }

  private fun hasNodeById(root: AccessibilityNodeInfo, viewId: String): Boolean {
    return try {
      root.findAccessibilityNodeInfosByViewId(viewId).isNotEmpty()
    } catch (_: Exception) {
      false
    }
  }
}
