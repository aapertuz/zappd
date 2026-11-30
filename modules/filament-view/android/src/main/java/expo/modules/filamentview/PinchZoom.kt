package expo.modules.filamentview

internal class PinchZoom(private val minimumSpan: Double) {
  private var previousSpan: Double? = null

  fun update(span: Double): Double? {
    val previous = previousSpan
    previousSpan = span.takeIf { it >= minimumSpan }
    return if (previous != null && span >= minimumSpan && span != previous) previous / span else null
  }

  fun reset() {
    previousSpan = null
  }
}
