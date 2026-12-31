package expo.modules.guardianblocker

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap

data class FocusScheduleRule(
  val id: String,
  val label: String,
  val startMinutes: Int,
  val endMinutes: Int,
  val daysMask: Int,
  val enabled: Boolean
)

object GuardianStateStore {
  private const val PREFS_NAME = "sober_guardian_state"
  private const val KEY_BLOCKED_PACKAGES = "blocked_packages"
  private const val KEY_BLOCKED_URLS = "blocked_urls"
  private const val KEY_BLOCKED_SHORTS = "blocked_short_platforms"
  private const val KEY_DAILY_LIMITS = "daily_limits_map"
  private const val KEY_SCHEDULES = "focus_schedules"
  private const val KEY_BLOCK_UNMAPPED_BROWSERS = "block_unmapped_browsers"
  private const val KEY_STRICT_MODE = "strict_mode"
  private const val KEY_FRICTION_MODE = "friction_mode"
  private const val KEY_UNLOCK_SENTENCE = "unlock_sentence"
  private const val KEY_FOCUS_END_EPOCH_MS = "focus_end_epoch_ms"
  private const val KEY_INTERCEPT_COUNT = "intercept_count"
  private const val KEY_INTERCEPT_DATE = "intercept_date"
  private const val KEY_INTERCEPT_EVENTS = "intercept_events"
  private const val KEY_BORROWED_MINUTES = "borrowed_minutes_today"
  private const val KEY_BORROWED_DATE = "borrowed_date"

  const val MODE_FRICTION = "friction"
  const val MODE_HOLD_10S = "hold_10s"
  const val MODE_HARD_LOCK = "hard_lock"
  const val DEFAULT_UNLOCK_SENTENCE =
    "I am choosing my real priorities over autopilot scrolling right now"

  private const val GRACE_DURATION_MS = 5L * 60L * 1000L
  private const val POST_HOME_GRACE_MS = 1_200L
  private const val OVERLAY_DISMISS_GUARD_MS = 900L
  private const val INTERCEPT_DEDUP_WINDOW_MS = 2_000L
  private const val MAX_DAILY_LOG_EVENTS = 120

  @Volatile
  private var initialized = false

  private var prefs: SharedPreferences? = null

  @Volatile
  var blockedPackages: Set<String> = emptySet()
    private set

  @Volatile
  var blockedUrls: List<String> = emptyList()
    private set

  @Volatile
  var blockedShortPlatforms: Set<String> = emptySet()
    private set

  @Volatile
  var dailyLimitsMinutes: Map<String, Int> = emptyMap()
    private set

  @Volatile
  var schedules: List<FocusScheduleRule> = emptyList()
    private set

  @Volatile
  var blockUnmappedBrowsers: Boolean = false
    private set

  @Volatile
  var strictMode: Boolean = false
    private set

  @Volatile
  var frictionMode: String = MODE_HOLD_10S
    private set

  @Volatile
  var unlockSentence: String = DEFAULT_UNLOCK_SENTENCE
    private set

  @Volatile
  var focusEndEpochMs: Long = 0L
    private set

  @Volatile
  private var postHomeGraceUntilMs: Long = 0L

  @Volatile
  private var overlayDismissGuardUntilMs: Long = 0L

  @Volatile
  private var lastInterceptTarget: String? = null

  @Volatile
  private var lastInterceptAtMs: Long = 0L

  @Volatile
  var installedAppsCacheDirty: Boolean = true

  @Volatile
  var lastServiceHeartbeatMs: Long = 0L

  private val graceUntilByTarget = ConcurrentHashMap<String, Long>()
  private val counterLock = Any()

