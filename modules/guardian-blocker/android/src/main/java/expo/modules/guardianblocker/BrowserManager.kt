package expo.modules.guardianblocker

import android.view.accessibility.AccessibilityNodeInfo
import java.util.Locale

/**
 * Extracts active browser URLs across Chromium, Firefox, Samsung Internet, Opera, DuckDuckGo,
 * and third-party Android browsers while ignoring active omnibox autocomplete suggestions.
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
    ":id/cbn_tv_title",
    ":id/url",
    ":id/search"
  )

  fun extractNormalizedUrl(root: AccessibilityNodeInfo, browserPackage: String): String? {
    try {
      // Skip while Chromium omnibox suggestions dropdown is open (user is typing, not loaded yet)
      if (root.findAccessibilityNodeInfosByViewId("$browserPackage:id/omnibox_suggestions_dropdown")
          .isNotEmpty()
      ) {
        return null
      }

      for (suffix in URL_BAR_ID_SUFFIXES) {
        val nodes = root.findAccessibilityNodeInfosByViewId(browserPackage + suffix)
        if (nodes.isNullOrEmpty()) continue
        for (node in nodes) {
          if (node.isFocused) continue
          val raw = node.text?.toString()?.trim()?.lowercase(Locale.US) ?: continue
          if (raw.isEmpty() || raw.contains(" ") || !raw.contains(".")) continue
          val cleaned = raw.replace("google.com/amp/s/amp.", "")
          return GuardianStateStore.normalizeUrlRule(cleaned)
        }
      }
    } catch (_: Exception) {
    }
    return null
  }

  fun urlMatchesRule(normalizedUrl: String, rule: String): Boolean {
    if (normalizedUrl == rule) return true
    if (normalizedUrl.startsWith("$rule/")) return true
    if (normalizedUrl.startsWith("$rule?")) return true
    val hostPart = normalizedUrl.substringBefore('/').substringBefore('?')
    if (!rule.contains('/')) {
      return hostPart == rule || hostPart.endsWith(".$rule")
    }
    return normalizedUrl.contains(rule)
  }
}
