package expo.modules.guardianblocker

import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import java.util.ArrayDeque

/**
 * Detects short-form feeds inside native social apps using both view IDs and a vertical swipe-velocity fallback.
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

  // Note: intentionally excludes action_bar_search_edit_text so DM search keeps working
  private val IG_EXPLORE_IDS = listOf(
    "com.instagram.android:id/explore_grid_view",
    "com.instagram.android:id/explore_action_bar_title",
    "com.instagram.android:id/discovery_grid"
  )

  private val YT_SHORTS_SUFFIXES = listOf(
    ":id/reel_player_underlay",
    ":id/reel_watch_fragment_root",
    ":id/reel_recycler",
    ":id/shorts_player_container"
  )

  private val INSTAGRAM_SHORTS_URLS = listOf("instagram.com/reels")
  private val INSTAGRAM_EXPLORE_URLS = listOf("instagram.com/explore")
  private val YOUTUBE_SHORTS_URLS = listOf("youtube.com/shorts")
  private val SNAP_URLS = listOf("snapchat.com/spotlight", "snapchat.com/discover")

  private val recentScrollTimestamps = ArrayDeque<Long>()
  private var lastScrollPkg: String? = null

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

  /**
   * Swipe-velocity fallback: detects rapid consecutive vertical pager scrolls inside Reels/Shorts apps
   * when Meta or Google renames an internal view ID.
   */
  @Synchronized
  fun recordScrollAndCheckSwipeBurst(
    packageName: String,
    nowMs: Long,
    enabledFeatures: Set<String>
  ): String? {
    if (!isMonitoredPackage(packageName, enabledFeatures)) return null
    if (lastScrollPkg != packageName) {
      recentScrollTimestamps.clear()
      lastScrollPkg = packageName
    }
    recentScrollTimestamps.addLast(nowMs)
    while (recentScrollTimestamps.isNotEmpty() &&
      nowMs - recentScrollTimestamps.first() > 3_200L
    ) {
      recentScrollTimestamps.removeFirst()
    }
    // 4 rapid full-feed scroll gestures within 3.2s triggers only if user is binge-swiping
    if (recentScrollTimestamps.size >= 4) {
      recentScrollTimestamps.clear()
      return when {
        packageName == INSTAGRAM_PKG && enabledFeatures.contains(KEY_IG_REELS) ->
          "Instagram Reels (Swipe Guard)"
        (packageName == YOUTUBE_PKG || packageName.contains("youtube")) &&
          enabledFeatures.contains(KEY_YT_SHORTS) ->
          "YouTube Shorts (Swipe Guard)"
        else -> null
      }
    }
    return null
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
      INSTAGRAM_SHORTS_URLS.any { BrowserManager.urlMatchesRule(normalizedUrl, it) }
    ) {
      return "Instagram Reels"
    }
    if (enabledFeatures.contains(KEY_IG_EXPLORE) &&
      INSTAGRAM_EXPLORE_URLS.any { BrowserManager.urlMatchesRule(normalizedUrl, it) }
    ) {
      return "Instagram Explore"
    }
    if (enabledFeatures.contains(KEY_YT_SHORTS) &&
      YOUTUBE_SHORTS_URLS.any { BrowserManager.urlMatchesRule(normalizedUrl, it) }
    ) {
      return "YouTube Shorts"
    }
    if (enabledFeatures.contains(KEY_SNAP_SPOTLIGHT) &&
      SNAP_URLS.any { BrowserManager.urlMatchesRule(normalizedUrl, it) }
    ) {
      return "Snapchat Spotlight"
    }
    return null
  }

  @Suppress("DEPRECATION")
  private fun hasNodeById(root: AccessibilityNodeInfo, viewId: String): Boolean {
    var nodes: List<AccessibilityNodeInfo>? = null
    return try {
      nodes = root.findAccessibilityNodeInfosByViewId(viewId)
      !nodes.isNullOrEmpty()
    } catch (_: Exception) {
      false
    } finally {
      if (nodes != null && Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
        for (n in nodes) {
          try {
            n.recycle()
          } catch (_: Exception) {
          }
        }
      }
    }
  }
}
