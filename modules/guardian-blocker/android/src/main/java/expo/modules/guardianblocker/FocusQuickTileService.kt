package expo.modules.guardianblocker

import android.content.ComponentName
import android.os.Build
import android.service.quicksettings.Tile
import android.service.quicksettings.TileService

/**
 * Android Quick Settings Tile allowing 1-tap toggle of a 25-minute Sober Focus Session
 * with lockscreen protection (unlockAndRun) so sessions cannot be cancelled from a locked screen.
 */
class FocusQuickTileService : TileService() {

  override fun onTileAdded() {
    super.onTileAdded()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      requestListeningState(
        this,
        ComponentName(this, FocusQuickTileService::class.java)
      )
    }
    updateTileUi()
  }

  override fun onStartListening() {
    super.onStartListening()
    updateTileUi()
  }

  override fun onClick() {
    super.onClick()
    if (isLocked) {
      unlockAndRun {
        GuardianStateStore.toggleQuickTileFocusSession(applicationContext)
        updateTileUi()
      }
    } else {
      GuardianStateStore.toggleQuickTileFocusSession(applicationContext)
      updateTileUi()
    }
  }

  private fun updateTileUi() {
    val tile = qsTile ?: return
    GuardianStateStore.init(applicationContext)
    val remainingMs = GuardianStateStore.getRemainingFocusMs()
    val isActive = remainingMs > 0L

    tile.state = if (isActive) Tile.STATE_ACTIVE else Tile.STATE_INACTIVE
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      tile.subtitle = if (isActive) {
        val mins = ((remainingMs + 59_999L) / 60_000L).coerceAtLeast(1L)
        "${mins}m left"
      } else {
        "Tap for 25m"
      }
    }
    tile.updateTile()
  }
}