  @Synchronized
  fun init(context: Context) {
    if (initialized) return
    val sp = context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
    prefs = sp

    blockedPackages = (sp.getStringSet(KEY_BLOCKED_PACKAGES, emptySet()) ?: emptySet()).toHashSet()
    blockedUrls = parseStringList(sp.getString(KEY_BLOCKED_URLS, "[]"))
    blockedShortPlatforms = (sp.getStringSet(KEY_BLOCKED_SHORTS, emptySet()) ?: emptySet()).toHashSet()
    dailyLimitsMinutes = parseLimitsMap(sp.getString(KEY_DAILY_LIMITS, "{}"))
    schedules = parseSchedules(sp.getString(KEY_SCHEDULES, "[]"))
    blockUnmappedBrowsers = sp.getBoolean(KEY_BLOCK_UNMAPPED_BROWSERS, false)
    strictMode = sp.getBoolean(KEY_STRICT_MODE, false)
    frictionMode = sp.getString(KEY_FRICTION_MODE, MODE_HOLD_10S) ?: MODE_HOLD_10S
    unlockSentence = sp.getString(KEY_UNLOCK_SENTENCE, DEFAULT_UNLOCK_SENTENCE)
      ?.takeIf { it.isNotBlank() } ?: DEFAULT_UNLOCK_SENTENCE
    focusEndEpochMs = sp.getLong(KEY_FOCUS_END_EPOCH_MS, 0L)

    ensureCurrentDayLocked(sp)
    initialized = true
  }

  fun syncConfig(
    context: Context,
    packages: List<String>,
    urls: List<String>,
    shortPlatforms: List<String>,
    limitsJson: String,
    schedulesJson: String,
    blockUnmapped: Boolean,
    strict: Boolean,
    mode: String,
    sentence: String,
    focusEndMs: Long
  ) {
    init(context)
    val pkgSet = packages.map { it.trim() }.filter { it.isNotEmpty() }.toHashSet()
    val urlList = urls.map { normalizeUrlRule(it) }.filter { it.isNotEmpty() }.distinct()
    val shortsSet = shortPlatforms.map { it.trim() }.filter { it.isNotEmpty() }.toHashSet()
    val parsedLimits = parseLimitsMap(limitsJson)
    val parsedSchedules = parseSchedules(schedulesJson)
    val sanitizedMode = when (mode) {
      MODE_HARD_LOCK -> MODE_HARD_LOCK
      MODE_FRICTION -> MODE_FRICTION
      else -> MODE_HOLD_10S
    }
    val sanitizedSentence = sentence.trim().ifEmpty { DEFAULT_UNLOCK_SENTENCE }

    blockedPackages = pkgSet
    blockedUrls = urlList
    blockedShortPlatforms = shortsSet
    dailyLimitsMinutes = parsedLimits
    schedules = parsedSchedules
    blockUnmappedBrowsers = blockUnmapped
    strictMode = strict
    frictionMode = sanitizedMode
    unlockSentence = sanitizedSentence
    focusEndEpochMs = focusEndMs

    prefs?.edit()?.apply {
      putStringSet(KEY_BLOCKED_PACKAGES, pkgSet)
      putString(KEY_BLOCKED_URLS, JSONArray(urlList).toString())
      putStringSet(KEY_BLOCKED_SHORTS, shortsSet)
      putString(KEY_DAILY_LIMITS, limitsJson)
      putString(KEY_SCHEDULES, schedulesJson)
      putBoolean(KEY_BLOCK_UNMAPPED_BROWSERS, blockUnmapped)
      putBoolean(KEY_STRICT_MODE, strict)
      putString(KEY_FRICTION_MODE, sanitizedMode)
      putString(KEY_UNLOCK_SENTENCE, sanitizedSentence)
      putLong(KEY_FOCUS_END_EPOCH_MS, focusEndMs)
      apply()
    }
  }

  fun isFocusSessionActive(nowMs: Long = System.currentTimeMillis()): Boolean {
    return focusEndEpochMs > nowMs
  }

  fun activeScheduleLabel(nowMs: Long = System.currentTimeMillis()): String? {
    val activeList = schedules
    if (activeList.isEmpty()) return null

    val cal = Calendar.getInstance().apply { timeInMillis = nowMs }
    val minuteOfDay = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
    val todayBit = 1 shl (cal.get(Calendar.DAY_OF_WEEK) - 1)
    val yesterdayIndex = (cal.get(Calendar.DAY_OF_WEEK) - 2 + 7) % 7
    val yesterdayBit = 1 shl yesterdayIndex

    for (rule in activeList) {
      if (!rule.enabled) continue
      if (rule.startMinutes < rule.endMinutes) {
        if ((rule.daysMask and todayBit) != 0 &&
          minuteOfDay >= rule.startMinutes &&
          minuteOfDay < rule.endMinutes
        ) {
          return rule.label
        }
      } else if (rule.startMinutes > rule.endMinutes) {
        // Overnight schedule (e.g. 23:00 -> 07:00)
        if ((rule.daysMask and todayBit) != 0 && minuteOfDay >= rule.startMinutes) {
          return rule.label
        }
        if ((rule.daysMask and yesterdayBit) != 0 && minuteOfDay < rule.endMinutes) {
          return rule.label
        }
      }
    }
    return null
  }

