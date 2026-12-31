package expo.modules.guardianblocker

import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import java.util.Calendar

/**
 * Computes accurate today foreground screen-time per app using UsageEvents
 * (matching Mindful's ScreenUsageHelper event-pairing method instead of coarse bucket totals).
 */
object UsageStatsHelper {
  private const val CACHE_TTL_MS = 15_000L

  @Volatile
  private var cachedUsageMinutes: Map<String, Int> = emptyMap()

  @Volatile
  private var lastComputedAtMs: Long = 0L

  fun getTodayForegroundMinutesMap(context: Context, force: Boolean = false): Map<String, Int> {
    val now = System.currentTimeMillis()
    if (!force && (now - lastComputedAtMs) < CACHE_TTL_MS && cachedUsageMinutes.isNotEmpty()) {
      return cachedUsageMinutes
    }

    val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager
      ?: return cachedUsageMinutes

    val cal = Calendar.getInstance().apply {
      set(Calendar.HOUR_OF_DAY, 0)
      set(Calendar.MINUTE, 0)
      set(Calendar.SECOND, 0)
      set(Calendar.MILLISECOND, 0)
    }
    val startOfDayMs = cal.timeInMillis

    return try {
      val events = usm.queryEvents(startOfDayMs, now) ?: return cachedUsageMinutes
      val activeStarts = HashMap<String, Long>()
      val totalMs = HashMap<String, Long>()
      val event = UsageEvents.Event()

      while (events.hasNextEvent()) {
        events.getNextEvent(event)
        val pkg = event.packageName ?: continue
        when (event.eventType) {
          UsageEvents.Event.ACTIVITY_RESUMED -> {
            activeStarts[pkg] = event.timeStamp
          }
          UsageEvents.Event.ACTIVITY_PAUSED,
          UsageEvents.Event.ACTIVITY_STOPPED -> {
            val start = activeStarts.remove(pkg)
            if (start != null && event.timeStamp > start) {
              totalMs[pkg] = (totalMs[pkg] ?: 0L) + (event.timeStamp - start)
            }
          }
        }
      }

      // Include any currently open foreground session
      for ((pkg, start) in activeStarts) {
        if (now > start) {
          totalMs[pkg] = (totalMs[pkg] ?: 0L) + (now - start)
        }
      }

      val result = HashMap<String, Int>(totalMs.size)
      for ((pkg, ms) in totalMs) {
        val mins = (ms / 60_000L).toInt()
        if (mins > 0) {
          result[pkg] = mins
        }
      }
      cachedUsageMinutes = result
      lastComputedAtMs = now
      result
    } catch (_: Exception) {
      cachedUsageMinutes
    }
  }

  fun getTodayForegroundMinutes(context: Context, packageName: String): Int {
    return getTodayForegroundMinutesMap(context)[packageName] ?: 0
  }
}
