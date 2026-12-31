package expo.modules.guardianblocker

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build

/**
 * Maintains a quiet ongoing status notification while a Focus Session or Schedule is active.
 * Never vibrates or makes sound (IMPORTANCE_LOW) and automatically dismisses when inactive.
 */
object FocusNotificationManager {
  private const val CHANNEL_ID = "sober_focus_live"
  private const val NOTIFICATION_ID = 4207

  @Volatile
  private var lastRenderedKey: String? = null

  fun areNotificationsAllowed(context: Context): Boolean {
    val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      ?: return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N && !nm.areNotificationsEnabled()) {
      return false
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      return context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
        PackageManager.PERMISSION_GRANTED
    }
    return true
  }

  fun sync(context: Context, nowMs: Long = System.currentTimeMillis()) {
    val appCtx = context.applicationContext
    val nm = appCtx.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      ?: return

    val remainingFocusMs = GuardianStateStore.getRemainingFocusMs(nowMs)
    val activeSchedule = GuardianStateStore.activeScheduleLabel(nowMs)

    if (remainingFocusMs <= 0L && activeSchedule == null) {
      if (lastRenderedKey != null) {
        lastRenderedKey = null
        nm.cancel(NOTIFICATION_ID)
      }
      return
    }

    if (!areNotificationsAllowed(appCtx)) {
      return
    }

    val title: String
    val subtitle: String
    val cacheKey: String
    val intercepts = GuardianStateStore.getInterceptCountToday(appCtx)

    if (remainingFocusMs > 0L) {
      val minsLeft = ((remainingFocusMs + 59_999L) / 60_000L).coerceAtLeast(1L)
      val strictTag = if (GuardianStateStore.strictMode) "Strict Mode" else "Protected"
      title = "Sober Focus · ${minsLeft}m left"
      subtitle = "$strictTag · $intercepts blocked today"
      cacheKey = "focus:$minsLeft:${GuardianStateStore.strictMode}:$intercepts"
    } else {
      val schName = activeSchedule ?: "Schedule"
      title = "Sober · $schName"
      subtitle = "Scheduled lock active · $intercepts blocked today"
      cacheKey = "schedule:$schName:$intercepts"
    }

    if (cacheKey == lastRenderedKey) {
      return
    }
    lastRenderedKey = cacheKey

    ensureChannel(nm)

    val launchIntent = appCtx.packageManager.getLaunchIntentForPackage(appCtx.packageName)?.apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val pendingFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    } else {
      PendingIntent.FLAG_UPDATE_CURRENT
    }
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(appCtx, 0, it, pendingFlags)
    }

    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      Notification.Builder(appCtx, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(appCtx)
    }

    builder
      .setSmallIcon(R.drawable.ic_stat_sober)
      .setContentTitle(title)
      .setContentText(subtitle)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setShowWhen(false)

    if (contentIntent != null) {
      builder.setContentIntent(contentIntent)
    }

    try {
      nm.notify(NOTIFICATION_ID, builder.build())
    } catch (_: Exception) {
    }
  }

  private fun ensureChannel(nm: NotificationManager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    if (nm.getNotificationChannel(CHANNEL_ID) != null) return
    val channel = NotificationChannel(
      CHANNEL_ID,
      "Active Focus Status",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Quiet ongoing status while a Sober Focus Session or Schedule is running."
      setShowBadge(false)
      enableLights(false)
      enableVibration(false)
      setSound(null, null)
    }
    nm.createNotificationChannel(channel)
  }
}
