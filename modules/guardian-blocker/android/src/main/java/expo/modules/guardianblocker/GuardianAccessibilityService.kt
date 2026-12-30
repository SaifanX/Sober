package expo.modules.guardianblocker

import android.accessibilityservice.AccessibilityService
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import java.util.Locale

class GuardianAccessibilityService : AccessibilityService() {

  private val mainHandler = Handler(Looper.getMainLooper())
  private var overlayManager: OverlayManager? = null

  private var cachedImePackages: Set<String> = emptySet()
  private var cachedLauncherPackages: Set<String> = emptySet()
  private var lastSystemCacheRefreshMs = 0L

  private var pendingUrlCheckRunnable: Runnable? = null
  private var lastActivePackage: String? = null

  companion object {
    private const val CACHE_REFRESH_INTERVAL_MS = 60_000L
    private const val URL_SCRAPE_DEBOUNCE_MS = 150L
    private const val SETTINGS_PACKAGE = "com.android.settings"
    private const val PLAY_STORE_PACKAGE = "com.android.vending"
    private const val SYSTEM_UI_PACKAGE = "com.android.systemui"

    private val MAPPED_BROWSER_URL_IDS = mapOf(
      "com.android.chrome" to "com.android.chrome:id/url_bar",
      "com.chrome.beta" to "com.chrome.beta:id/url_bar",
      "com.chrome.dev" to "com.chrome.dev:id/url_bar",
      "com.brave.browser" to "com.brave.browser:id/url_bar",
      "com.microsoft.emmx" to "com.microsoft.emmx:id/url_bar",
      "com.sec.android.app.sbrowser" to "com.sec.android.app.sbrowser:id/location_bar_edit_text",
      "org.mozilla.firefox" to "org.mozilla.firefox:id/mozac_browser_toolbar_url_view",
      "org.mozilla.fenix" to "org.mozilla.fenix:id/mozac_browser_toolbar_url_view",
      "com.opera.browser" to "com.opera.browser:id/url_field",
      "com.duckduckgo.mobile.android" to "com.duckduckgo.mobile.android:id/omnibarTextInput"
    )

    private val UNMAPPED_ALT_BROWSERS = setOf(
      "org.mozilla.firefox",
      "org.mozilla.fenix",
      "com.brave.browser",
      "com.opera.browser",
      "com.opera.mini.native",
      "com.microsoft.emmx",
      "com.sec.android.app.sbrowser",
      "com.duckduckgo.mobile.android",
      "com.vivaldi.browser",
      "com.kiwibrowser.browser",
      "com.UCMobile.intl"
    )
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    GuardianStateStore.init(applicationContext)
    overlayManager = OverlayManager(applicationContext) {
      performGlobalAction(GLOBAL_ACTION_HOME)
    }
    refreshSystemPackagesIfNeeded(force = true)
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null) return
    val pkg = event.packageName?.toString() ?: return

    val now = System.currentTimeMillis()
    if (GuardianStateStore.isInPostHomeGrace(now)) {
      return
    }

    refreshSystemPackagesIfNeeded(force = false, nowMs = now)

    val manager = overlayManager
    val overlayActive = manager?.isOverlayActiveOrPending() == true

    // CRITICAL: Our own WindowManager overlay emits AccessibilityEvents with applicationContext.packageName.
    // Never dismiss our own overlay when the overlay itself gains window focus!
    if (pkg == applicationContext.packageName) {
      val eventClass = event.className?.toString() ?: ""
      if (overlayActive && eventClass == "${applicationContext.packageName}.MainActivity") {
        manager?.dismiss()
      }
      return
    }

    // SystemUI and active keyboard (IME) windows must never trigger blocking or dismiss the Friction Gate keyboard.
    if (pkg == SYSTEM_UI_PACKAGE || cachedImePackages.contains(pkg)) {
      return
    }

    // If user navigated to the Home launcher (e.g. system Home gesture), cleanly dismiss any active overlay.
    if (cachedLauncherPackages.contains(pkg)) {
      if (overlayActive) {
        manager?.dismiss()
      }
      lastActivePackage = pkg
      return
    }

