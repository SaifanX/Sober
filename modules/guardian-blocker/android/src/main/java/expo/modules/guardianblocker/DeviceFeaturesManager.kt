package expo.modules.guardianblocker

import android.content.Context
import android.view.accessibility.AccessibilityNodeInfo

/**
 * Smart tamper protection inside Android Settings:
 * Blocks only when the user opens Sober's own Accessibility, App Info, or Admin pages,
 * leaving Wi-Fi, Bluetooth, Display, and other Settings screens usable during Strict Mode.
 */
object DeviceFeaturesManager {
  private const val SETTINGS_PACKAGE = "com.android.settings"

  fun isTamperingWithSober(
    context: Context,
    packageName: String,
    root: AccessibilityNodeInfo
  ): Boolean {
    if (packageName != SETTINGS_PACKAGE) return false

    return try {
      val hasSoberTitle =
        root.findAccessibilityNodeInfosByText("Sober").any { node ->
          val txt = node.text?.toString()?.trim() ?: ""
          txt.equals("Sober", ignoreCase = true) ||
            txt.equals("Sober Blocker", ignoreCase = true)
        }

      if (!hasSoberTitle) return false

      // Detect Sober's Accessibility screen, App Info screen, or Device Admin screen
      val isAccessibilityScreen =
        root.findAccessibilityNodeInfosByText("Sober Blocker").isNotEmpty() ||
          root.findAccessibilityNodeInfosByText("Use Sober").isNotEmpty()

      val isAppInfoScreen =
        root.findAccessibilityNodeInfosByText("Force stop").isNotEmpty() ||
          root.findAccessibilityNodeInfosByText("Uninstall").isNotEmpty()

      val isAdminScreen =
        root.findAccessibilityNodeInfosByViewId("com.android.settings:id/admin_name")
          .any { it.text?.toString()?.contains("Sober", ignoreCase = true) == true }

      isAccessibilityScreen || isAppInfoScreen || isAdminScreen
    } catch (_: Exception) {
      false
    }
  }
}
