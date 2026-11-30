package expo.modules.filamentview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PinchZoomTest {
  @Test
  fun appliesRelativeZoomForCloseTogetherTouches() {
    val pinch = PinchZoom(minimumSpan = 12.0)
    assertNull(pinch.update(48.0))
    assertEquals(0.75, requireNotNull(pinch.update(64.0)), 1e-9)
    assertEquals(1.25, requireNotNull(pinch.update(51.2)), 1e-9)
  }

  @Test
  fun restartsTheSpanWhenTheTouchPairChangesOrCloses() {
    val pinch = PinchZoom(minimumSpan = 12.0)
    assertNull(pinch.update(48.0))
    assertNull(pinch.update(5.0))
    assertNull(pinch.update(24.0))
    pinch.reset()
    assertNull(pinch.update(48.0))
  }
}
