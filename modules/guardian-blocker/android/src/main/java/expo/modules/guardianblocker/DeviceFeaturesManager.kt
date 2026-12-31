package expo.modules.guardianblocker

import android.content.Context
import android.os.Build
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Tamper protection across Android Settings, Package Installer, and Samsung Device Care.
 * Avoids tripping on the parent Accessibility Installed-Apps list screen or non-English locales
 * by checking structural view IDs and package identifiers alongside app labels.
 */
object DeviceFeaturesManager {
  const val SETTINGS_PACKAGE = "com.android.settings"
  const val SAMSUNG_DEVICE_CARE = "com.samsung.android.lool"

  val MONITORED_TAMPER_PACKAGES = setOf(
    SETTINGS_PACKAGE,
    SAMSUNG_DEVICE_CARE,
    "com.google.android.packageinstaller",
    "com.android.packageinstaller",
    "com.samsung.android.packageinstaller"
  )

  fun isTamperingWithSober(
    context: Context,
    packageName: String,
    root: AccessibilityNodeInfo
  ): Boolean {
    if (!MONITORED_TAMPER_PACKAGES.contains(packageName)) return false

    return try {
      // 1. Package Installer uninstall confirmation dialogs
      if (packageName.contains("packageinstaller")) {
        return containsSoberIdentity(root, context.packageName)
      }

      // 2. Samsung Device Care memory/app stopper targeting Sober
      if (packageName == SAMSUNG_DEVICE_CARE) {
        return containsSoberIdentity(root, context.packageName)
      }

      // 3. Android Settings: distinguish Sober's own detail/accessibility/admin screens from the parent list!
      val headerNodes = findByIds(
        root,
        listOf(
          "com.android.settings:id/entity_header_title",
          "com.android.settings:id/admin_name",
          "com.android.settings:id/collapsing_toolbar",
          "android:id/title"
        )
      )
      val hasSoberHeader = headerNodes.any { textMatchesSober(it.text?.toString()) }
      recycleAllCompat(headerNodes)

      if (hasSoberHeader) {
        val hasActionOrToggle = hasAnyByIds(
          root,
          listOf(
            "com.android.settings:id/switch_widget",
            "android:id/switch_widget",
            "com.android.settings:id/button1",
            "com.android.settings:id/action_button",
            "com.android.settings:id/uninstall_button",
            "com.android.settings:id/force_stop_button"
          )
        )
        if (hasActionOrToggle) return true
      }

      // Check App Info showing our explicit package name (e.g. com.sober.app)
      val pkgNodes = root.findAccessibilityNodeInfosByText(context.packageName)
      val hasPkg = !pkgNodes.isNullOrEmpty()
      recycleAllCompat(pkgNodes)
      if (hasPkg) return true

      // Check Accessibility Service detail screen via our explicit service description (unique to Sober)
      val descNodes = root.findAccessibilityNodeInfosByText("Monitors foreground app packages")
      val hasDesc = !descNodes.isNullOrEmpty()
      recycleAllCompat(descNodes)
      hasDesc
    } catch (_: Exception) {
      false
    }
  }

  private fun containsSoberIdentity(root: AccessibilityNodeInfo, pkgName: String): Boolean {
    val pkgHits = root.findAccessibilityNodeInfosByText(pkgName)
    val pkgFound = !pkgHits.isNullOrEmpty()
    recycleAllCompat(pkgHits)
    if (pkgFound) return true

    val nameHits = root.findAccessibilityNodeInfosByText("Sober")
    val exactFound = nameHits?.any { textMatchesSober(it.text?.toString()) } == true
    recycleAllCompat(nameHits)
    return exactFound
  }

  private fun textMatchesSober(raw: String?): Boolean {
    val txt = raw?.trim() ?: return false
    return txt.equals("Sober", ignoreCase = true) ||
      txt.equals("Sober Blocker", ignoreCase = true) ||
      txt.equals("Sober Uninstall Lock", ignoreCase = true)
  }

  private fun findByIds(root: AccessibilityNodeInfo, ids: List<String>): List<AccessibilityNodeInfo> {
    val out = ArrayList<AccessibilityNodeInfo>()
    for (id in ids) {
      val list = root.findAccessibilityNodeInfosByViewId(id)
      if (!list.isNullOrEmpty()) {
        out.addAll(list)
      }
    }
    return out
  }

  private fun hasAnyByIds(root: AccessibilityNodeInfo, ids: List<String>): Boolean {
    for (id in ids) {
      val list = root.findAccessibilityNodeInfosByViewId(id)
      val found = !list.isNullOrEmpty()
      recycleAllCompat(list)
      if (found) return true
    }
    return false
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
