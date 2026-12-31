package expo.modules.guardianblocker

import android.graphics.Rect
import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import java.util.ArrayDeque

data class TabShieldTarget(
  val id: String,
  val label: String,
  val bounds: Rect
)

/**
 * Detects short-form feeds inside native social apps AND locates bottom navigation tab buttons
 * (Reels, Explore, YouTube Shorts) so Sober can place a touch-shield overlay directly over them.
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
   * Locates bottom navigation tab button bounds for Reels, Explore, and YouTube Shorts.
   * Only matches visible buttons inside the bottom 22% of the screen so mid-feed text is never covered.
   */
  fun findTabShieldTargets(
    packageName: String,
    root: AccessibilityNodeInfo,
    enabledFeatures: Set<String>,
    screenHeightPx: Int
  ): List<TabShieldTarget> {
    if (enabledFeatures.isEmpty() || screenHeightPx <= 0) return emptyList()

    val minBottomTopPx = (screenHeightPx * 0.78f).toInt()
    val maxTabHeightPx = (screenHeightPx * 0.14f).toInt()
    val targets = ArrayList<TabShieldTarget>(2)

    if (packageName == INSTAGRAM_PKG) {
      if (enabledFeatures.contains(KEY_IG_REELS)) {
        val rect = findNodeBounds(
          root = root,
          viewIds = listOf("com.instagram.android:id/clips_tab"),
          descKeywords = listOf("reels"),
          minTopPx = minBottomTopPx,
          maxHeightPx = maxTabHeightPx
        )
        if (rect != null) {
          targets.add(TabShieldTarget("ig_reels_tab", "Instagram Reels", rect))
        }
      }

      if (enabledFeatures.contains(KEY_IG_EXPLORE)) {
        val rect = findNodeBounds(
          root = root,
          viewIds = listOf("com.instagram.android:id/search_tab"),
          descKeywords = listOf("search and explore", "explore"),
          minTopPx = minBottomTopPx,
          maxHeightPx = maxTabHeightPx
        )
        if (rect != null) {
          targets.add(TabShieldTarget("ig_explore_tab", "Instagram Explore", rect))
        }
      }
    }

    if ((packageName == YOUTUBE_PKG || packageName.contains("youtube")) &&
      enabledFeatures.contains(KEY_YT_SHORTS)
    ) {
      val rect = findNodeBounds(
        root = root,
        viewIds = listOf("$packageName:id/pivot_bar_shorts"),
        descKeywords = listOf("shorts"),
        minTopPx = minBottomTopPx,
        maxHeightPx = maxTabHeightPx
      )
      if (rect != null) {
        targets.add(TabShieldTarget("yt_shorts_tab", "YouTube Shorts", rect))
      }
    }

    return targets
  }

  @Suppress("DEPRECATION")
  private fun findNodeBounds(
    root: AccessibilityNodeInfo,
    viewIds: List<String>,
    descKeywords: List<String>,
    minTopPx: Int,
    maxHeightPx: Int
  ): Rect? {
    for (id in viewIds) {
      var nodes: List<AccessibilityNodeInfo>? = null
      try {
        nodes = root.findAccessibilityNodeInfosByViewId(id)
        if (!nodes.isNullOrEmpty()) {
          for (n in nodes) {
            val rect = extractValidBottomTabRect(n, minTopPx, maxHeightPx)
            if (rect != null) return rect
          }
        }
      } catch (_: Exception) {
      } finally {
        recycleAll(nodes)
      }
    }

    for (kw in descKeywords) {
      var nodes: List<AccessibilityNodeInfo>? = null
      try {
        nodes = root.findAccessibilityNodeInfosByText(kw)
        if (!nodes.isNullOrEmpty()) {
          for (n in nodes) {
            val desc = n.contentDescription?.toString()?.trim()?.lowercase() ?: ""
            val txt = n.text?.toString()?.trim()?.lowercase() ?: ""
            val matchesLabel = desc == kw ||
              desc.startsWith("$kw,") ||
              desc.startsWith("$kw ") ||
              txt == kw
            if (!matchesLabel) continue
            val rect = extractValidBottomTabRect(n, minTopPx, maxHeightPx)
            if (rect != null) return rect
          }
        }
      } catch (_: Exception) {
      } finally {
        recycleAll(nodes)
      }
    }

    return null
  }

  private fun extractValidBottomTabRect(
    node: AccessibilityNodeInfo,
    minTopPx: Int,
    maxHeightPx: Int
  ): Rect? {
    if (!node.isVisibleToUser) return null
    val rect = Rect()
    node.getBoundsInScreen(rect)
    if (rect.width() <= 0 || rect.height() <= 0) return null
    if (rect.top < minTopPx || rect.height() > maxHeightPx) return null
    return rect
  }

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
      recycleAll(nodes)
    }
  }

  @Suppress("DEPRECATION")
  private fun recycleAll(nodes: List<AccessibilityNodeInfo>?) {
    if (nodes == null || Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
    for (n in nodes) {
      try {
        n.recycle()
      } catch (_: Exception) {
      }
    }
  }
}