    when (event.eventType) {
      AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> {
        lastActivePackage = pkg

        // If the overlay is already up for this exact source app, ignore secondary activity/popup transitions underneath.
        if (overlayActive && manager?.getActiveSourcePackage() == pkg) {
          return
        }

        val blocked = checkAndBlockPackage(pkg, now)
        if (blocked) {
          return
        }

        // User switched to a different, allowed app (e.g. via Recents): dismiss any stale overlay.
        if (overlayActive) {
          manager?.dismiss()
        }

        if (MAPPED_BROWSER_URL_IDS.containsKey(pkg) && GuardianStateStore.blockedUrls.isNotEmpty()) {
          scheduleDebouncedUrlCheck(pkg)
        }
      }

      AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED -> {
        if (overlayActive) return
        val targetPkg = lastActivePackage ?: pkg
        if (MAPPED_BROWSER_URL_IDS.containsKey(targetPkg) &&
          GuardianStateStore.blockedUrls.isNotEmpty()
        ) {
          scheduleDebouncedUrlCheck(targetPkg)
        }
      }
    }
  }

  override fun onInterrupt() {
    pendingUrlCheckRunnable?.let { mainHandler.removeCallbacks(it) }
    overlayManager?.dismiss()
  }

  override fun onDestroy() {
    pendingUrlCheckRunnable?.let { mainHandler.removeCallbacks(it) }
    overlayManager?.dismiss()
    super.onDestroy()
  }

  private fun checkAndBlockPackage(pkg: String, nowMs: Long): Boolean {
    // 1. Strict Mode: protect Settings so accessibility/overlay cannot be turned off
    if (GuardianStateStore.strictMode && pkg == SETTINGS_PACKAGE) {
      triggerOverlay(
        targetKey = "strict:$SETTINGS_PACKAGE",
        sourcePackage = pkg,
        displayTarget = "Android Settings (Strict Mode)",
        forceHardLock = true
      )
      return true
    }

    // 2. Focus Session anti-bypass: Play Store & alternate browsers
    val focusActive = GuardianStateStore.isFocusSessionActive(nowMs)
    if (focusActive && pkg == PLAY_STORE_PACKAGE) {
      triggerOverlay(
        targetKey = "focus:$PLAY_STORE_PACKAGE",
        sourcePackage = pkg,
        displayTarget = "Google Play Store (Focus Lock)",
        forceHardLock = true
      )
      return true
    }

    if (focusActive &&
      GuardianStateStore.blockUnmappedBrowsers &&
      UNMAPPED_ALT_BROWSERS.contains(pkg)
    ) {
      val targetKey = "browser:$pkg"
      if (GuardianStateStore.isTargetInGrace(targetKey, nowMs)) {
        return false
      }
      triggerOverlay(
        targetKey = targetKey,
        sourcePackage = pkg,
        displayTarget = resolveAppLabel(pkg),
        forceHardLock = false
      )
      return true
    }

    // 3. Direct O(1) blacklisted package check
    if (GuardianStateStore.blockedPackages.contains(pkg)) {
      val targetKey = "pkg:$pkg"
      if (GuardianStateStore.isTargetInGrace(targetKey, nowMs)) {
        return false
      }
      triggerOverlay(
        targetKey = targetKey,
        sourcePackage = pkg,
        displayTarget = resolveAppLabel(pkg),
        forceHardLock = focusActive && GuardianStateStore.strictMode
      )
      return true
    }

    return false
  }

  private fun scheduleDebouncedUrlCheck(browserPackage: String) {
    pendingUrlCheckRunnable?.let { mainHandler.removeCallbacks(it) }
    val runnable = Runnable {
      inspectBrowserUrl(browserPackage)
    }
    pendingUrlCheckRunnable = runnable
    mainHandler.postDelayed(runnable, URL_SCRAPE_DEBOUNCE_MS)
  }

  private fun inspectBrowserUrl(browserPackage: String) {
    val now = System.currentTimeMillis()
    if (GuardianStateStore.isInPostHomeGrace(now)) return
    if (overlayManager?.isOverlayActiveOrPending() == true) return

    val urlBarId = MAPPED_BROWSER_URL_IDS[browserPackage] ?: return
    val root = rootInActiveWindow ?: return

    try {
      if (root.packageName?.toString() != browserPackage) return
      val nodes = root.findAccessibilityNodeInfosByViewId(urlBarId)
      if (nodes.isNullOrEmpty()) return

      var matchedRule: String? = null
      var matchedDisplay: String? = null

      for (node in nodes) {
        try {
          if (node.isFocused) {
            continue
          }
          val rawText = node.text?.toString()?.trim()?.lowercase(Locale.US) ?: continue
          if (rawText.isEmpty()) continue
          val normalizedUrl = GuardianStateStore.normalizeUrlRule(rawText)
          for (rule in GuardianStateStore.blockedUrls) {
            if (urlMatchesRule(normalizedUrl, rule)) {
              matchedRule = rule
              matchedDisplay = normalizedUrl
              break
            }
          }
          if (matchedRule != null) break
        } finally {
          recycleCompat(node)
        }
      }

      if (matchedRule != null && matchedDisplay != null) {
        val targetKey = "url:$matchedRule"
        if (!GuardianStateStore.isTargetInGrace(targetKey, now)) {
          val focusActive = GuardianStateStore.isFocusSessionActive(now)
          triggerOverlay(
            targetKey = targetKey,
            sourcePackage = browserPackage,
            displayTarget = matchedDisplay,
            forceHardLock = focusActive && GuardianStateStore.strictMode
          )
        }
      }
    } finally {
      recycleCompat(root)
    }
  }

  private fun urlMatchesRule(normalizedUrl: String, rule: String): Boolean {
    if (normalizedUrl == rule) return true
    if (normalizedUrl.startsWith("$rule/")) return true
    if (normalizedUrl.startsWith("$rule?")) return true
    val hostPart = normalizedUrl.substringBefore('/').substringBefore('?')
    if (!rule.contains('/')) {
      return hostPart == rule || hostPart.endsWith(".$rule")
    }
    return normalizedUrl.contains(rule)
  }

  private fun triggerOverlay(
    targetKey: String,
    sourcePackage: String,
    displayTarget: String,
    forceHardLock: Boolean
  ) {
    val manager = overlayManager ?: return
    if (manager.isOverlayActiveOrPending() && manager.getActiveTargetKey() == targetKey) {
      return
    }
    val count = GuardianStateStore.recordIntercept(applicationContext, displayTarget)
    manager.show(
      targetKey = targetKey,
      sourcePackage = sourcePackage,
      displayTarget = displayTarget,
      forceHardLock = forceHardLock,
      interceptCount = count
    )
  }

  private fun resolveAppLabel(pkg: String): String {
    return try {
      val info = packageManager.getApplicationInfo(pkg, 0)
      packageManager.getApplicationLabel(info).toString().ifBlank { pkg }
    } catch (_: Exception) {
      pkg
    }
  }

  private fun refreshSystemPackagesIfNeeded(force: Boolean, nowMs: Long = System.currentTimeMillis()) {
    if (!force && nowMs - lastSystemCacheRefreshMs < CACHE_REFRESH_INTERVAL_MS) return
    lastSystemCacheRefreshMs = nowMs

    try {
      val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      cachedImePackages = imm?.enabledInputMethodList?.map { it.packageName }?.toSet() ?: emptySet()
    } catch (_: Exception) {
      cachedImePackages = emptySet()
    }

    try {
      val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
      val resolved = packageManager.queryIntentActivities(homeIntent, 0)
      cachedLauncherPackages = resolved.mapNotNull { it.activityInfo?.packageName }.toSet()
    } catch (_: Exception) {
      cachedLauncherPackages = emptySet()
    }
  }

  @Suppress("DEPRECATION")
  private fun recycleCompat(node: AccessibilityNodeInfo) {
    if (android.os.Build.VERSION.SDK_INT < android.os.Build.VERSION_CODES.TIRAMISU) {
      try {
        node.recycle()
      } catch (_: Exception) {
      }
    }
  }
}
