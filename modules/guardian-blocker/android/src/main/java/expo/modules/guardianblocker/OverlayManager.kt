package expo.modules.guardianblocker

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PixelFormat
import android.graphics.Rect
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.Editable
import android.text.InputType
import android.text.TextWatcher
import android.view.ActionMode
import android.view.Gravity
import android.view.KeyEvent
import android.view.LayoutInflater
import android.view.Menu
import android.view.MenuItem
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher

class OverlayManager(
  private val context: Context,
  private val onReturnHomeRequested: () -> Unit
) {
  private val windowManager =
    context.getSystemService(Context.WINDOW_SERVICE) as WindowManager
  private val mainHandler = Handler(Looper.getMainLooper())

  private var containerView: InterceptFrameLayout? = null
  private var activeToastView: View? = null
  private var dismissToastRunnable: Runnable? = null
  private var holdTickRunnable: Runnable? = null
  private var pauseTickRunnable: Runnable? = null
  private val activeTabShields = HashMap<String, Pair<View, Rect>>()

  @Volatile
  private var activeTargetKey: String? = null

  @Volatile
  private var activeSourcePackage: String? = null

  @Volatile
  private var isShowingOrPending = false

  private var suppressWatcher = false

  fun isOverlayActiveOrPending(): Boolean = isShowingOrPending

  fun getActiveTargetKey(): String? = activeTargetKey

  fun getActiveSourcePackage(): String? = activeSourcePackage

  /**
   * Uses TYPE_ACCESSIBILITY_OVERLAY + clamped alpha so Android 12+ never blocks pass-through touches
   * underneath the floating toast pill.
   */
  fun showToast(message: String) {
    mainHandler.post {
      removeToastImmediate()
      try {
        val view = LayoutInflater.from(context).inflate(R.layout.layout_toast_pill, null)
        view.findViewById<TextView>(R.id.tvToastMessage).text = message
        val params = WindowManager.LayoutParams(
          WindowManager.LayoutParams.WRAP_CONTENT,
          WindowManager.LayoutParams.WRAP_CONTENT,
          WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
          PixelFormat.TRANSLUCENT
        ).apply {
          gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
          y = 96
          alpha = 0.78f
        }
        windowManager.addView(view, params)
        activeToastView = view
        val r = Runnable { removeToastImmediate() }
        dismissToastRunnable = r
        mainHandler.postDelayed(r, 2_200L)
      } catch (_: Exception) {
        activeToastView = null
      }
    }
  }

  private fun removeToastImmediate() {
    dismissToastRunnable?.let { mainHandler.removeCallbacks(it) }
    dismissToastRunnable = null
    val view = activeToastView ?: return
    activeToastView = null
    try {
      windowManager.removeViewImmediate(view)
    } catch (_: Exception) {
    }
  }

  /**
   * Places or updates non-focusable touch-absorbing caps directly over Reels/Explore/Shorts tab buttons.
   */
  fun syncTabShields(targets: List<TabShieldTarget>) {
    mainHandler.post {
      if (isShowingOrPending || targets.isEmpty()) {
        removeAllTabShieldsImmediate()
        return@post
      }

      val desiredIds = targets.map { it.id }.toSet()
      val staleIds = activeTabShields.keys.filter { !desiredIds.contains(it) }
      for (id in staleIds) {
        val entry = activeTabShields.remove(id) ?: continue
        try {
          windowManager.removeViewImmediate(entry.first)
        } catch (_: Exception) {
        }
      }

      for (target in targets) {
        val rect = target.bounds
        val params = WindowManager.LayoutParams(
          rect.width(),
          rect.height(),
          WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
          PixelFormat.TRANSLUCENT
        ).apply {
          gravity = Gravity.TOP or Gravity.START
          x = rect.left
          y = rect.top
        }

        val existing = activeTabShields[target.id]
        if (existing != null) {
          if (existing.second != rect) {
            try {
              windowManager.updateViewLayout(existing.first, params)
              activeTabShields[target.id] = existing.first to Rect(rect)
            } catch (_: Exception) {
            }
          }
          continue
        }

        try {
          val shieldView =
            LayoutInflater.from(context).inflate(R.layout.layout_tab_shield, null)
          shieldView.setOnClickListener {
            showToast("${target.label} covered by Sober")
          }
          windowManager.addView(shieldView, params)
          activeTabShields[target.id] = shieldView to Rect(rect)
        } catch (_: Exception) {
        }
      }
    }
  }

  fun hideAllTabShields() {
    if (activeTabShields.isEmpty()) return
    mainHandler.post { removeAllTabShieldsImmediate() }
  }

  private fun removeAllTabShieldsImmediate() {
    if (activeTabShields.isEmpty()) return
    for ((_, pair) in activeTabShields) {
      try {
        windowManager.removeViewImmediate(pair.first)
      } catch (_: Exception) {
      }
    }
    activeTabShields.clear()
  }

  fun show(
    targetKey: String,
    sourcePackage: String,
    displayTarget: String,
    forceHardLock: Boolean,
    interceptCount: Int
  ) {
    showInternal(
      targetKey = targetKey,
      sourcePackage = sourcePackage,
      displayTarget = displayTarget,
      forceHardLock = forceHardLock,
      interceptCount = interceptCount,
      isPreview = false,
      modeOverride = null
    )
  }

  fun showPreview(modeOverride: String? = null) {
    showInternal(
      targetKey = "__preview__",
      sourcePackage = context.packageName,
      displayTarget = "Lock Screen Preview",
      forceHardLock = false,
      interceptCount = GuardianStateStore.getInterceptCountToday(context),
      isPreview = true,
      modeOverride = modeOverride
    )
  }

  @SuppressLint("ClickableViewAccessibility")
  private fun showInternal(
    targetKey: String,
    sourcePackage: String,
    displayTarget: String,
    forceHardLock: Boolean,
    interceptCount: Int,
    isPreview: Boolean,
    modeOverride: String?
  ) {
    if (isShowingOrPending && activeTargetKey == targetKey) {
      return
    }
    isShowingOrPending = true
    activeTargetKey = targetKey
    activeSourcePackage = sourcePackage
    if (!isPreview) {
      GuardianStateStore.setOverlayDismissGuard()
    }

    mainHandler.post {
      if (!isShowingOrPending || activeTargetKey != targetKey) {
        return@post
      }

      if (!Settings.canDrawOverlays(context)) {
        resetState()
        if (isPreview) {
          showToast("Allow Display Over Other Apps to preview")
        } else {
          onReturnHomeRequested()
        }
        return@post
      }

      detachViewOnly()

      val capReached = !isPreview && GuardianStateStore.isUnlockCapReached(context)
      val effectiveMode = when {
        !modeOverride.isNullOrBlank() -> modeOverride
        forceHardLock || capReached -> GuardianStateStore.MODE_HARD_LOCK
        else -> GuardianStateStore.frictionMode
      }
      val hardLock = effectiveMode == GuardianStateStore.MODE_HARD_LOCK
      val holdMode = effectiveMode == GuardianStateStore.MODE_HOLD_10S

      val wrapper = InterceptFrameLayout(context) {
        if (isPreview) {
          dismissImmediate()
        }
        true
      }
      val contentView =
        LayoutInflater.from(context).inflate(R.layout.layout_overlay, wrapper, true)

      val tvBrandHeader = contentView.findViewById<TextView>(R.id.tvBrandHeader)
      val tvInterceptCount = contentView.findViewById<TextView>(R.id.tvInterceptCount)
      val tvBlockedTarget = contentView.findViewById<TextView>(R.id.tvBlockedTarget)
      val tvModeSubtitle = contentView.findViewById<TextView>(R.id.tvModeSubtitle)
      val llFrictionSection = contentView.findViewById<LinearLayout>(R.id.llFrictionSection)
      val tvFrictionPrompt = contentView.findViewById<TextView>(R.id.tvFrictionPrompt)
      val tvTargetSentence = contentView.findViewById<TextView>(R.id.tvTargetSentence)
      val tvTypoStatus = contentView.findViewById<TextView>(R.id.tvTypoStatus)
      val etFrictionInput = contentView.findViewById<EditText>(R.id.etFrictionInput)
      val llHoldSection = contentView.findViewById<LinearLayout>(R.id.llHoldSection)
      val pbHoldProgress = contentView.findViewById<ProgressBar>(R.id.pbHoldProgress)
      val tvHoldStatus = contentView.findViewById<TextView>(R.id.tvHoldStatus)
      val btnHoldUnlock = contentView.findViewById<Button>(R.id.btnHoldUnlock)
      val tvHardLockNotice = contentView.findViewById<TextView>(R.id.tvHardLockNotice)
      val btnReturnHome = contentView.findViewById<Button>(R.id.btnReturnHome)

      tvBrandHeader.text = when {
        isPreview -> "Sober Preview"
        forceHardLock -> "Strict Lock"
        else -> "Sober Shield"
      }
      tvInterceptCount.text = if (isPreview) {
        "No apps blocked"
      } else if (interceptCount == 1) {
        "1 intercept today"
      } else {
        "$interceptCount intercepts today"
      }
      tvBlockedTarget.text = displayTarget
      btnReturnHome.text = if (isPreview) "Close Preview" else "Return to Home"

      btnReturnHome.setOnClickListener {
        if (isPreview) {
          dismissImmediate()
        } else {
          GuardianStateStore.setPostHomeGrace(sourcePackage)
          dismissImmediate()
          onReturnHomeRequested()
        }
      }

      val debt = GuardianStateStore.getBorrowedMinutes(context)
      when {
        hardLock -> {
          tvModeSubtitle.text = when {
            isPreview -> "Previewing Hard Lock — users only see Return to Home."
            capReached && !forceHardLock ->
              "Daily unlock limit (${GuardianStateStore.dailyUnlockCap}) reached for today."
            else -> "Hard Lock is active. Return to your home screen."
          }
          llFrictionSection.visibility = View.GONE
          llHoldSection.visibility = View.GONE
          tvHardLockNotice.visibility = View.VISIBLE
        }
        holdMode -> {
          tvModeSubtitle.text = when {
            isPreview -> "Previewing 10s Hold — press and hold to test the feel."
            debt > 0 -> "Hold for 10s to borrow 5m (+${debt}m focus debt · locks on screen-off)."
            else -> "Hold for 10s to borrow a 5m pass (locks again on screen-off)."
          }
          llFrictionSection.visibility = View.GONE
          tvHardLockNotice.visibility = View.GONE
          llHoldSection.visibility = View.VISIBLE
          pbHoldProgress.progress = 0

          attachHoldHandler(
            button = btnHoldUnlock,
            progressBar = pbHoldProgress,
            statusText = tvHoldStatus,
            targetKey = targetKey,
            isPreview = isPreview
          )
        }
        else -> {
          val targetSentence = GuardianStateStore.unlockSentence
          tvModeSubtitle.text = when {
            isPreview -> "Previewing Type Phrase — 5s breath pause then exact typing."
            debt > 0 -> "Unlocking borrows 5m onto your ${debt}m focus debt (locks on screen-off)."
            else -> "Unlocking borrows 5m onto your next Focus Session (locks again on screen-off)."
          }
          llHoldSection.visibility = View.GONE
          tvHardLockNotice.visibility = View.GONE
          llFrictionSection.visibility = View.VISIBLE
          tvTargetSentence.text = targetSentence
          tvTypoStatus.text = "0 / ${targetSentence.length} characters"
          tvTypoStatus.setTextColor(0xFFC4C6D0.toInt())

          configureAntiCheatEditText(etFrictionInput)
          attachFrictionWatcher(
            editText = etFrictionInput,
            statusText = tvTypoStatus,
            targetSentence = targetSentence,
            targetKey = targetKey,
            isPreview = isPreview
          )
          startMindfulTypingPause(etFrictionInput, tvFrictionPrompt)
        }
      }

      // Omit FLAG_NOT_FOCUSABLE across ALL modes so Back presses never leak through to the app underneath.
      // Omit FLAG_LAYOUT_NO_LIMITS so SOFT_INPUT_ADJUST_RESIZE + ScrollView fitsSystemWindows works reliably.
      val flags = WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN

      val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
        flags,
        PixelFormat.OPAQUE
      ).apply {
        gravity = Gravity.CENTER
        @Suppress("DEPRECATION")
        softInputMode = WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE or
          WindowManager.LayoutParams.SOFT_INPUT_STATE_HIDDEN
      }

      try {
        windowManager.addView(wrapper, params)
        containerView = wrapper
      } catch (_: Exception) {
        resetState()
        onReturnHomeRequested()
      }
    }
  }

  private fun startMindfulTypingPause(editText: EditText, promptView: TextView) {
    stopPauseTimer()
    var secsLeft = 5
    editText.isEnabled = false
    editText.alpha = 0.55f
    promptView.text = "Take a breath (${secsLeft}s) before typing..."

    val tick = object : Runnable {
      override fun run() {
        if (!isShowingOrPending) return
        secsLeft--
        if (secsLeft <= 0) {
          stopPauseTimer()
          editText.isEnabled = true
          editText.alpha = 1.0f
          promptView.text = "Type this phrase for a 5-minute pass"
          editText.post {
            editText.requestFocus()
            val imm =
              context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(editText, InputMethodManager.SHOW_IMPLICIT)
          }
        } else {
          promptView.text = "Take a breath (${secsLeft}s) before typing..."
          mainHandler.postDelayed(this, 1_000L)
        }
      }
    }
    pauseTickRunnable = tick
    mainHandler.postDelayed(tick, 1_000L)
  }

  fun dismiss() {
    removeAllTabShieldsOnMain()
    if (!isShowingOrPending) return
    resetState()
    mainHandler.post { detachViewOnly() }
  }

  private fun removeAllTabShieldsOnMain() {
    if (activeTabShields.isEmpty()) return
    mainHandler.post { removeAllTabShieldsImmediate() }
  }

  private fun dismissImmediate() {
    resetState()
    detachViewOnly()
  }

  private fun resetState() {
    stopHoldTimer()
    stopPauseTimer()
    isShowingOrPending = false
    activeTargetKey = null
    activeSourcePackage = null
  }

  private fun stopHoldTimer() {
    holdTickRunnable?.let { mainHandler.removeCallbacks(it) }
    holdTickRunnable = null
  }

  private fun stopPauseTimer() {
    pauseTickRunnable?.let { mainHandler.removeCallbacks(it) }
    pauseTickRunnable = null
  }

  private fun detachViewOnly() {
    stopHoldTimer()
    stopPauseTimer()
    val view = containerView ?: return
    try {
      val imm = context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
      imm?.hideSoftInputFromWindow(view.windowToken, 0)
      windowManager.removeViewImmediate(view)
    } catch (_: Exception) {
    } finally {
      containerView = null
    }
  }

  @SuppressLint("ClickableViewAccessibility")
  private fun attachHoldHandler(
    button: Button,
    progressBar: ProgressBar,
    statusText: TextView,
    targetKey: String,
    isPreview: Boolean
  ) {
    var elapsedMs = 0L
    val totalMs = 10_000L
    val stepMs = 100L

    button.setOnTouchListener { _, event ->
      when (event.actionMasked) {
        MotionEvent.ACTION_DOWN -> {
          stopHoldTimer()
          elapsedMs = 0L
          progressBar.progress = 0
          statusText.text = "Hold steady... 10s left"
          statusText.setTextColor(0xFFA8C7FA.toInt())

          val tick = object : Runnable {
            override fun run() {
              if (!isShowingOrPending) return
              elapsedMs += stepMs
              val pct = ((elapsedMs * 100L) / totalMs).toInt().coerceIn(0, 100)
              progressBar.progress = pct
              val secsLeft = ((totalMs - elapsedMs + 999L) / 1000L).coerceAtLeast(0L)
              statusText.text = if (secsLeft > 0) "Hold steady... ${secsLeft}s left" else "Unlocked"

              if (elapsedMs >= totalMs) {
                stopHoldTimer()
                if (isPreview) {
                  dismissImmediate()
                  showToast("Preview complete — no time borrowed")
                } else {
                  GuardianStateStore.grantFiveMinuteGrace(context, targetKey)
                  dismissImmediate()
                }
              } else {
                mainHandler.postDelayed(this, stepMs)
              }
            }
          }
          holdTickRunnable = tick
          mainHandler.postDelayed(tick, stepMs)
          true
        }

        MotionEvent.ACTION_UP,
        MotionEvent.ACTION_CANCEL -> {
          if (elapsedMs < totalMs) {
            stopHoldTimer()
            elapsedMs = 0L
            progressBar.progress = 0
            statusText.text = "Released early — press and hold for 10 seconds"
            statusText.setTextColor(0xFFC4C6D0.toInt())
          }
          true
        }

        else -> false
      }
    }
  }

  private fun configureAntiCheatEditText(editText: EditText) {
    editText.importantForAutofill = View.IMPORTANT_FOR_AUTOFILL_NO
    editText.isLongClickable = false
    editText.setTextIsSelectable(false)
    editText.inputType =
      InputType.TYPE_CLASS_TEXT or
        InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
        InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD

    val noPasteCallback = object : ActionMode.Callback {
      override fun onCreateActionMode(mode: ActionMode?, menu: Menu?): Boolean = false
      override fun onPrepareActionMode(mode: ActionMode?, menu: Menu?): Boolean = false
      override fun onActionItemClicked(mode: ActionMode?, item: MenuItem?): Boolean = false
      override fun onDestroyActionMode(mode: ActionMode?) {}
    }
    editText.customSelectionActionModeCallback = noPasteCallback
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      editText.customInsertionActionModeCallback = noPasteCallback
    }
  }

  private fun attachFrictionWatcher(
    editText: EditText,
    statusText: TextView,
    targetSentence: String,
    targetKey: String,
    isPreview: Boolean
  ) {
    var previousValidText = ""
    editText.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}

      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}

      override fun afterTextChanged(s: Editable?) {
        if (suppressWatcher) return
        val typed = s?.toString() ?: ""

        // Allow up to 3-char IME composing/burst commits while blocking full pastes
        val delta = typed.length - previousValidText.length
        if (delta > 3) {
          restorePrefix(editText, previousValidText, statusText, "Paste blocked")
          return
        }

        if (typed.isEmpty()) {
          previousValidText = ""
          statusText.text = "0 / ${targetSentence.length} characters"
          statusText.setTextColor(0xFFC4C6D0.toInt())
          return
        }

        if (!targetSentence.startsWith(typed)) {
          val expectedChar = targetSentence.getOrNull(previousValidText.length)
          val hint = if (expectedChar == ' ') "space" else "'$expectedChar'"
          restorePrefix(
            editText,
            previousValidText,
            statusText,
            "Wrong key — expected $hint"
          )
          return
        }

        previousValidText = typed
        statusText.text = "${typed.length} / ${targetSentence.length} characters"
        statusText.setTextColor(0xFFA8C7FA.toInt())

        if (typed == targetSentence) {
          if (isPreview) {
            dismissImmediate()
            showToast("Preview complete — no time borrowed")
          } else {
            GuardianStateStore.grantFiveMinuteGrace(context, targetKey)
            dismissImmediate()
          }
        }
      }
    })
  }

  private fun restorePrefix(
    editText: EditText,
    validPrefix: String,
    statusText: TextView,
    reason: String
  ) {
    suppressWatcher = true
    editText.setText(validPrefix)
    editText.setSelection(validPrefix.length)
    suppressWatcher = false
    statusText.text = reason
    statusText.setTextColor(0xFFF2B8B5.toInt())
  }

  private class InterceptFrameLayout(
    context: Context,
    private val onBackPressed: () -> Boolean
  ) : FrameLayout(context) {

    @Volatile
    private var backCallback: Any? = null

    override fun onAttachedToWindow() {
      super.onAttachedToWindow()
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val cb = OnBackInvokedCallback {
          onBackPressed()
        }
        backCallback = cb
        findOnBackInvokedDispatcher()?.registerOnBackInvokedCallback(
          OnBackInvokedDispatcher.PRIORITY_OVERLAY,
          cb
        )
      }
    }

    override fun onDetachedFromWindow() {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        val cb = backCallback as? OnBackInvokedCallback
        if (cb != null) {
          findOnBackInvokedDispatcher()?.unregisterOnBackInvokedCallback(cb)
          backCallback = null
        }
      }
      super.onDetachedFromWindow()
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
      if (event.keyCode == KeyEvent.KEYCODE_BACK) {
        if (event.action == KeyEvent.ACTION_UP) {
          onBackPressed()
        }
        return true
      }
      return super.dispatchKeyEvent(event)
    }
  }
}