  fun isFocusOrScheduleActive(nowMs: Long = System.currentTimeMillis()): Boolean {
    return isFocusSessionActive(nowMs) || activeScheduleLabel(nowMs) != null
  }

  fun getRemainingFocusMs(nowMs: Long = System.currentTimeMillis()): Long {
    val rem = focusEndEpochMs - nowMs
    return if (rem > 0L) rem else 0L
  }

  fun toggleQuickTileFocusSession(context: Context): Boolean {
    init(context)
    val now = System.currentTimeMillis()
    val active = isFocusSessionActive(now)
    val nextEnd = if (active) {
      if (strictMode) return true
      0L
    } else {
      val debtMs = getBorrowedMinutesToday(context).toLong() * 60_000L
      now + (25L * 60_000L) + debtMs
    }
    focusEndEpochMs = nextEnd
    prefs?.edit()?.putLong(KEY_FOCUS_END_EPOCH_MS, nextEnd)?.apply()
    return nextEnd > now
  }

  fun setPostHomeGrace() {
    postHomeGraceUntilMs = System.currentTimeMillis() + POST_HOME_GRACE_MS
  }

  fun isInPostHomeGrace(nowMs: Long = System.currentTimeMillis()): Boolean {
    return nowMs < postHomeGraceUntilMs
  }

  fun setOverlayDismissGuard() {
    overlayDismissGuardUntilMs = System.currentTimeMillis() + OVERLAY_DISMISS_GUARD_MS
  }

  fun isInOverlayDismissGuard(nowMs: Long = System.currentTimeMillis()): Boolean {
    return nowMs < overlayDismissGuardUntilMs
  }

  fun grantFiveMinuteGrace(context: Context, targetKey: String) {
    graceUntilByTarget[targetKey] = System.currentTimeMillis() + GRACE_DURATION_MS
    addBorrowedMinutes(context, 5)
  }

  fun clearAllGraceWindows(): Int {
    val count = graceUntilByTarget.size
    graceUntilByTarget.clear()
    return count
  }

  fun isTargetInGrace(targetKey: String, nowMs: Long = System.currentTimeMillis()): Boolean {
    val expiry = graceUntilByTarget[targetKey] ?: return false
    if (nowMs >= expiry) {
      graceUntilByTarget.remove(targetKey)
      return false
    }
    return true
  }

  fun addBorrowedMinutes(context: Context, minutes: Int): Int {
    init(context)
    synchronized(counterLock) {
      val sp = prefs ?: return 0
      ensureCurrentDayLocked(sp)
      val next = sp.getInt(KEY_BORROWED_MINUTES, 0) + minutes
      sp.edit().putInt(KEY_BORROWED_MINUTES, next).apply()
      return next
    }
  }

  fun getBorrowedMinutesToday(context: Context): Int {
    init(context)
    synchronized(counterLock) {
      val sp = prefs ?: return 0
      ensureCurrentDayLocked(sp)
      return sp.getInt(KEY_BORROWED_MINUTES, 0)
    }
  }

  fun clearBorrowedMinutesToday(context: Context) {
    init(context)
    synchronized(counterLock) {
      val sp = prefs ?: return
      sp.edit().putInt(KEY_BORROWED_MINUTES, 0).apply()
    }
  }

  fun recordIntercept(context: Context, target: String): Int {
    init(context)
    synchronized(counterLock) {
      val sp = prefs ?: return 0
      ensureCurrentDayLocked(sp)
      val now = System.currentTimeMillis()
      val currentCount = sp.getInt(KEY_INTERCEPT_COUNT, 0)

      if (target == lastInterceptTarget && (now - lastInterceptAtMs) < INTERCEPT_DEDUP_WINDOW_MS) {
        return currentCount
      }
      lastInterceptTarget = target
      lastInterceptAtMs = now

      val nextCount = currentCount + 1
      val eventsArr = try {
        JSONArray(sp.getString(KEY_INTERCEPT_EVENTS, "[]") ?: "[]")
      } catch (_: Exception) {
        JSONArray()
      }
      if (eventsArr.length() < MAX_DAILY_LOG_EVENTS) {
        val obj = JSONObject().apply {
          put("ts", now)
          put("target", target)
        }
        eventsArr.put(obj)
      }

      sp.edit()
        .putInt(KEY_INTERCEPT_COUNT, nextCount)
        .putString(KEY_INTERCEPT_EVENTS, eventsArr.toString())
        .apply()
      return nextCount
    }
  }

