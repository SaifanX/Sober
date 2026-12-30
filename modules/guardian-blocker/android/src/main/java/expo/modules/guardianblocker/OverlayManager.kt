package expo.modules.guardianblocker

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
import android.view.View
import android.view.WindowManager
import android.view.inputmethod.InputMethodManager
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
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

      val hardLock =
        forceHardLock || GuardianStateStore.frictionMode == GuardianStateStore.MODE_HARD_LOCK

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

      if (hardLock) {
        tvModeSubtitle.text = "Hard Lock is active. Return to your home screen to continue."
        llFrictionSection.visibility = View.GONE
        tvHardLockNotice.visibility = View.VISIBLE
      } else {
        val targetSentence = GuardianStateStore.unlockSentence
        val debt = GuardianStateStore.getBorrowedMinutesToday(context)
        tvModeSubtitle.text = if (debt > 0) {
          "Unlocking borrows 5m onto your ${debt}m focus debt (locks again on screen-off)."
        } else {
          "Unlocking borrows 5m onto your next Focus Session (locks again on screen-off)."
        }
        llFrictionSection.visibility = View.VISIBLE
        tvHardLockNotice.visibility = View.GONE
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

      val baseFlags =
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
          WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS or
          WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH

      val flags = if (hardLock) {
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

        if (!hardLock) {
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
    isShowingOrPending = false
    activeTargetKey = null
    activeSourcePackage = null
  }

  private fun detachViewOnly() {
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
    var previousLength = 0
    editText.addTextChangedListener(object : TextWatcher {
      override fun beforeTextChanged(s: CharSequence?, start: Int, count: Int, after: Int) {
        previousLength = s?.length ?: 0
      }

      override fun onTextChanged(s: CharSequence?, start: Int, before: Int, count: Int) {}

      override fun afterTextChanged(s: Editable?) {
        if (suppressWatcher) return
        val typed = s?.toString() ?: ""

        val delta = typed.length - previousLength
        if (delta > 1) {
          resetOnViolation(editText, statusText, "Paste blocked — progress reset")
          return
        }

        if (typed.isEmpty()) {
          statusText.text = "0 / ${targetSentence.length} characters"
          statusText.setTextColor(0xFFC4C6D0.toInt())
          return
        }

        if (!targetSentence.startsWith(typed)) {
          resetOnViolation(editText, statusText, "Typo detected — progress reset")
          return
        }

        statusText.text = "${typed.length} / ${targetSentence.length} characters"
        statusText.setTextColor(0xFFA8C7FA.toInt())

        if (typed == targetSentence) {
          GuardianStateStore.grantFiveMinuteGrace(context, targetKey)
          dismissImmediate()
        }
      }
    })
  }

  private fun resetOnViolation(editText: EditText, statusText: TextView, reason: String) {
    suppressWatcher = true
    editText.setText("")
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
