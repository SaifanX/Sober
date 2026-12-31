package expo.modules.guardianblocker

import android.app.AppOpsManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.os.Process
import android.provider.Settings
import android.view.accessibility.AccessibilityManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject

class GuardianBlockerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  @Volatile
  private var cachedInstalledApps: List<Map<String, String>>? = null

  @Volatile
  private var cachedAppsAtMs: Long = 0L

  private val previewManager: OverlayManager by lazy {
    OverlayManager(context.applicationContext) {}
  }

  companion object {
    private const val APPS_CACHE_TTL_MS = 5L * 60L * 1000L
  }

  override fun definition() = ModuleDefinition {
    Name("GuardianBlocker")

    Function("syncConfig") { payloadJson: String ->
      val root = JSONObject(payloadJson)
      GuardianStateStore.syncConfig(
        context = context,
        packages = jsonArrayToStrings(root.optJSONArray("blockedPackages")),
        urls = jsonArrayToStrings(root.optJSONArray("blockedUrls")),
        shortPlatforms = jsonArrayToStrings(root.optJSONArray("blockedShortPlatforms")),
        limitsJson = root.optString("dailyLimitsJson", "{}"),
        schedulesJson = root.optString("schedulesJson", "[]"),
        sentencePoolJson = root.optString("sentencePoolJson", "[]"),
        blockUnmapped = root.optBoolean("blockUnmappedBrowsers", false),
        strict = root.optBoolean("strictMode", false),
        mode = root.optString("frictionMode", GuardianStateStore.MODE_HOLD_10S),
        sentence = root.optString("unlockSentence", GuardianStateStore.DEFAULT_UNLOCK_SENTENCE),
        focusEndMs = root.optDouble("focusEndEpochMs", 0.0).toLong(),
        unlockCap = root.optInt("dailyUnlockCap", 0)
      )
    }

    AsyncFunction("getInstalledApps") {
      val now = System.currentTimeMillis()
      val existing = cachedInstalledApps
      if (existing != null &&
        !GuardianStateStore.installedAppsCacheDirty &&
        (now - cachedAppsAtMs) < APPS_CACHE_TTL_MS
      ) {
        return@AsyncFunction existing
      }

      val pm = context.packageManager
      val launchIntent = Intent(Intent.ACTION_MAIN, null).apply {
        addCategory(Intent.CATEGORY_LAUNCHER)
      }
      val resolved = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        pm.queryIntentActivities(
          launchIntent,
          PackageManager.ResolveInfoFlags.of(PackageManager.MATCH_ALL.toLong())
        )
      } else {
        @Suppress("DEPRECATION")
        pm.queryIntentActivities(launchIntent, 0)
      }

      val seen = HashSet<String>()
      val apps = ArrayList<Map<String, String>>(resolved.size)
      for (info in resolved) {
        val pkg = info.activityInfo?.packageName ?: continue
        if (pkg == context.packageName || !seen.add(pkg)) continue
        val label = info.loadLabel(pm)?.toString()?.trim().orEmpty().ifEmpty { pkg }
        apps.add(
          mapOf(
            "label" to label,
            "packageName" to pkg
          )
        )
      }
      apps.sortBy { it["label"]?.lowercase() }

      cachedInstalledApps = apps
      cachedAppsAtMs = now
      GuardianStateStore.installedAppsCacheDirty = false
      apps
    }

    AsyncFunction("getAppUsageMinutesToday") {
      UsageStatsHelper.getTodayForegroundMinutesMap(context, force = true)
    }

    Function("getPermissionStatuses") {
      val enabledInSettings = isAccessibilityEnabled()
      mapOf(
        "accessibility" to (enabledInSettings && GuardianAccessibilityService.isServiceConnected),
        "accessibilityConfigured" to enabledInSettings,
        "accessibilityAlive" to GuardianAccessibilityService.isServiceConnected,
        "overlay" to Settings.canDrawOverlays(context),
        "usageStats" to isUsageStatsGranted(),
        "batteryUnrestricted" to isBatteryUnrestricted(),
        "deviceAdmin" to isDeviceAdminActive(),
        "notifications" to FocusNotificationManager.areNotificationsAllowed(context)
      )
    }

    Function("previewOverlay") { modeOverride: String? ->
      if (!Settings.canDrawOverlays(context)) {
        return@Function false
      }
      previewManager.showPreview(modeOverride)
      true
    }

    Function("openPermissionSettings") { type: String ->
      openSettingsForType(type)
    }

    Function("getInterceptCountToday") {
      GuardianStateStore.getInterceptCountToday(context)
    }

    Function("getInterceptEventsToday") {
      GuardianStateStore.getInterceptEventsToday(context)
    }

    Function("getBorrowedMinutes") {
      GuardianStateStore.getBorrowedMinutes(context)
    }

    Function("consumeBorrowedMinutes") {
      GuardianStateStore.consumeBorrowedMinutes(context)
    }

    Function("getUnlocksToday") {
      GuardianStateStore.getUnlocksToday(context)
    }

    Function("getFocusEndEpochMs") {
      GuardianStateStore.init(context)
      GuardianStateStore.focusEndEpochMs.toDouble()
    }

    Function("getLastServiceHeartbeatMs") {
      GuardianStateStore.lastServiceHeartbeatMs.toDouble()
    }
  }

  private fun jsonArrayToStrings(arr: JSONArray?): List<String> {
    if (arr == null) return emptyList()
    val list = ArrayList<String>(arr.length())
    for (i in 0 until arr.length()) {
      val item = arr.optString(i, "").trim()
      if (item.isNotEmpty()) {
        list.add(item)
      }
    }
    return list
  }

  private fun isDeviceAdminActive(): Boolean {
    val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager
      ?: return false
    val admin = ComponentName(context, SoberDeviceAdminReceiver::class.java)
    return dpm.isAdminActive(admin)
  }

  private fun isAccessibilityEnabled(): Boolean {
    val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
    val expectedClass = GuardianAccessibilityService::class.java.name
    val enabledFromManager = am?.getEnabledAccessibilityServiceList(
      android.accessibilityservice.AccessibilityServiceInfo.FEEDBACK_ALL_MASK
    )?.any {
      val serviceInfo = it.resolveInfo?.serviceInfo
      serviceInfo?.packageName == context.packageName && serviceInfo.name == expectedClass
    } ?: false
    if (enabledFromManager) return true

    val enabledServices = Settings.Secure.getString(
      context.contentResolver,
      Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES
    ) ?: return false

    val fullComponent = ComponentName(context.packageName, expectedClass).flattenToString()
    val shortComponent = ComponentName(
      context.packageName,
      ".${GuardianAccessibilityService::class.java.simpleName}"
    ).flattenToString()

    return enabledServices.split(':').any {
      it.equals(fullComponent, ignoreCase = true) || it.equals(shortComponent, ignoreCase = true)
    }
  }

  private fun isUsageStatsGranted(): Boolean {
    val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      appOps.unsafeCheckOpNoThrow(
        AppOpsManager.OPSTR_GET_USAGE_STATS,
        Process.myUid(),
        context.packageName
      )
    } else {
      @Suppress("DEPRECATION")
      appOps.checkOpNoThrow(
        AppOpsManager.OPSTR_GET_USAGE_STATS,
        Process.myUid(),
        context.packageName
      )
    }
    return mode == AppOpsManager.MODE_ALLOWED
  }

  private fun isBatteryUnrestricted(): Boolean {
    val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return false
    return pm.isIgnoringBatteryOptimizations(context.packageName)
  }

  private fun openSettingsForType(type: String): Boolean {
    val pkgUri = Uri.parse("package:${context.packageName}")
    val intent: Intent = when (type) {
      "accessibility" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS).apply {
        val componentName = ComponentName(
          context.packageName,
          GuardianAccessibilityService::class.java.name
        ).flattenToString()
        val bundle = Bundle().apply {
          putString(":settings:fragment_args_key", componentName)
        }
        putExtra(":settings:fragment_args_key", componentName)
        putExtra(":settings:show_fragment_args", bundle)
      }
      "overlay" -> Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, pkgUri)
      "usageStats" -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS, pkgUri)
      "battery" -> Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, pkgUri)
      "appInfo" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
      "notifications" -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
          putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
        }
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
      }
      "deviceAdmin" -> Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN).apply {
        putExtra(
          DevicePolicyManager.EXTRA_DEVICE_ADMIN,
          ComponentName(context, SoberDeviceAdminReceiver::class.java)
        )
        putExtra(
          DevicePolicyManager.EXTRA_ADD_EXPLANATION,
          "Prevents accidental uninstallation of Sober while Strict Mode is enabled."
        )
      }
      "samsungBattery" -> Intent().apply {
        component = ComponentName(
          "com.samsung.android.lool",
          "com.samsung.android.sm.battery.ui.BatteryActivity"
        )
      }
      else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
    }

    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return try {
      context.startActivity(intent)
      true
    } catch (_: Exception) {
      val fallback = when (type) {
        "accessibility" -> Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
        "usageStats" -> Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        "battery", "samsungBattery" -> Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)
        else -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, pkgUri)
      }
      fallback.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try {
        context.startActivity(fallback)
        true
      } catch (_: Exception) {
        false
      }
    }
  }
}