  fun getInterceptCountToday(context: Context): Int {
    init(context)
    synchronized(counterLock) {
      val sp = prefs ?: return 0
      ensureCurrentDayLocked(sp)
      return sp.getInt(KEY_INTERCEPT_COUNT, 0)
    }
  }

  fun getInterceptEventsToday(context: Context): List<Map<String, Any>> {
    init(context)
    synchronized(counterLock) {
      val sp = prefs ?: return emptyList()
      ensureCurrentDayLocked(sp)
      val raw = sp.getString(KEY_INTERCEPT_EVENTS, "[]") ?: "[]"
      return try {
        val arr = JSONArray(raw)
        val result = ArrayList<Map<String, Any>>(arr.length())
        for (i in 0 until arr.length()) {
          val item = arr.optJSONObject(i) ?: continue
          result.add(
            mapOf(
              "ts" to item.optLong("ts", 0L).toDouble(),
              "target" to item.optString("target", "")
            )
          )
        }
        result
      } catch (_: Exception) {
        emptyList()
      }
    }
  }

  private fun ensureCurrentDayLocked(sp: SharedPreferences) {
    val todayKey = currentDateKey()
    val storedKey = sp.getString(KEY_INTERCEPT_DATE, null)
    if (storedKey != todayKey) {
      sp.edit()
        .putString(KEY_INTERCEPT_DATE, todayKey)
        .putInt(KEY_INTERCEPT_COUNT, 0)
        .putString(KEY_INTERCEPT_EVENTS, "[]")
        .apply()
    }
    val storedBorrowedKey = sp.getString(KEY_BORROWED_DATE, null)
    if (storedBorrowedKey != todayKey) {
      sp.edit()
        .putString(KEY_BORROWED_DATE, todayKey)
        .putInt(KEY_BORROWED_MINUTES, 0)
        .apply()
    }
  }

  private fun currentDateKey(): String {
    return SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
  }

  private fun parseStringList(json: String?): List<String> {
    if (json.isNullOrBlank()) return emptyList()
    return try {
      val arr = JSONArray(json)
      List(arr.length()) { idx -> arr.optString(idx, "") }
        .map { normalizeUrlRule(it) }
        .filter { it.isNotEmpty() }
    } catch (_: Exception) {
      emptyList()
    }
  }

  private fun parseLimitsMap(json: String?): Map<String, Int> {
    if (json.isNullOrBlank()) return emptyMap()
    return try {
      val obj = JSONObject(json)
      val out = HashMap<String, Int>()
      val keys = obj.keys()
      while (keys.hasNext()) {
        val k = keys.next()
        val mins = obj.optInt(k, 0)
        if (k.isNotBlank() && mins > 0) {
          out[k] = mins
        }
      }
      out
    } catch (_: Exception) {
      emptyMap()
    }
  }

  private fun parseSchedules(json: String?): List<FocusScheduleRule> {
    if (json.isNullOrBlank()) return emptyList()
    return try {
      val arr = JSONArray(json)
      val out = ArrayList<FocusScheduleRule>(arr.length())
      for (i in 0 until arr.length()) {
        val item = arr.optJSONObject(i) ?: continue
        out.add(
          FocusScheduleRule(
            id = item.optString("id", "sch_$i"),
            label = item.optString("label", "Focus Window"),
            startMinutes = item.optInt("startMinutes", 0),
            endMinutes = item.optInt("endMinutes", 0),
            daysMask = item.optInt("daysMask", 127),
            enabled = item.optBoolean("enabled", false)
          )
        )
      }
      out
    } catch (_: Exception) {
      emptyList()
    }
  }

  fun normalizeUrlRule(raw: String): String {
    var s = raw.trim().lowercase(Locale.US)
    s = s.removePrefix("https://").removePrefix("http://")
    if (s.startsWith("www.")) {
      s = s.removePrefix("www.")
    }
    return s.trimEnd('/')
  }
}
