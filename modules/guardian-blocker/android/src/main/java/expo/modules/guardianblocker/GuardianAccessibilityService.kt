package expo.modules.guardianblocker

import android.accessibilityservice.AccessibilityService
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.inputmethod.InputMethodManager
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

class GuardianAccessibilityService : AccessibilityService() {

  private val mainHandler = Handler(Looper.getMainLooper())
  private val inspectExecutor: ExecutorService = Executors.newSingleThreadExecutor()
  private var overlayManager: OverlayManager? = null

  @Volatile
  private var cachedImePackages: Set<String> = emptySet()

  @Volatile
  private var cachedLauncherPackages: Set<String> = emptySet()

  @Volatile
  private var cachedBrowserPackages: Set<String> = emptySet()

  @Volatile
  private var lastSystemCacheRefreshMs = 0L

  @Volatile
  private var lastShortsBounceAtMs = 0L

  @Volatile
  private var consecutiveShortsHits = 0

  @Volatile
  private var lastTamperBounceAtMs = 0L

  private var pendingInspectRunnable: Runnable? = null
  private var lastActivePackage: String? = null
  private var receiversRegistered = false

  private val screenOffReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      if (intent?.action == Intent.ACTION_SCREEN_OFF) {
        GuardianStateStore.clearAllGraceWindows()
        overlayManager?.dismiss()
      }
    }
  }

  private val packageChangedReceiver = object : BroadcastReceiver() {
    override fun onReceive(context: Context?, intent: Intent?) {
      GuardianStateStore.installedAppsCacheDirty = true
      inspectExecutor.submit { refreshSystemPackagesIfNeeded(force = true) }
    }
  }

  companion object {
    private const val CACHE_REFRESH_INTERVAL_MS = 60_000L
    private const val DEEP_INSPECT_DEBOUNCE_MS = 120L
    private const val BOUNCE_COOLDOWN_MS = 1_100L
    private const val SETTINGS_PACKAGE = "com.android.settings"
    private const val PLAY_STORE_PACKAGE = "com.android.vending"
    private const val SYSTEM_UI_PACKAGE = "com.android.systemui"

    private val PRIMARY_SCRAPED_BROWSERS = setOf(
      "com.android.chrome",
      "com.chrome.beta",
      "com.chrome.dev"
    )
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    GuardianStateStore.init(applicationContext)
    GuardianStateStore.lastServiceHeartbeatMs = System.currentTimeMillis()
    overlayManager = OverlayManager(applicationContext) {
      performGlobalAction(GLOBAL_ACTION_HOME)
    }
    registerDynamicReceivers()
    inspectExecutor.submit { refreshSystemPackagesIfNeeded(force = true) }
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null) return
    val pkg = event.packageName?.toString() ?: return

    val now = System.currentTimeMillis()
    GuardianStateStore.lastServiceHeartbeatMs = now

    if (GuardianStateStore.isInPostHomeGrace(now)) {
      return
    }

    if (now - lastSystemCacheRefreshMs >= CACHE_REFRESH_INTERVAL_MS) {
      inspectExecutor.submit { refreshSystemPackagesIfNeeded(force = false) }
    }

    val manager = overlayManager
    val overlayActive = manager?.isOverlayActiveOrPending() == true

    // Never dismiss our own WindowManager overlay when it emits accessibility focus events
    if (pkg == applicationContext.packageName) {
      val eventClass = event.className?.toString() ?: ""
      if (overlayActive && eventClass == "${applicationContext.packageName}.MainActivity") {
        manager?.dismiss()
      }
      return
    }

    if (pkg == SYSTEM_UI_PACKAGE || cachedImePackages.contains(pkg)) {
      return
    }

    // Critical fix: Launchers emit transition events right after tapping a blocked app icon.
    // Never dismiss the overlay during the initial guard window OR if rootInActiveWindow is still the blocked app.
    if (cachedLauncherPackages.contains(pkg)) {
      if (overlayActive) {
        if (GuardianStateStore.isInOverlayDismissGuard(now)) {
          return
        }
        val rootPkg = safeRootPackage()
        if (rootPkg != null && cachedLauncherPackages.contains(rootPkg)) {
          manager?.dismiss()
          lastActivePackage = rootPkg
        }
      } else {
        lastActivePackage = pkg
      }
      return
    }

    when (event.eventType) {
      AccessibilityEvent.TYPE_WINDOW_STATE_CHANGED -> {
        lastActivePackage = pkg

        if (overlayActive && manager?.getActiveSourcePackage() == pkg) {
          return
        }

        if (checkAndBlockPackage(pkg, now)) {
          return
        }

        if (overlayActive && !GuardianStateStore.isInOverlayDismissGuard(now)) {
          val rootPkg = safeRootPackage()
          if (rootPkg != null && rootPkg == pkg && !isPackageRestricted(pkg, now)) {
            manager?.dismiss()
          }
        }

        if (needsDeepInspection(pkg)) {
          scheduleDeepInspection(pkg)
        }
      }

      AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED,
      AccessibilityEvent.TYPE_VIEW_SCROLLED -> {
        if (!overlayActive) {
          // Safety net: if a blocked app became foreground without a standard state event, catch it immediately
          val activePkg = safeRootPackage() ?: pkg
          if (activePkg != applicationContext.packageName &&
            activePkg != SYSTEM_UI_PACKAGE &&
            !cachedImePackages.contains(activePkg) &&
            !cachedLauncherPackages.contains(activePkg)
          ) {
            if (checkAndBlockPackage(activePkg, now)) {
              return
            }
            if (needsDeepInspection(activePkg)) {
              scheduleDeepInspection(activePkg)
            }
          }
        }
      }
    }
  }

  override fun onInterrupt() {
    pendingInspectRunnable?.let { mainHandler.removeCallbacks(it) }
    overlayManager?.dismiss()
  }

  override fun onDestroy() {
    pendingInspectRunnable?.let { mainHandler.removeCallbacks(it) }
    overlayManager?.dismiss()
    unregisterDynamicReceivers()
    inspectExecutor.shutdownNow()
    super.onDestroy()
  }

  private fun safeRootPackage(): String? {
    return try {
      rootInActiveWindow?.packageName?.toString()
    } catch (_: Exception) {
      null
    }
  }

  private fun isPackageRestricted(pkg: String, nowMs: Long): Boolean {
    if (GuardianStateStore.blockedPackages.contains(pkg)) return true
    if (GuardianStateStore.dailyLimitsMinutes.containsKey(pkg)) return true
    if (GuardianStateStore.isFocusOrScheduleActive(nowMs)) {
      if (pkg == PLAY_STORE_PACKAGE) return true
      if (GuardianStateStore.blockUnmappedBrowsers &&
        cachedBrowserPackages.contains(pkg) &&
        !PRIMARY_SCRAPED_BROWSERS.contains(pkg)
      ) {
        return true
      }
    }
    return false
  }

  private fun needsDeepInspection(pkg: String): Boolean {
    if (GuardianStateStore.strictMode && pkg == SETTINGS_PACKAGE) return true
    if (ShortsPlatformManager.isMonitoredPackage(pkg, GuardianStateStore.blockedShortPlatforms)) {
      return true
    }
    if (cachedBrowserPackages.contains(pkg) &&
      (GuardianStateStore.blockedUrls.isNotEmpty() ||
        GuardianStateStore.blockedShortPlatforms.isNotEmpty())
    ) {
      return true
    }
    return false
  }

  private fun checkAndBlockPackage(pkg: String, nowMs: Long): Boolean {
    val focusOrScheduleActive = GuardianStateStore.isFocusOrScheduleActive(nowMs)

    if (focusOrScheduleActive && pkg == PLAY_STORE_PACKAGE) {
      val label = GuardianStateStore.activeScheduleLabel(nowMs) ?: "Focus Lock"
      triggerOverlay(
        targetKey = "focus:$PLAY_STORE_PACKAGE",
        sourcePackage = pkg,
        displayTarget = "Google Play Store ($label)",
        forceHardLock = true
      )
      return true
    }

    if (focusOrScheduleActive &&
      GuardianStateStore.blockUnmappedBrowsers &&
      cachedBrowserPackages.contains(pkg) &&
      !PRIMARY_SCRAPED_BROWSERS.contains(pkg)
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

    if (GuardianStateStore.blockedPackages.contains(pkg)) {
      val targetKey = "pkg:$pkg"
      if (GuardianStateStore.isTargetInGrace(targetKey, nowMs)) {
        return false
      }
      triggerOverlay(
        targetKey = targetKey,
        sourcePackage = pkg,
        displayTarget = resolveAppLabel(pkg),
        forceHardLock = focusOrScheduleActive && GuardianStateStore.strictMode
      )
      return true
    }

    // Daily Time Limit check (UsageStatsManager event-paired today minutes)
    val limitMins = GuardianStateStore.dailyLimitsMinutes[pkg]
    if (limitMins != null && limitMins > 0) {
      val usedMins = UsageStatsHelper.getTodayForegroundMinutes(applicationContext, pkg)
      if (usedMins >= limitMins) {
        val targetKey = "limit:$pkg"
        if (GuardianStateStore.isTargetInGrace(targetKey, nowMs)) {
          return false
        }
        triggerOverlay(
          targetKey = targetKey,
          sourcePackage = pkg,
          displayTarget = "${resolveAppLabel(pkg)} · ${usedMins}m / ${limitMins}m limit",
          forceHardLock = focusOrScheduleActive && GuardianStateStore.strictMode
        )
        return true
      }
    }

    return false
  }

  private fun scheduleDeepInspection(targetPkg: String) {
    pendingInspectRunnable?.let { mainHandler.removeCallbacks(it) }
    val runnable = Runnable {
      if (!inspectExecutor.isShutdown) {
        inspectExecutor.submit { runDeepInspection(targetPkg) }
      }
    }
    pendingInspectRunnable = runnable
    mainHandler.postDelayed(runnable, DEEP_INSPECT_DEBOUNCE_MS)
  }

  private fun runDeepInspection(expectedPkg: String) {
    val now = System.currentTimeMillis()
    if (GuardianStateStore.isInPostHomeGrace(now)) return
    if (overlayManager?.isOverlayActiveOrPending() == true) return

    val root = rootInActiveWindow ?: return
    try {
      val rootPkg = root.packageName?.toString() ?: return
      if (rootPkg != expectedPkg) return

      // 1. Smart Tamper-Only Strict Mode
      if (GuardianStateStore.strictMode &&
        rootPkg == SETTINGS_PACKAGE &&
        DeviceFeaturesManager.isTamperingWithSober(applicationContext, rootPkg, root)
      ) {
        if (now - lastTamperBounceAtMs >= BOUNCE_COOLDOWN_MS) {
          lastTamperBounceAtMs = now
          GuardianStateStore.setPostHomeGrace()
          GuardianStateStore.recordIntercept(applicationContext, "Settings Tamper Guard")
          mainHandler.post {
            performGlobalAction(GLOBAL_ACTION_HOME)
            overlayManager?.showToast("Strict Mode: Sober settings locked")
          }
        }
        return
      }

      // 2. Native in-app short-form blocking with Home escalation if Back doesn't close a deep-linked player
      val shortFeatures = GuardianStateStore.blockedShortPlatforms
      val openShortFeature = ShortsPlatformManager.detectOpenShortFeed(
        packageName = rootPkg,
        root = root,
        enabledFeatures = shortFeatures
      )
      if (openShortFeature != null) {
        if (now - lastShortsBounceAtMs >= BOUNCE_COOLDOWN_MS) {
          if (now - lastShortsBounceAtMs < 3_500L) {
            consecutiveShortsHits++
          } else {
            consecutiveShortsHits = 1
          }
          lastShortsBounceAtMs = now
          GuardianStateStore.recordIntercept(applicationContext, openShortFeature)
          val useHome = consecutiveShortsHits >= 2
          if (useHome) {
            consecutiveShortsHits = 0
            GuardianStateStore.setPostHomeGrace()
          }
          mainHandler.post {
            performGlobalAction(if (useHome) GLOBAL_ACTION_HOME else GLOBAL_ACTION_BACK)
            overlayManager?.showToast("Blocked $openShortFeature")
          }
        }
        return
      } else {
        consecutiveShortsHits = 0
      }

      // 3. Dynamic browser URL & short-form URL blocking across all discovered browsers
      if (cachedBrowserPackages.contains(rootPkg)) {
        val normalizedUrl = BrowserManager.extractNormalizedUrl(root, rootPkg) ?: return

        val shortUrlLabel = ShortsPlatformManager.detectBlockedShortUrl(normalizedUrl, shortFeatures)
        if (shortUrlLabel != null) {
          if (now - lastShortsBounceAtMs >= BOUNCE_COOLDOWN_MS) {
            lastShortsBounceAtMs = now
            GuardianStateStore.recordIntercept(applicationContext, shortUrlLabel)
            mainHandler.post {
              performGlobalAction(GLOBAL_ACTION_BACK)
              overlayManager?.showToast("Blocked $shortUrlLabel")
            }
          }
          return
        }

        for (rule in GuardianStateStore.blockedUrls) {
          if (BrowserManager.urlMatchesRule(normalizedUrl, rule)) {
            val targetKey = "url:$rule"
            if (!GuardianStateStore.isTargetInGrace(targetKey, now)) {
              val focusActive = GuardianStateStore.isFocusOrScheduleActive(now)
              triggerOverlay(
                targetKey = targetKey,
                sourcePackage = rootPkg,
                displayTarget = normalizedUrl,
                forceHardLock = focusActive && GuardianStateStore.strictMode
              )
            }
            break
          }
        }
      }
    } finally {
      recycleCompat(root)
    }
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

  private fun refreshSystemPackagesIfNeeded(force: Boolean) {
    val nowMs = System.currentTimeMillis()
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
      val resolved = queryActivitiesCompat(homeIntent)
      cachedLauncherPackages = resolved.mapNotNull { it.activityInfo?.packageName }.toSet()
    } catch (_: Exception) {
      cachedLauncherPackages = emptySet()
    }

    try {
      val browserIntent = Intent(Intent.ACTION_VIEW, Uri.parse("http://www.google.com"))
      val resolvedBrowsers = queryActivitiesCompat(browserIntent)
      cachedBrowserPackages = resolvedBrowsers
        .mapNotNull { it.activityInfo?.packageName }
        .filter { it != applicationContext.packageName }
        .toSet()
    } catch (_: Exception) {
      cachedBrowserPackages = emptySet()
    }
  }

  private fun queryActivitiesCompat(intent: Intent) =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      packageManager.queryIntentActivities(
        intent,
        PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong())
      )
    } else {
      @Suppress("DEPRECATION")
      packageManager.queryIntentActivities(intent, 0)
    }

  private fun registerDynamicReceivers() {
    if (receiversRegistered) return
    try {
      val screenFilter = IntentFilter(Intent.ACTION_SCREEN_OFF)
      val pkgFilter = IntentFilter().apply {
        addAction(Intent.ACTION_PACKAGE_ADDED)
        addAction(Intent.ACTION_PACKAGE_REMOVED)
        addDataScheme("package")
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        registerReceiver(screenOffReceiver, screenFilter, Context.RECEIVER_NOT_EXPORTED)
        registerReceiver(packageChangedReceiver, pkgFilter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        registerReceiver(screenOffReceiver, screenFilter)
        registerReceiver(packageChangedReceiver, pkgFilter)
      }
      receiversRegistered = true
    } catch (_: Exception) {
    }
  }

  private fun unregisterDynamicReceivers() {
    if (!receiversRegistered) return
    receiversRegistered = false
    try {
      unregisterReceiver(screenOffReceiver)
    } catch (_: Exception) {
    }
    try {
      unregisterReceiver(packageChangedReceiver)
    } catch (_: Exception) {
    }
  }

  @Suppress("DEPRECATION")
  private fun recycleCompat(node: AccessibilityNodeInfo) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
      try {
        node.recycle()
      } catch (_: Exception) {
      }
    }
  }
}
