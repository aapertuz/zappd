package expo.modules.filamentview

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ProjectedBoundsTest {
  private val identity = doubleArrayOf(
    1.0, 0.0, 0.0, 0.0,
    0.0, 1.0, 0.0, 0.0,
    0.0, 0.0, 1.0, 0.0,
    0.0, 0.0, 0.0, 1.0,
  )
  private val perspective = doubleArrayOf(
    1.0, 0.0, 0.0, 0.0,
    0.0, 1.0, 0.0, 0.0,
    0.0, 0.0, -1.25, -1.0,
    0.0, 0.0, -2.25, 0.0,
  )

  @Test
  fun projectsAllCornersUsingProjectionTimesViewIntoTopLeftCoordinates() {
    val view = identity.copyOf().apply { this[14] = -4.0 }
    val viewProjection = multiplyMat4ColMajor(perspective, view)
    assertEquals(
      ProjectedRect(37.5, 20.0, 37.5, 15.0),
      projectWorldBoxToViewport(
        floatArrayOf(-0.5f, 0.5f, 0f), floatArrayOf(1f, 1f, 2f), viewProjection, 100.0, 80.0,
      ),
    )
  }

  @Test
  fun clipsBoxesToLogicalViewportAndOmitsOffscreenOrEmptyBoxes() {
    assertEquals(
      ProjectedRect(300.0, 0.0, 100.0, 160.0),
      projectWorldBoxToViewport(
        floatArrayOf(0.5f, 0f, -0.5f), floatArrayOf(2f, 2f, 0.5f), identity, 400.0, 320.0,
      ),
    )
    assertNull(project(floatArrayOf(2f, 0f, 0f), floatArrayOf(3f, 1f, 0.5f), identity))
    assertNull(project(floatArrayOf(0f, 0f, 0f), floatArrayOf(0f, 1f, 0.5f), identity))
    assertNull(project(floatArrayOf(Float.NaN, 0f, 0f), floatArrayOf(1f, 1f, 0.5f), identity))
  }

  @Test
  fun rejectsCornersBehindCameraOrOutsideDepthRange() {
    val min = floatArrayOf(-0.5f, -0.5f, -2f)
    fun atDepth(z: Float) = floatArrayOf(0.5f, 0.5f, z)
    assertEquals(
      ProjectedRect(37.5, 30.0, 25.0, 20.0),
      project(min, atDepth(1f), perspective),
    )
    assertEquals(
      ProjectedRect(37.5, 30.0, 25.0, 20.0),
      project(min, atDepth(-0.5f), perspective),
    )
    assertNull(project(floatArrayOf(-0.5f, -0.5f, 1f), atDepth(2f), perspective))
    assertNull(project(floatArrayOf(-0.5f, -0.5f, -0.8f), atDepth(-0.5f), perspective))
    assertNull(project(floatArrayOf(-0.5f, -0.5f, -12f), atDepth(-10f), perspective))
    val zeroW = identity.copyOf().apply { this[15] = 1e-6 }
    assertNull(project(floatArrayOf(-0.5f, -0.5f, 0f), atDepth(0f), zeroW))
  }

  @Test
  fun transformsRotatedBoxCornersBeforeUnioningWorldBounds() {
    val worldMatrix = floatArrayOf(
      0.5f, 0.5f, 0f, 0f,
      -0.5f, 0.5f, 0f, 0f,
      0f, 0f, 2f, 0f,
      5f, -3f, 4f, 1f,
    )
    val rotated = transformBoxToWorld(floatArrayOf(0f, 0f, 0f), floatArrayOf(4f, 2f, 3f), worldMatrix)
    assertArrayEquals(floatArrayOf(4f, -3f, 4f), rotated.first, 0f)
    assertArrayEquals(floatArrayOf(7f, 0f, 10f), rotated.second, 0f)
    val union = unionWorldBoxes(rotated, floatArrayOf(-2f, -1f, 0f) to floatArrayOf(6f, 2f, 3f))
    assertArrayEquals(floatArrayOf(-2f, -3f, 0f), union.first, 0f)
    assertArrayEquals(floatArrayOf(7f, 2f, 10f), union.second, 0f)
  }

  @Test
  fun emitsWhenAnEdgeMovesAtLeastToleranceFromLastEvent() {
    val part = ProjectedRect(10.0, 20.0, 15.0, 22.0)
    val original = snapshot(part)
    val smallMove = snapshot(part.copy(x = 10.5, width = 15.5))
    val edgeMove = snapshot(part.copy(x = 10.5, width = 16.0))
    assertTrue(shouldEmitProjectedBoundsUpdate(null, original))
    assertFalse(shouldEmitProjectedBoundsUpdate(original, original))
    assertFalse(shouldEmitProjectedBoundsUpdate(original, smallMove))
    assertFalse(shouldEmitProjectedBoundsUpdate(smallMove, edgeMove))
    assertTrue(shouldEmitProjectedBoundsUpdate(original, edgeMove))
  }

  @Test
  fun emitsViewportComponentMembershipAndRobotVisibilityChanges() {
    val original = snapshot(ProjectedRect(10.0, 20.0, 15.0, 22.0))
    val unchangedPart = original.componentBounds.getValue("comp_camera")
    assertTrue(shouldEmitProjectedBoundsUpdate(original, original.copy(viewportHeight = 80.5)))
    assertTrue(shouldEmitProjectedBoundsUpdate(original, original.copy(componentBounds = emptyMap())))
    assertTrue(shouldEmitProjectedBoundsUpdate(original, original.copy(componentBounds = mapOf("comp_motor" to unchangedPart))))
    assertTrue(shouldEmitProjectedBoundsUpdate(original, original.copy(robotBounds = null)))
    assertTrue(shouldEmitProjectedBoundsUpdate(original.copy(robotBounds = null), original))
  }

  private fun project(min: FloatArray, max: FloatArray, projection: DoubleArray): ProjectedRect? =
    projectWorldBoxToViewport(min, max, projection, 100.0, 80.0)

  private fun snapshot(part: ProjectedRect) = ProjectedBoundsSnapshot(
    viewportWidth = 100.0,
    viewportHeight = 80.0,
    robotBounds = ProjectedRect(5.0, 15.0, 60.0, 50.0),
    componentBounds = mapOf("comp_camera" to part),
  )
}
