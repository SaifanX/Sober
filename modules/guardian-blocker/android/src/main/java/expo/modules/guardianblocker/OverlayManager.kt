package expo.modules.guardianblocker

import android.annotation.SuppressLint
import android.content.Context
import android.graphics.PixelFormat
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

  @Volatile
  private var activeTargetKey: String? = null

  @Volatile
  private var activeSourcePackage: String? = null

  @Volatile
  private var isShowingOrPending = false

  private var suppressWatcher = false

  @Volatile
  private var backInvokedCallback: Any? = null

  fun isOverlayActiveOrPending(): Boolean = isShowingOrPending

  fun getActiveTargetKey(): String? = activeTargetKey

  fun getActiveSourcePackage(): String? = activeSourcePackage

  fun showToast(message: String) {
    mainHandler.post {
      if (!Settings.canDrawOverlays(context)) return@post
      removeToastImmediate()
      try {
        val view = LayoutInflater.from(context).inflate(R.layout.layout_toast_pill, null)
        view.findViewById<TextView>(R.id.tvToastMessage).text = message
        val params = WindowManager.LayoutParams(
          WindowManager.LayoutParams.WRAP_CONTENT,
          WindowManager.LayoutParams.WRAP_CONTENT,
          WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
          WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
            WindowManager.LayoutParams.FLAG_NOT_TOUCHABLE,
          PixelFormat.TRANSLUCENT
        ).apply {
          gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
          y = 96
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

  @SuppressLint("ClickableViewAccessibility")
  fun show(
    targetKey: String,
    sourcePackage: String,
    displayTarget: String,
    forceHardLock: Boolean,
    interceptCount: Int
  ) {
    if (isShowingOrPending && activeTargetKey == targetKey) {
      return
    }
    isShowingOrPending = true
    activeTargetKey = targetKey
    activeSourcePackage = sourcePackage
    GuardianStateStore.setOverlayDismissGuard()

    mainHandler.post {
      if (!isShowingOrPending || activeTargetKey != targetKey) {
        return@post
      }

      if (!Settings.canDrawOverlays(context)) {
        resetState()
        onReturnHomeRequested()
        return@post
      }

      detachViewOnly()

      val effectiveMode = if (forceHardLock) {
        GuardianStateStore.MODE_HARD_LOCK
      } else {
        GuardianStateStore.frictionMode
      }
      val hardLock = effectiveMode == GuardianStateStore.MODE_HARD_LOCK
      val holdMode = effectiveMode == GuardianStateStore.MODE_HOLD_10S

      val wrapper = InterceptFrameLayout(context) { true }
      val contentView =
        LayoutInflater.from(context).inflate(R.layout.layout_overlay, wrapper, true)

      val tvInterceptCount = contentView.findViewById<TextView>(R.id.tvInterceptCount)
      val tvBlockedTarget = contentView.findViewById<TextView>(R.id.tvBlockedTarget)
      val tvModeSubtitle = contentView.findViewById<TextView>(R.id.tvModeSubtitle)
      val llFrictionSection = contentView.findViewById<LinearLayout>(R.id.llFrictionSection)
      val tvTargetSentence = contentView.findViewById<TextView>(R.id.tvTargetSentence)
      val tvTypoStatus = contentView.findViewById<TextView>(R.id.tvTypoStatus)
      val etFrictionInput = contentView.findViewById<EditText>(R.id.etFrictionInput)
      val llHoldSection = contentView.findViewById<LinearLayout>(R.id.llHoldSection)
      val pbHoldProgress = contentView.findViewById<ProgressBar>(R.id.pbHoldProgress)
      val tvHoldStatus = contentView.findViewById<TextView>(R.id.tvHoldStatus)
      val btnHoldUnlock = contentView.findViewById<Button>(R.id.btnHoldUnlock)
      val tvHardLockNotice = contentView.findViewById<TextView>(R.id.tvHardLockNotice)
      val btnReturnHome = contentView.findViewById<Button>(R.id.btnReturnHome)

      tvInterceptCount.text =
        if (interceptCount == 1) "1 intercept today" else "$interceptCount intercepts today"
      tvBlockedTarget.text = displayTarget

      btnReturnHome.setOnClickListener {
        GuardianStateStore.setPostHomeGrace()
        dismissImmediate()
        onReturnHomeRequested()
      }

      val debt = GuardianStateStore.getBorrowedMinutesToday(context)
      when {
        hardLock -> {
          tvModeSubtitle.text = "Hard Lock is active. Return to your home screen."
          llFrictionSection.visibility = View.GONE
          llHoldSection.visibility = View.GONE
          tvHardLockNotice.visibility = View.VISIBLE
        }
        holdMode -> {
          tvModeSubtitle.text = if (debt > 0) {
            "Hold for 10s to borrow 5m (+${debt}m focus debt · locks on screen-off)."
          } else {
            "Hold for 10s to borrow a 5m pass (locks again on screen-off)."
          }
          llFrictionSection.visibility = View.GONE
          tvHardLockNotice.visibility = View.GONE
          llHoldSection.visibility = View.VISIBLE
          pbHoldProgress.progress = 0

          attachHoldHandler(
            button = btnHoldUnlock,
            progressBar = pbHoldProgress,
            statusText = tvHoldStatus,
            targetKey = targetKey
          )
        }
        else -> {
          val targetSentence = GuardianStateStore.unlockSentence
          tvModeSubtitle.text = if (debt > 0) {
            "Unlocking borrows 5m onto your ${debt}m focus debt (locks on screen-off)."
          } else {
            "Unlocking borrows 5m onto your next Focus Session (locks on screen-off)."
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
            targetKey = targetKey
          )
        }
      }

      val baseFlags =
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
          WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
          WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH

      val flags = if (hardLock || holdMode) {
        baseFlags or WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
      } else {
        baseFlags
      }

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
          WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE
      }

      try {
        windowManager.addView(wrapper, params)
        containerView = wrapper
        registerOnBackCallback(wrapper)

        if (!hardLock && !holdMode) {
          etFrictionInput.post {
            etFrictionInput.requestFocus()
            val imm =
              context.getSystemService(Context.INPUT_METHOD_SERVICE) as? InputMethodManager
            imm?.showSoftInput(etFrictionInput, InputMethodManager.SHOW_IMPLICIT)
          }
        }
      } catch (_: Exception) {
        resetState()
        onReturnHomeRequested()
      }
    }
  }

  fun dismiss() {
    if (!isShowingOrPending) return
    resetState()
    mainHandler.post { detachViewOnly() }
  }

  private fun dismissImmediate() {
    resetState()
    detachViewOnly()
  }

  private fun resetState() {
    stopHoldTimer()
    isShowingOrPending = false
    activeTargetKey = null
    activeSourcePackage = null
  }

  private fun stopHoldTimer() {
    holdTickRunnable?.let { mainHandler.removeCallbacks(it) }
    holdTickRunnable = null
  }

  private fun detachViewOnly() {
    stopHoldTimer()
    val view = containerView ?: return
    unregisterOnBackCallback(view)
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
    targetKey: String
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
                GuardianStateStore.grantFiveMinuteGrace(context, targetKey)
                dismissImmediate()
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
    targetKey: String
  ) {
    var previousValidText = ""
    editText.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {}

      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}

      override fun afterTextChanged(s: Editable?) {
        if (suppressWatcher) return
        val typed = s?.toString() ?: ""

        val delta = typed.length - previousValidText.length
        if (delta > 1) {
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
          GuardianStateStore.grantFiveMinuteGrace(context, targetKey)
          dismissImmediate()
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

  private fun registerOnBackCallback(view: View) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val callback = OnBackInvokedCallback {}
      backInvokedCallback = callback
      view.findOnBackInvokedDispatcher()?.registerOnBackInvokedCallback(
        OnBackInvokedDispatcher.PRIORITY_OVERLAY,
        callback
      )
    }
  }

  private fun unregisterOnBackCallback(view: View) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val callback = backInvokedCallback as? OnBackInvokedCallback ?: return
      view.findOnBackInvokedDispatcher()?.unregisterOnBackInvokedCallback(callback)
      backInvokedCallback = null
    }
  }

  private class InterceptFrameLayout(
    context: Context,
    private val onBackPressed: () -> Boolean
  ) : FrameLayout(context) {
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
