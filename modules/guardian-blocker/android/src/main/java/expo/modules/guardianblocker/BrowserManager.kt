package expo.modules.guardianblocker

import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo
import java.util.Locale

/**
 * Extracts active browser URLs safely (recycling child nodes pre-API 33, stripping AMP,
 * guarding against generic search IDs & title-text false negatives, and matching strict host + path prefixes).
 */
object BrowserManager {
  private val URL_BAR_ID_SUFFIXES = listOf(
    ":id/url_bar",
    ":id/mozac_browser_toolbar_url_view",
    ":id/location_bar_edit_text",
    ":id/omnibarTextInput",
    ":id/url_field",
    ":id/addressbarEdit",
    ":id/bro_omnibar_address_title_text",
    ":id/cbn_tv_title"
  )

  fun extractNormalizedUrl(root: AccessibilityNodeInfo, browserPackage: String): String? {
    var dropdownNodes: List<AccessibilityNodeInfo>? = null
    try {
      dropdownNodes = root.findAccessibilityNodeInfosByViewId("$browserPackage:id/omnibox_suggestions_dropdown")
      if (!dropdownNodes.isNullOrEmpty()) {
        return null
      }
    } catch (_: Exception) {
    } finally {
      recycleAllCompat(dropdownNodes)
    }

    for (suffix in URL_BAR_ID_SUFFIXES) {
      var nodes: List<AccessibilityNodeInfo>? = null
      try {
        nodes = root.findAccessibilityNodeInfosByViewId(browserPackage + suffix)
        if (nodes.isNullOrEmpty()) continue
        for (node in nodes) {
          if (node.isFocused) continue
          val candidates = listOfNotNull(
            node.text?.toString(),
            node.contentDescription?.toString()
          )
          for (rawCandidate in candidates) {
            val cleaned = cleanCandidateUrl(rawCandidate)
            if (cleaned != null) {
              return cleaned
            }
          }
        }
      } catch (_: Exception) {
      } finally {
        recycleAllCompat(nodes)
      }
    }
    return null
  }

  private fun cleanCandidateUrl(rawCandidate: String): String? {
    var raw = rawCandidate.trim().lowercase(Locale.US)
    if (raw.isEmpty() || raw.contains(" ") || !raw.contains(".")) {
      return null
    }
    raw = raw
      .replace("google.com/amp/s/amp.", "")
      .replace("google.com/amp/s/", "")
    val normalized = GuardianStateStore.normalizeUrlRule(raw)
    val host = normalized.substringBefore('/').substringBefore('?')
    if (!host.contains('.')) return null
    return normalized
  }

  /**
   * Matches normalized URL against rule strictly by host (or subdomain) + path prefix.
   * Prevents query-string false positives like search?q=instagram.com/reels.
   */
  fun urlMatchesRule(normalizedUrl: String, rule: String): Boolean {
    val cleanRule = GuardianStateStore.normalizeUrlRule(rule)
    if (cleanRule.isEmpty()) return false

    val urlNoQuery = normalizedUrl.substringBefore('?').substringBefore('#')
    val urlHost = urlNoQuery.substringBefore('/')
    val urlPath = if (urlNoQuery.contains('/')) "/${urlNoQuery.substringAfter('/')}" else ""

    val ruleNoQuery = cleanRule.substringBefore('?').substringBefore('#')
    val ruleHost = ruleNoQuery.substringBefore('/')
    val rulePath = if (ruleNoQuery.contains('/')) "/${ruleNoQuery.substringAfter('/')}" else ""

    val hostMatches = urlHost == ruleHost || urlHost.endsWith(".$ruleHost")
    if (!hostMatches) return false

    if (rulePath.isEmpty()) return true
    return urlPath == rulePath || urlPath.startsWith("$rulePath/")
  }

  @Suppress("DEPRECATION")
  private fun recycleAllCompat(nodes: List<AccessibilityNodeInfo>?) {
    if (nodes == null || Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return
    for (node in nodes) {
      try {
        node.recycle()
      } catch (_: Exception) {
      }
    }
  }
}
