package expo.modules.filamentview

import kotlin.math.abs

internal data class ProjectedRect(
  val x: Double,
  val y: Double,
  val width: Double,
  val height: Double,
) {
  val right: Double get() = x + width
  val bottom: Double get() = y + height

  fun union(other: ProjectedRect): ProjectedRect {
    val left = minOf(x, other.x)
    val top = minOf(y, other.y)
    return ProjectedRect(left, top, maxOf(right, other.right) - left, maxOf(bottom, other.bottom) - top)
  }
}

internal data class ProjectedBoundsSnapshot(
  val viewportWidth: Double,
  val viewportHeight: Double,
  val robotBounds: ProjectedRect?,
  val componentBounds: Map<String, ProjectedRect>,
)

internal fun multiplyMat4ColMajor(proj: DoubleArray, view: DoubleArray): DoubleArray =
  DoubleArray(16) { index ->
    val row = index % 4
    val column = index - row
    proj[row] * view[column] +
      proj[4 + row] * view[column + 1] +
      proj[8 + row] * view[column + 2] +
      proj[12 + row] * view[column + 3]
  }

internal fun projectWorldBoxToViewport(
  min: FloatArray,
  max: FloatArray,
  viewProjectionColMajor: DoubleArray,
  viewportWidthDp: Double,
  viewportHeightDp: Double,
): ProjectedRect? {
  if (!viewportWidthDp.isFinite() || !viewportHeightDp.isFinite() ||
    viewportWidthDp <= 0 || viewportHeightDp <= 0
  ) return null

  val matrix = viewProjectionColMajor
  var left = 1.0
  var top = 1.0
  var right = -1.0
  var bottom = -1.0
  forEachBoxCorner(min, max) { x, y, z ->
    val clipW = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15]
    if (!clipW.isFinite() || clipW <= 1e-5) return@forEachBoxCorner
    val ndcZ = (matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]) / clipW
    if (ndcZ !in -1.0..1.0) return@forEachBoxCorner
    val ndcX = (matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]) / clipW
    val ndcYFromTop = -(matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]) / clipW
    if (!ndcX.isFinite() || !ndcYFromTop.isFinite()) return@forEachBoxCorner
    left = minOf(left, ndcX)
    top = minOf(top, ndcYFromTop)
    right = maxOf(right, ndcX)
    bottom = maxOf(bottom, ndcYFromTop)
  }
  left = maxOf(-1.0, left)
  top = maxOf(-1.0, top)
  right = minOf(1.0, right)
  bottom = minOf(1.0, bottom)
  if (right <= left || bottom <= top) return null
  return ProjectedRect(
    (left + 1) / 2 * viewportWidthDp,
    (top + 1) / 2 * viewportHeightDp,
    (right - left) / 2 * viewportWidthDp,
    (bottom - top) / 2 * viewportHeightDp,
  )
}

internal fun transformBoxToWorld(
  min: FloatArray,
  max: FloatArray,
  worldMatrix: FloatArray,
): Pair<FloatArray, FloatArray> {
  val worldMin = FloatArray(3) { Float.POSITIVE_INFINITY }
  val worldMax = FloatArray(3) { Float.NEGATIVE_INFINITY }
  forEachBoxCorner(min, max) { x, y, z ->
    for (axis in 0..2) {
      val point = worldMatrix[axis] * x + worldMatrix[axis + 4] * y +
        worldMatrix[axis + 8] * z + worldMatrix[axis + 12]
      worldMin[axis] = minOf(worldMin[axis], point)
      worldMax[axis] = maxOf(worldMax[axis], point)
    }
  }
  return worldMin to worldMax
}

internal fun unionWorldBoxes(
  first: Pair<FloatArray, FloatArray>,
  second: Pair<FloatArray, FloatArray>,
): Pair<FloatArray, FloatArray> =
  FloatArray(3) { minOf(first.first[it], second.first[it]) } to
    FloatArray(3) { maxOf(first.second[it], second.second[it]) }

internal fun shouldEmitProjectedBoundsUpdate(
  previous: ProjectedBoundsSnapshot?,
  next: ProjectedBoundsSnapshot,
  toleranceDp: Double = 1.5,
): Boolean {
  if (previous == null || previous.viewportWidth != next.viewportWidth ||
    previous.viewportHeight != next.viewportHeight ||
    previous.componentBounds.keys != next.componentBounds.keys
  ) return true
  return moved(previous.robotBounds, next.robotBounds, toleranceDp) ||
    next.componentBounds.any { (id, bounds) -> moved(previous.componentBounds[id], bounds, toleranceDp) }
}

private fun moved(previous: ProjectedRect?, next: ProjectedRect?, tolerance: Double): Boolean {
  if (previous == null || next == null) return previous != next
  val distance = maxOf(
    abs(previous.x - next.x),
    abs(previous.y - next.y),
    abs(previous.right - next.right),
    abs(previous.bottom - next.bottom),
  )
  return distance > 0 && distance >= tolerance
}

private inline fun forEachBoxCorner(
  min: FloatArray,
  max: FloatArray,
  action: (Float, Float, Float) -> Unit,
) {
  for (corner in 0 until 8) {
    action(
      if (corner and 1 == 0) min[0] else max[0],
      if (corner and 2 == 0) min[1] else max[1],
      if (corner and 4 == 0) min[2] else max[2],
    )
  }
}
