package expo.modules.filamentview

import android.content.Context
import android.view.Choreographer
import android.view.Surface
import android.view.TextureView
import android.view.View
import com.google.android.filament.android.UiHelper
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.Promise
import expo.modules.kotlin.jni.ArrayBuffer
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView

class FilamentAssemblyView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val texture = TextureView(context)
  private val helper = UiHelper(UiHelper.ContextErrorPolicy.DONT_CHECK)
  private val choreographer = Choreographer.getInstance()
  private val onViewReady by EventDispatcher<Map<String, String>>()
  private val onPartPicked by EventDispatcher<Map<String, String>>()
  private val onCameraGesture by EventDispatcher<Map<String, Double>>()
  private val onCameraGestureEnd by EventDispatcher<Map<String, String>>()
  private val onRendererError by EventDispatcher<Map<String, String>>()
  private val onProjectedBounds by EventDispatcher<Map<String, Any?>>()
  private var renderer: FilamentRenderer? = null
  private var active = true
  private var disposed = false
  private var frameScheduled = false
  private var pendingLoad: Promise? = null
  private var lastProjectedBounds: ProjectedBoundsSnapshot? = null

  private val frame = Choreographer.FrameCallback { time ->
    frameScheduled = false
    if (canRender()) withRenderer { current ->
      if (current.render(time)) {
        current.computeProjectedBounds(resources.displayMetrics.density)?.let(::publishProjectedBounds)
        val loaded = pendingLoad
        pendingLoad = null
        loaded?.resolve()
      }
      if (current.needsFrame) scheduleFrame()
    }
  }

  init {
    addView(texture, LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT))
    helper.renderCallback = object : UiHelper.RendererCallback {
      override fun onNativeWindowChanged(surface: Surface) = withRenderer {
        it.connect(surface, helper.swapChainFlags)
        scheduleFrame()
      }

      override fun onDetachedFromSurface() = withRenderer(FilamentRenderer::disconnect)

      override fun onResized(width: Int, height: Int) = withRenderer {
        it.resize(
          width.takeIf { it > 0 } ?: texture.width,
          height.takeIf { it > 0 } ?: texture.height,
        )
        scheduleFrame()
      }
    }
    texture.setOnTouchListener(
      AssemblyGestures(
        context,
        onTouchStart = { renderer?.cancelPick() },
        onCameraGesture = { azimuth, elevation, zoom ->
          if (canRender() && pendingLoad == null && renderer != null) {
            onCameraGesture(
              mapOf("azimuthDeg" to azimuth, "elevationDeg" to elevation, "zoomRatio" to zoom),
            )
          }
        },
        onGestureEnd = { onCameraGestureEnd(emptyMap()) },
        onTap = { x, y ->
          if (canRender() && pendingLoad == null) withRenderer { current ->
            current.pick(x, y) { componentId ->
              if (canRender()) onPartPicked(mapOf("componentId" to componentId))
            }
            scheduleFrame()
          }
        },
      ),
    )
  }

  internal fun load(
    bytes: ArrayBuffer,
    componentIds: List<String>,
    initialFrame: AssemblyFrame,
    promise: Promise,
  ) {
    check(!disposed && renderer == null) { "This view cannot load another CAD model" }
    pendingLoad = promise
    try {
      val current = FilamentRenderer()
      renderer = current
      current.load(bytes.toDirectBuffer(), componentIds.toSet(), initialFrame)
      helper.attachTo(texture)
      scheduleFrame()
    } catch (error: Exception) {
      fail(error)
    } catch (error: LinkageError) {
      fail(error)
    }
  }

  internal fun setFrame(frame: AssemblyFrame) {
    val current = checkNotNull(renderer) { "The CAD renderer is unavailable" }
    current.applyFrame(frame)
    scheduleFrame()
  }

  fun setActive(active: Boolean) {
    this.active = active
    updateRendering()
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    post {
      if (!disposed && isAttachedToWindow) onViewReady(emptyMap())
    }
    updateRendering()
  }

  override fun onDetachedFromWindow() {
    pauseRendering()
    super.onDetachedFromWindow()
  }

  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    updateRendering()
  }

  fun dispose() {
    if (disposed) return
    disposed = true
    pendingLoad?.reject("ERR_FILAMENT_DISPOSED", "The CAD renderer was closed", null)
    pendingLoad = null
    releaseRenderer()
  }

  private fun canRender(): Boolean =
    !disposed && active && isAttachedToWindow && windowVisibility == View.VISIBLE

  private fun scheduleFrame() {
    if (frameScheduled || !canRender() || renderer?.needsFrame != true) return
    frameScheduled = true
    choreographer.postFrameCallback(frame)
  }

  private fun pauseRendering() {
    choreographer.removeFrameCallback(frame)
    frameScheduled = false
    renderer?.cancelPick()
  }

  private fun updateRendering() {
    if (canRender()) scheduleFrame() else pauseRendering()
  }

  private fun releaseRenderer() {
    pauseRendering()
    lastProjectedBounds = null
    val current = renderer ?: return
    current.disconnect()
    renderer = null
    helper.detach()
    current.destroy()
  }

  private fun publishProjectedBounds(snapshot: ProjectedBoundsSnapshot) {
    if (!shouldEmitProjectedBoundsUpdate(lastProjectedBounds, snapshot)) return
    lastProjectedBounds = snapshot
    onProjectedBounds(
      mapOf(
        "viewportWidth" to snapshot.viewportWidth,
        "viewportHeight" to snapshot.viewportHeight,
        "robotBounds" to snapshot.robotBounds?.eventPayload(),
        "componentBounds" to snapshot.componentBounds.mapValues { it.value.eventPayload() },
      ),
    )
  }

  private fun fail(error: Throwable) {
    val pending = pendingLoad
    pendingLoad = null
    releaseRenderer()
    val message = error.message ?: "Unable to render the CAD model"
    if (pending != null) pending.reject("ERR_FILAMENT_RENDERER", message, error)
    else onRendererError(mapOf("message" to message))
  }

  private inline fun withRenderer(operation: (FilamentRenderer) -> Unit) {
    val current = renderer ?: return
    try {
      operation(current)
    } catch (error: Exception) {
      fail(error)
    }
  }
}

private fun ProjectedRect.eventPayload(): Map<String, Double> =
  mapOf("x" to x, "y" to y, "width" to width, "height" to height)
