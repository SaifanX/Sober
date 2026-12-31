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
import android.view.accessibility.AccessibilityWindowInfo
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

  @Volatile
  private var isInspectScheduled = false

  @Volatile
  private var lastInspectRunMs = 0L

  @Volatile
  private var pendingInspectPackage: String? = null

  private var lastActivePackage: String? = null
  private var lastNotifSyncMs: Long = 0L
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
    @Volatile
    var isServiceConnected: Boolean = false
      private set

    private const val CACHE_REFRESH_INTERVAL_MS = 60_000L
    private const val DEEP_INSPECT_THROTTLE_MS = 180L
    private const val BOUNCE_COOLDOWN_MS = 1_100L
    private const val PLAY_STORE_PACKAGE = "com.android.vending"
    private const val SYSTEM_UI_PACKAGE = "com.android.systemui"

    private val SUPPORTED_SCRAPED_BROWSERS = setOf(
      "com.android.chrome",
      "com.chrome.beta",
      "com.chrome.dev",
      "com.brave.browser",
      "com.microsoft.emmx",
      "com.sec.android.app.sbrowser",
      "org.mozilla.firefox",
      "org.mozilla.fenix",
      "com.opera.browser",
      "com.duckduckgo.mobile.android"
    )
  }

  override fun onServiceConnected() {
    super.onServiceConnected()
    isServiceConnected = true
    GuardianStateStore.init(applicationContext)
    GuardianStateStore.lastServiceHeartbeatMs = System.currentTimeMillis()
    overlayManager = OverlayManager(applicationContext) {
      performGlobalAction(GLOBAL_ACTION_HOME)
    }
    FocusNotificationManager.sync(applicationContext)
    registerDynamicReceivers()
    inspectExecutor.submit { refreshSystemPackagesIfNeeded(force = true) }
  }

  override fun onAccessibilityEvent(event: AccessibilityEvent?) {
    if (event == null) return
    val pkg = event.packageName?.toString() ?: return

    val now = System.currentTimeMillis()
    GuardianStateStore.lastServiceHeartbeatMs = now

    if (now - lastSystemCacheRefreshMs >= CACHE_REFRESH_INTERVAL_MS) {
      inspectExecutor.submit { refreshSystemPackagesIfNeeded(force = false) }
    }
    if (now - lastNotifSyncMs >= 15_000L) {
      lastNotifSyncMs = now
      FocusNotificationManager.sync(applicationContext, now)
    }

    val manager = overlayManager
    val overlayActive = manager?.isOverlayActiveOrPending() == true

    // Never dismiss our own WindowManager overlay when it emits accessibility focus events
    if (pkg == applicationContext.packageName) {
      val eventClass = event.className?.toString() ?: ""
      if (overlayActive && eventClass == "${applicationContext.packageName}.MainActivity") {
        manager?.dismiss()
      }
      if (eventClass == "${applicationContext.packageName}.MainActivity") {
        manager?.hideAllTabShields()
      }
      return
    }

    if (pkg == SYSTEM_UI_PACKAGE) {
      return
    }

    if (cachedImePackages.contains(pkg)) {
      manager?.hideAllTabShields()
      return
    }

    // Scoped post-home grace: once launcher is reached, clear grace; ignore only the dismissed package
    if (cachedLauncherPackages.contains(pkg)) {
      GuardianStateStore.clearPostHomeGrace()
      manager?.hideAllTabShields()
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

    if (GuardianStateStore.isInPostHomeGraceForPackage(pkg, now)) {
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

        if (!ShortsPlatformManager.isMonitoredPackage(pkg, GuardianStateStore.blockedShortPlatforms)) {
          manager?.hideAllTabShields()
        }

        if (needsDeepInspection(pkg)) {
          scheduleThrottledInspection(pkg)
        }
      }

      AccessibilityEvent.TYPE_VIEW_SCROLLED -> {
        if (!overlayActive && GuardianStateStore.blockedShortPlatforms.isNotEmpty()) {
          val activePkg = safeRootPackage() ?: pkg
          val swipeHit = ShortsPlatformManager.recordScrollAndCheckSwipeBurst(
            packageName = activePkg,
            nowMs = now,
            enabledFeatures = GuardianStateStore.blockedShortPlatforms
          )
          if (swipeHit != null && now - lastShortsBounceAtMs >= BOUNCE_COOLDOWN_MS) {
            lastShortsBounceAtMs = now
            GuardianStateStore.recordIntercept(applicationContext, swipeHit)
            mainHandler.post {
              performGlobalAction(GLOBAL_ACTION_BACK)
              overlayManager?.showToast("Blocked $swipeHit")
            }
            return
          }
          if (needsDeepInspection(activePkg)) {
            scheduleThrottledInspection(activePkg)
          }
        }
      }

      AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED -> {
        if (!overlayActive) {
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
              scheduleThrottledInspection(activePkg)
            }
          }
        }
      }
    }
  }

  override fun onUnbind(intent: Intent?): Boolean {
    isServiceConnected = false
    return super.onUnbind(intent)
  }

  override fun onInterrupt() {
    isInspectScheduled = false
    overlayManager?.dismiss()
  }

  override fun onDestroy() {
    isServiceConnected = false
    isInspectScheduled = false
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
        !SUPPORTED_SCRAPED_BROWSERS.contains(pkg)
      ) {
        return true
      }
    }
    return false
  }

  private fun needsDeepInspection(pkg: String): Boolean {
    if (GuardianStateStore.strictMode &&
      DeviceFeaturesManager.MONITORED_TAMPER_PACKAGES.contains(pkg)
    ) {
      return true
    }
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
      !SUPPORTED_SCRAPED_BROWSERS.contains(pkg)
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

  /**
   * Fixed-interval throttle (instead of resetting debounce) so continuous video/loading animations
   * never starve deep inspection indefinitely.
   */
  private fun scheduleThrottledInspection(targetPkg: String) {
    pendingInspectPackage = targetPkg
    if (isInspectScheduled) return
    isInspectScheduled = true

    val now = System.currentTimeMillis()
    val delay = (DEEP_INSPECT_THROTTLE_MS - (now - lastInspectRunMs)).coerceAtLeast(0L)
    mainHandler.postDelayed(
      {
        isInspectScheduled = false
        lastInspectRunMs = System.currentTimeMillis()
        val pkgToInspect = pendingInspectPackage ?: return@postDelayed
        if (!inspectExecutor.isShutdown) {
          inspectExecutor.submit { runDeepInspection(pkgToInspect) }
        }
      },
      delay
    )
  }

  private fun runDeepInspection(expectedPkg: String) {
    val now = System.currentTimeMillis()
    if (overlayManager?.isOverlayActiveOrPending() == true) {
      overlayManager?.hideAllTabShields()
      return
    }

    val imeVisible = isImeWindowVisible()
    if (imeVisible) {
      overlayManager?.hideAllTabShields()
    }

    // Inspect all visible application windows (catches split-screen and floating pop-up windows!)
    val candidateRoots = collectVisibleAppRoots(expectedPkg)
    if (candidateRoots.isEmpty()) {
      overlayManager?.hideAllTabShields()
      return
    }

    var matchedShorts = false
    var computedTabShields: List<TabShieldTarget>? = null
    val screenHeightPx = resources.displayMetrics.heightPixels
    try {
      for (root in candidateRoots) {
        val rootPkg = root.packageName?.toString() ?: continue
        if (rootPkg == applicationContext.packageName ||
          rootPkg == SYSTEM_UI_PACKAGE ||
          cachedImePackages.contains(rootPkg) ||
          cachedLauncherPackages.contains(rootPkg)
        ) {
          continue
        }

        if (checkAndBlockPackage(rootPkg, now)) {
          return
        }

        // 1. Tamper guard across Settings, Package Installer, and Samsung Device Care
        if (GuardianStateStore.strictMode &&
          DeviceFeaturesManager.MONITORED_TAMPER_PACKAGES.contains(rootPkg) &&
          DeviceFeaturesManager.isTamperingWithSober(applicationContext, rootPkg, root)
        ) {
          if (now - lastTamperBounceAtMs >= BOUNCE_COOLDOWN_MS) {
            lastTamperBounceAtMs = now
            GuardianStateStore.setPostHomeGrace(rootPkg)
            GuardianStateStore.recordIntercept(applicationContext, "Settings Tamper Guard")
            mainHandler.post {
              performGlobalAction(GLOBAL_ACTION_HOME)
              overlayManager?.showToast("Strict Mode: Sober is protected")
            }
          }
          return
        }

        // 2. Native in-app short-form blocking + bottom-bar tab touch-shield caps
        val shortFeatures = GuardianStateStore.blockedShortPlatforms
        val openShortFeature = ShortsPlatformManager.detectOpenShortFeed(
          packageName = rootPkg,
          root = root,
          enabledFeatures = shortFeatures
        )
        if (openShortFeature != null) {
          matchedShorts = true
          overlayManager?.hideAllTabShields()
          if (now - lastShortsBounceAtMs >= BOUNCE_COOLDOWN_MS) {
            consecutiveShortsHits = if (now - lastShortsBounceAtMs < 3_500L) {
              consecutiveShortsHits + 1
            } else {
              1
            }
            lastShortsBounceAtMs = now
            GuardianStateStore.recordIntercept(applicationContext, openShortFeature)
            val useHome = consecutiveShortsHits >= 2
            if (useHome) {
              consecutiveShortsHits = 0
              GuardianStateStore.setPostHomeGrace(rootPkg)
            }
            mainHandler.post {
              performGlobalAction(if (useHome) GLOBAL_ACTION_HOME else GLOBAL_ACTION_BACK)
              overlayManager?.showToast("Blocked $openShortFeature")
            }
          }
          return
        }

        if (!imeVisible &&
          ShortsPlatformManager.isMonitoredPackage(rootPkg, shortFeatures)
        ) {
          computedTabShields = ShortsPlatformManager.findTabShieldTargets(
            packageName = rootPkg,
            root = root,
            enabledFeatures = shortFeatures,
            screenHeightPx = screenHeightPx
          )
        }

        // 3. Browser URL & short-form URL blocking across all discovered browsers
        if (cachedBrowserPackages.contains(rootPkg)) {
          val normalizedUrl = BrowserManager.extractNormalizedUrl(root, rootPkg) ?: continue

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
              return
            }
          }
        }
      }
    } finally {
      if (!matchedShorts) {
        consecutiveShortsHits = 0
      }
      val shieldsToSync = computedTabShields
      if (shieldsToSync != null) {
        overlayManager?.syncTabShields(shieldsToSync)
      } else {
        overlayManager?.hideAllTabShields()
      }
      for (node in candidateRoots) {
        recycleCompat(node)
      }
    }
  }

  private fun isImeWindowVisible(): Boolean {
    return try {
      windows?.any { it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD } == true
    } catch (_: Exception) {
      false
    }
  }

  private fun collectVisibleAppRoots(fallbackPkg: String): List<AccessibilityNodeInfo> {
    val roots = ArrayList<AccessibilityNodeInfo>()
    try {
      val activeRoot = rootInActiveWindow
      if (activeRoot != null) {
        roots.add(activeRoot)
      }
      val windowList = windows
      if (windowList != null) {
        for (win in windowList) {
          if (win.type != AccessibilityWindowInfo.TYPE_APPLICATION) continue
          val winRoot = win.root ?: continue
          val pkg = winRoot.packageName?.toString()
          if (pkg != null && roots.none { it.packageName?.toString() == pkg }) {
            roots.add(winRoot)
          } else {
            recycleCompat(winRoot)
          }
        }
      }
    } catch (_: Exception) {
    }
    if (roots.isEmpty() && fallbackPkg.isNotEmpty()) {
      rootInActiveWindow?.let { roots.add(it) }
    }
    return roots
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
