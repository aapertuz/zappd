package expo.modules.filamentview

import android.content.Context
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.View
import android.view.ViewConfiguration
import kotlin.math.hypot

internal class AssemblyGestures(
  context: Context,
  private val onTouchStart: () -> Unit,
  private val onCameraGesture: (azimuthDeg: Double, elevationDeg: Double, zoomRatio: Double) -> Unit,
  private val onGestureEnd: () -> Unit,
  private val onTap: (x: Int, y: Int) -> Unit,
) : View.OnTouchListener {
  private var usedMultiplePointers = false
  private val degreesPerPixel = 0.55 / context.resources.displayMetrics.density
  private val pinch = PinchZoom(ViewConfiguration.get(context).scaledTouchSlop.toDouble())

  private val drag = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
    override fun onDown(event: MotionEvent): Boolean = true

    override fun onScroll(
      start: MotionEvent?,
      current: MotionEvent,
      distanceX: Float,
      distanceY: Float,
    ): Boolean {
      if (!usedMultiplePointers) {
        onCameraGesture(distanceX * degreesPerPixel, -distanceY * degreesPerPixel, 1.0)
      }
      return true
    }

    override fun onSingleTapUp(event: MotionEvent): Boolean {
      if (!usedMultiplePointers) onTap(event.x.toInt(), event.y.toInt())
      return true
    }
  }).apply { setIsLongpressEnabled(false) }

  override fun onTouch(view: View, event: MotionEvent): Boolean {
    if (event.actionMasked == MotionEvent.ACTION_DOWN) {
      usedMultiplePointers = false
      onTouchStart()
      view.parent?.requestDisallowInterceptTouchEvent(true)
    }
    if (event.pointerCount > 1) usedMultiplePointers = true
    if (event.actionMasked != MotionEvent.ACTION_MOVE || event.pointerCount != 2) pinch.reset()
    if (event.pointerCount == 2 &&
      (event.actionMasked == MotionEvent.ACTION_MOVE || event.actionMasked == MotionEvent.ACTION_POINTER_DOWN)
    ) {
      val span = hypot(event.getX(1) - event.getX(0), event.getY(1) - event.getY(0))
      pinch.update(span.toDouble())?.let { onCameraGesture(0.0, 0.0, it) }
    }
    drag.onTouchEvent(event)
    if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) {
      view.parent?.requestDisallowInterceptTouchEvent(false)
      onGestureEnd()
    }
    return true
  }
}
